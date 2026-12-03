export async function findTimedLyrics(title: string, artist: string, duration: number, signal: AbortSignal) {
  if (duration < 1 || duration > 3600) return
  const query = new URLSearchParams({ track_name: title, artist_name: artist, duration: String(Math.round(duration)) })
  const response = await fetch(`https://lrclib.net/api/get?${query}`, {
    credentials: 'omit', referrerPolicy: 'no-referrer', signal,
  })
  if (response.status === 404) return
  if (!response.ok) throw new Error('Lyrics lookup is temporarily unavailable.')
  const result = await response.json() as { duration?: number; syncedLyrics?: string }
  const text = result.syncedLyrics
  if (typeof result.duration === 'number' && Math.abs(result.duration - duration) <= 2.5 &&
    typeof text === 'string' && /\[\d+:\d{2}/.test(text) &&
    new TextEncoder().encode(JSON.stringify(text)).length <= 6000) return text
}
