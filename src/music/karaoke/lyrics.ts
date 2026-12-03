import { parseLrc } from '../Lyrics'

const lyricLimit = 12000
export const fitsKaraokeLyrics = (text: string) => new TextEncoder().encode(JSON.stringify(text)).length <= lyricLimit

export async function readEmbeddedLyrics(blob: Blob) {
  try {
    const { parseBlob, TimestampFormat, LyricsContentType } = await import('music-metadata')
    const { common } = await parseBlob(blob, { skipCovers: true })
    for (const tag of common.lyrics ?? []) {
      if (tag.contentType !== LyricsContentType.lyrics) continue
      if (tag.text && fitsKaraokeLyrics(tag.text) && parseLrc(tag.text).length) return tag.text
      if (tag.timeStampFormat !== TimestampFormat.milliseconds) continue
      const lrc = tag.syncText.flatMap(({ text, timestamp }) => {
        if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp < 0 || !text.trim()) return []
        const minutes = Math.floor(timestamp / 60000)
        const seconds = ((timestamp % 60000) / 1000).toFixed(3).padStart(6, '0')
        return [`[${minutes}:${seconds}]${text.trim().replace(/\r?\n/g, ' ')}`]
      }).join('\n')
      if (lrc && fitsKaraokeLyrics(lrc)) return lrc
    }
  } catch { /* Audio can play when its tags cannot be read. */ }
  return null
}

export type LyricsQuery = { title: string; artist: string }
export function songCredits(title: string): LyricsQuery {
  const split = /^(.+?)\s+[-–—]\s+(.+)$/.exec(title.trim())
  const name = split?.[2] ?? title
  const clean = name.replace(/\s*(?:\(|\[)(?:karaoke|instrumental|backing track|official (?:music )?video|with lyrics)(?: version)?(?:\)|\])\s*$/i, '')
  return { title: clean.trim(), artist: split?.[1]?.trim() ?? '' }
}

type Match = { trackName?: string; artistName?: string; duration?: number; syncedLyrics?: string; plainLyrics?: string }
function textFor(match: Match) {
  for (const text of [match.syncedLyrics, match.plainLyrics]) {
    if (typeof text === 'string' && text.trim() && fitsKaraokeLyrics(text)) return text
  }
}
function normalized(s: string) {
  return s.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}
export async function karaokeLyrics({ title, artist }: LyricsQuery, duration: number, signal: AbortSignal) {
  async function lookup(path: string, params: Record<string, string>) {
    const response = await fetch('https://lrclib.net/api/' + path + '?' + new URLSearchParams(params), {
      credentials: 'omit', referrerPolicy: 'no-referrer', signal,
    })
    if (response.status === 404 || (path === 'get' && response.status === 400)) return null
    if (!response.ok) throw new Error('Lyrics lookup is unavailable.')
    return response.json()
  }
  const query: Record<string, string> = { track_name: title }
  if (artist) query.artist_name = artist
  let plain: string | undefined
  if (artist && duration > 0) {
    const match = await lookup('get', { ...query, duration: String(Math.round(duration)) }).catch(error => {
      if (signal.aborted) throw error
      return null
    }) as Match | null
    if (match) {
      const text = textFor(match)
      if (text && parseLrc(text).length) return text
      plain = text
    }
  }
  const matches = await lookup('search', query) as Match[] | null
  const candidates = (Array.isArray(matches) ? matches : []).filter(item => item && typeof item.trackName === 'string' &&
    normalized(item.trackName) === normalized(title) && (!artist || normalized(item.artistName ?? '').includes(normalized(artist))))
  candidates.sort((a, b) => Math.abs((a.duration ?? 0) - duration) - Math.abs((b.duration ?? 0) - duration))
  for (const match of candidates) {
    const text = textFor(match)
    if (text && parseLrc(text).length) return text
    plain ??= text
  }
  return plain
}
