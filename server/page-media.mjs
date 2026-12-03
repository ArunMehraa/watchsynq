import { lookup } from 'node:dns/promises'
import { request as httpsRequest } from 'node:https'
import { BlockList, isIP } from 'node:net'
import { parse } from 'parse5'
import { parseMedia } from '../src/room/mediaSource.ts'

const maximumHtmlBytes = 768 * 1024
const redirects = new Set([301, 302, 303, 307, 308])
const videoMeta = new Set([
  'og:video', 'og:video:url', 'og:video:secure_url', 'twitter:player', 'twitter:player:stream',
])

const blocked = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) blocked.addSubnet(address, prefix, 'ipv4')
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20],
]) blocked.addSubnet(address, prefix, 'ipv6')
const globalIPv6 = new BlockList()
globalIPv6.addSubnet('2000::', 3, 'ipv6')

export function isPublicAddress({ address, family }) {
  if (family === 4) return isIP(address) === 4 && !blocked.check(address, 'ipv4')
  return family === 6 && isIP(address) === 6 && !address.includes('%')
    && globalIPv6.check(address, 'ipv6') && !blocked.check(address, 'ipv6')
}

export function publicPageUrl(value, base) {
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const url = new URL(value, base)
    const host = url.hostname.replace(/\.$/, '').toLowerCase()
    if (url.protocol !== 'https:' || url.port || url.username || url.password || url.href.length > 2048
      || !host.includes('.') || isIP(host) || host.endsWith('.localhost') || host.endsWith('.local')
      || host.endsWith('.internal') || host.endsWith('.home.arpa')) return null
    url.hash = ''
    return url
  } catch {
    return null
  }
}

async function publicAddress(url, signal) {
  signal.throwIfAborted()
  let abort
  const deadline = new Promise((_, reject) => {
    abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
  })
  try {
    const addresses = await Promise.race([lookup(url.hostname, { all: true }), deadline])
    if (!addresses.length || addresses.some(address => !isPublicAddress(address))) {
      throw new Error('The URL does not resolve to a public address.')
    }
    return addresses.find(address => address.family === 4) ?? addresses[0]
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

function getPage(url, address, signal) {
  return new Promise((resolve, reject) => {
    const request = httpsRequest(url, {
      agent: false,
      family: address.family,
      autoSelectFamily: false,
      // Connect to the address already checked while retaining the URL's TLS hostname.
      lookup: (_hostname, _options, done) => done(null, address.address, address.family),
      signal,
      headers: { Accept: 'text/html, application/xhtml+xml', 'Accept-Encoding': 'identity' },
    }, async response => {
      const { statusCode, headers } = response
      if (redirects.has(statusCode) && headers.location) {
        resolve({ redirect: headers.location })
        response.destroy()
        return
      }
      if (!statusCode || statusCode < 200 || statusCode >= 300
        || !/^(text\/html|application\/xhtml\+xml)(;|$)/i.test(headers['content-type'] ?? '')
        || ![undefined, 'identity'].includes(headers['content-encoding'])) {
        reject(new Error('The website did not return a public HTML page.'))
        response.destroy()
        return
      }
      const chunks = []
      let size = 0
      try {
        for await (const chunk of response) {
          size += chunk.length
          if (size > maximumHtmlBytes) throw new Error('The page is too large to inspect.')
          chunks.push(chunk)
        }
        resolve({ html: Buffer.concat(chunks).toString('utf8') })
      } catch (error) {
        response.destroy()
        reject(error)
      }
    })
    request.on('error', reject)
    request.end()
  })
}

function addStructuredVideo(text, results) {
  let json
  try { json = JSON.parse(text) } catch { return }
  const pending = [json]
  for (let visited = 0; pending.length && visited < 150; visited++) {
    const value = pending.pop()
    if (!value || typeof value !== 'object') continue
    if ([value['@type']].flat().includes('VideoObject')) {
      results.push(value.contentUrl, value.embedUrl)
    }
    for (const child of Object.values(value)) {
      if (child && typeof child === 'object') pending.push(child)
    }
  }
}

export function pageCandidates(html, pageUrl) {
  const nodes = [parse(html)]
  const sources = []
  const metadata = []
  const embeds = []
  let base
  let title
  let documentTitle
  while (nodes.length) {
    const node = nodes.pop()
    const attr = name => node.attrs?.find(attribute => attribute.name === name)?.value
    if (node.tagName === 'base' && !base) base = publicPageUrl(attr('href'), pageUrl)
    if (node.tagName === 'video' || (node.tagName === 'source' && node.parentNode?.tagName === 'video')) {
      sources.push(attr('src'))
    }
    if (node.tagName === 'iframe') embeds.push(attr('src'))
    if (node.tagName === 'title' && !documentTitle) {
      documentTitle = node.childNodes?.[0]?.value?.trim().slice(0, 250)
    }
    if (node.tagName === 'meta') {
      const property = (attr('property') ?? attr('name'))?.toLowerCase()
      if (videoMeta.has(property)) metadata.push(attr('content'))
      if (property === 'og:title') title = attr('content')?.trim().slice(0, 250)
    }
    if (node.tagName === 'script' && attr('type') === 'application/ld+json') {
      addStructuredVideo(node.childNodes?.[0]?.value, metadata)
    }
    for (let index = (node.childNodes?.length ?? 0) - 1; index >= 0; index--) {
      nodes.push(node.childNodes[index])
    }
  }
  const candidates = new Set()
  for (const value of [...sources, ...metadata, ...embeds]) {
    if (typeof value !== 'string' || !value.trim()) continue
    const url = publicPageUrl(value.trim(), base ?? pageUrl)
    if (url && parseMedia(url.href)) candidates.add(url.href)
    if (candidates.size === 10) break
  }
  return { candidates, title: title || documentTitle || null }
}

export async function resolvePageMedia(url, signal) {
  for (let hop = 0; hop < 4; hop++) {
    const address = await publicAddress(url, signal)
    if (hop && parseMedia(url.href)) return { url: url.href, title: null }
    const response = await getPage(url, address, signal)
    if (response.redirect) {
      url = publicPageUrl(response.redirect, url)
      if (!url) throw new Error('The website redirected outside public HTTPS.')
      continue
    }
    const { candidates, title } = pageCandidates(response.html, url)
    const publicHosts = new Set([url.hostname])
    for (const candidate of candidates) {
      const media = new URL(candidate)
      if (!publicHosts.has(media.hostname)) {
        try {
          await publicAddress(media, signal)
          publicHosts.add(media.hostname)
        } catch {
          signal.throwIfAborted()
          continue
        }
      }
      return { url: candidate, title }
    }
    return null
  }
  throw new Error('The website redirected too many times.')
}
