import { youtubeVideoId } from '../../room/mediaSource'

export function parseYouTubeLink(value: string): { video?: string; playlist?: string } | null {
  try {
    const url = new URL(value.trim())
    if (!['https:', 'http:'].includes(url.protocol)) return null
    const playlist = url.searchParams.get('list')
    if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'].includes(url.hostname) &&
      playlist && /^[a-zA-Z0-9_-]{10,90}$/.test(playlist)) return { playlist }
    const video = youtubeVideoId(url.href)
    if (video) return { video }
  } catch { /* Invalid link. */ }
  return null
}
