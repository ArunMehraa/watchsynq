const offlineCache = 'synq-offline-v7'
const offlineUrl = '/offline.html'
const privateVideoPath = /^\/_synq-private-video\/([0-9a-f-]{36})$/

self.addEventListener('install', event => {
  event.waitUntil(caches.open(offlineCache).then(cache => cache.add(offlineUrl)).then(() => self.skipWaiting()))
})

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('synq-offline-') && key !== offlineCache)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()))
})

self.addEventListener('message', event => {
  if (event.data === 'synq-private-video-probe' && typeof ReadableStream === 'function') {
    event.ports[0]?.postMessage('synq-private-video-v1')
  }
})

function videoRange(header, size) {
  if (header === null) return { start: 0, end: size - 1 }
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim())
  if (!match || (!match[1] && !match[2])) return null
  const low = Number(match[1])
  const high = Number(match[2])
  if (!Number.isSafeInteger(low) || !Number.isSafeInteger(high)) return null
  if (!match[1]) return high ? { start: Math.max(0, size - high), end: size - 1 } : null
  if (low >= size || (match[2] && high < low)) return null
  return { start: low, end: match[2] ? Math.min(high, size - 1) : size - 1 }
}

async function privateVideoResponse(event, id) {
  const client = event.clientId ? await self.clients.get(event.clientId) : null
  if (!client) return new Response(null, { status: 404 })
  const channel = new MessageChannel()
  const port = channel.port1
  let cancelled = false
  let rejectPending

  const close = () => {
    if (cancelled) return
    cancelled = true
    rejectPending?.(new Error('Video response closed.'))
    port.postMessage({ type: 'close' })
    port.close()
  }
  const message = (send, timeout) => new Promise((resolve, reject) => {
    const complete = (callback, value) => {
      clearTimeout(timer)
      port.onmessage = null
      rejectPending = undefined
      callback(value)
    }
    const timer = setTimeout(() => complete(reject, new Error('Private video timed out.')), timeout)
    rejectPending = error => complete(reject, error)
    port.onmessage = ({ data }) => complete(resolve, data)
    try { send() } catch (error) { complete(reject, error) }
  })

  async function readBytes(offset, length) {
    const chunk = await message(() => port.postMessage({ type: 'pull', offset, length }), 45000)
    if (chunk?.type !== 'bytes' || !(chunk.data instanceof ArrayBuffer) || !chunk.data.byteLength || chunk.data.byteLength > length) {
      throw new Error('Private video data is unavailable.')
    }
    return new Uint8Array(chunk.data)
  }

  let metadata
  try {
    metadata = await message(() => client.postMessage({ type: 'synq-private-video-open', id }, [channel.port2]), 2500)
  } catch {
    close()
    return new Response(null, { status: 404 })
  }
  if (metadata?.type !== 'metadata' || !Number.isSafeInteger(metadata.size) || metadata.size < 1 ||
    !['video/mp4', 'video/webm'].includes(metadata.mime)) {
    close()
    return new Response(null, { status: 404 })
  }

  const size = metadata.size
  const header = event.request.headers.get('Range')
  const range = videoRange(header, size)
  const headers = new Headers({
    'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store', 'Content-Type': metadata.mime,
  })
  if (!range) {
    headers.set('Content-Range', `bytes */${size}`)
    close()
    return new Response(null, { status: 416, headers })
  }
  const rangeSize = range.end - range.start + 1
  headers.set('Content-Length', String(rangeSize))
  if (header !== null) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${size}`)
  const status = header === null ? 200 : 206
  if (event.request.method === 'HEAD') {
    close()
    return new Response(null, { status, headers })
  }
  // Keep the small byte-range probes used by media players as concrete responses.
  if (rangeSize <= 65536) {
    const bytes = new Uint8Array(rangeSize)
    try {
      for (let written = 0; written < bytes.length;) {
        const part = await readBytes(range.start + written, bytes.length - written)
        bytes.set(part, written)
        written += part.byteLength
      }
      return new Response(bytes, { status, headers })
    } catch {
      return new Response(null, { status: 503 })
    } finally { close() }
  }

  let offset = range.start
  const stream = new ReadableStream({
    async pull(controller) {
      try {
        const chunk = await readBytes(offset, range.end - offset + 1)
        if (cancelled) return
        controller.enqueue(chunk)
        offset += chunk.byteLength
        if (offset > range.end) { controller.close(); close() }
      } catch (error) {
        if (!cancelled) controller.error(error)
        close()
      }
    },
    cancel: close,
  }, { highWaterMark: 0 })
  return new Response(stream, { status, headers })
}

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin) return
  const video = privateVideoPath.exec(url.pathname)
  if (video && (event.request.method === 'GET' || event.request.method === 'HEAD')) {
    event.respondWith(privateVideoResponse(event, video[1]))
    return
  }
  if (event.request.method !== 'GET' || event.request.mode !== 'navigate') return
  event.respondWith(fetch(event.request).catch(async () =>
    await caches.match(offlineUrl) ?? new Response('Synq is offline.', { status: 503 })))
})
