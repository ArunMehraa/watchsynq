const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/

export type RemoteSource =
  | { kind: 'youtube' | 'twitch'; id: string }
  | { kind: 'vimeo'; id: string; hash?: string }
  | { kind: 'direct' | 'hls'; url: string }

export type MediaSource = RemoteSource | { kind: 'local'; digest: string; name: string; privateFile?: true }
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json | undefined }

function webUrl(input: string) {
  try {
    const url = new URL(input)
    if (url.protocol === 'https:' && !url.username && !url.password && url.href.length <= 2048) return url
  } catch { /* invalid media link */ }
  return null
}

export function parseMedia(input: string): RemoteSource | null {
  const value = input.trim()
  const youtube = youtubeVideoId(value)
  if (youtube) return { kind: 'youtube', id: youtube }
  const url = webUrl(value)
  if (!url) return null
  if (['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'].includes(url.hostname)) {
    const parts = /^\/(?:video\/)?(\d{1,16})(?:\/([\da-z]{1,64}))?\/?$/i.exec(url.pathname)
    const hash = parts?.[2] ?? url.searchParams.get('h')
    if (parts?.[1] && (!hash || /^[\da-z]{1,64}$/i.test(hash))) {
      return hash ? { kind: 'vimeo', id: parts[1], hash } : { kind: 'vimeo', id: parts[1] }
    }
  }
  if (['twitch.tv', 'www.twitch.tv'].includes(url.hostname)) {
    const id = /^\/([a-z\d_]{1,25})\/?$/i.exec(url.pathname)?.[1]?.toLowerCase()
    if (id && !['directory', 'videos', 'downloads', 'settings'].includes(id)) return { kind: 'twitch', id }
  }
  if (url.hostname === 'player.twitch.tv' && url.pathname === '/') {
    const channel = url.searchParams.get('channel')?.toLowerCase()
    if (channel && /^[a-z0-9_]{1,25}$/.test(channel)) return { kind: 'twitch', id: channel }
  }
  if (/\.m3u8$/i.test(url.pathname)) return { kind: 'hls', url: url.href }
  if (/\.(mp4|webm|mkv)$/i.test(url.pathname)) return { kind: 'direct', url: url.href }
  return null
}

export function readMedia(value: unknown): MediaSource | null {
  if (!value || typeof value !== 'object') return null
  const data = value as Record<string, unknown>
  if (data.kind === 'local' && typeof data.digest === 'string' && /^[a-f0-9]{64}$/.test(data.digest)
    && typeof data.name === 'string' && data.name.length > 0 && data.name.length <= 250) {
    return { kind: 'local', digest: data.digest, name: data.name, ...(data.privateFile === true ? { privateFile: true as const } : {}) }
  }
  if (data.kind === 'direct' || data.kind === 'hls') {
    const source = typeof data.url === 'string' ? parseMedia(data.url) : null
    return source?.kind === data.kind ? source : null
  }
  if (data.kind === 'youtube' && typeof data.id === 'string' && /^[\w-]{11}$/.test(data.id)) {
    return { kind: 'youtube', id: data.id }
  }
  if (data.kind === 'vimeo' && typeof data.id === 'string' && /^\d{1,16}$/.test(data.id)
    && (data.hash === undefined || (typeof data.hash === 'string' && /^[\da-z]{1,64}$/i.test(data.hash)))) {
    return { kind: 'vimeo', id: data.id, ...(data.hash ? { hash: data.hash } : {}) }
  }
  if (data.kind === 'twitch' && typeof data.id === 'string' && /^[a-z\d_]{1,25}$/.test(data.id)) {
    return { kind: 'twitch', id: data.id }
  }
  return null
}

export function sourceKey(source: MediaSource | null): string {
  if (!source) return ''
  if ('url' in source) return `${source.kind}:${source.url}`
  if (source.kind === 'local') return `local:${source.digest}`
  return `${source.kind}:${source.id}${'hash' in source && source.hash ? ':' + source.hash : ''}`
}

export function sourceLink(source: MediaSource) {
  if ('url' in source) return source.url
  if (source.kind === 'youtube') return `https://www.youtube.com/watch?v=${source.id}`
  if (source.kind === 'vimeo' && 'hash' in source && source.hash) return `https://vimeo.com/${source.id}/${source.hash}`
  if (source.kind === 'vimeo') return `https://vimeo.com/${source.id}`
  if (source.kind === 'twitch') return `https://www.twitch.tv/${source.id}`
  return null
}

// Hash fixed-size chunks, then hash their ordered digests. Memory stays bounded for 4K files.
export async function localSource(file: File): Promise<MediaSource & { kind: 'local' }> {
  const chunkSize = 8 * 1024 * 1024
  const digests = new Uint8Array(32 * Math.ceil(file.size / chunkSize))
  for (let offset = 0; offset < file.size; offset += chunkSize) {
    const data = await file.slice(offset, offset + chunkSize).arrayBuffer()
    digests.set(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), 32 * (offset / chunkSize))
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', digests))
  return { kind: 'local', digest: Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join(''), name: file.name.slice(0, 250) }
}

export function youtubeVideoId(input: string) {
  const value = input.trim()
  if (VIDEO_ID.test(value)) return value
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
    const host = url.hostname.toLowerCase()
    const [, path, id] = url.pathname.split('/')
    const supportedHost = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com'].includes(host)
    const privacyEmbed = path === 'embed' && ['youtube-nocookie.com', 'www.youtube-nocookie.com'].includes(host)
    const candidate = host === 'youtu.be' ? path
      : supportedHost && path === 'watch' ? url.searchParams.get('v')
      : privacyEmbed || (supportedHost && path && ['shorts', 'live', 'embed'].includes(path)) ? id : null
    return candidate && VIDEO_ID.test(candidate) ? candidate : null
  } catch {
    return null
  }
}

export function storedSource(media: unknown, videoId: string | null): MediaSource | null {
  return readMedia(media) ?? (videoId && VIDEO_ID.test(videoId) ? { kind: 'youtube', id: videoId } : null)
}
