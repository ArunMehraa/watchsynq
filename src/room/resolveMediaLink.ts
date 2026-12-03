import { supabase } from '../lib/supabase'
import { parseMedia, type RemoteSource } from './mediaSource'

type Resolution = { source: RemoteSource; title?: string } | { error: string }

export async function resolveMediaLink(input: string, roomId: string): Promise<Resolution> {
  const known = parseMedia(input)
  if (known) return { source: known }

  let page: URL
  try { page = new URL(input.trim()) } catch { return { error: 'Enter a video link or a public HTTPS page URL.' } }
  if (page.protocol !== 'https:' || page.username || page.password || page.href.length > 2048) {
    return { error: 'Enter a public HTTPS page URL.' }
  }
  if (!supabase) return { error: 'Sign in to discover videos on a page.' }
  page.hash = ''

  try {
    const { data } = await supabase.auth.getSession()
    if (!data.session) return { error: 'Sign in again to discover videos on a page.' }
    const response = await fetch('/api/resolve-media', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
      body: JSON.stringify({ url: page.href, roomId }),
      redirect: 'error',
      signal: AbortSignal.timeout(11000),
    })
    if (response.status === 404 || response.status === 405) {
      return { error: 'Page-link discovery is unavailable on this deployment. Try a direct media link.' }
    }
    const result = await response.json()
    if (!response.ok) {
      return { error: typeof result.error === 'string' ? result.error : 'Could not discover a video on this page.' }
    }
    const source = typeof result.url === 'string' ? parseMedia(result.url) : null
    if (!source) return { error: 'No supported video was found on this page.' }
    return { source, title: typeof result.title === 'string' ? result.title.slice(0, 250) : undefined }
  } catch {
    return { error: 'Page-link discovery is unavailable. Try a media link or share the browser tab.' }
  }
}
