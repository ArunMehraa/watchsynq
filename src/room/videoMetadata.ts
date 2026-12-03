import { isYouTubeEmbedBlocked } from './youtubeEmbedding'
import { supabase } from '../lib/supabase'
import { FunctionsHttpError } from '@supabase/supabase-js'

export type VideoSearchResult = { id: string; title: string; channel: string; views?: string; duration?: number | null }

export async function searchPublicYouTube(roomId: string, query: string, options: {
  page?: string | null; pageSize?: number; signal?: AbortSignal
} = {}) {
  if (!supabase) throw new Error('YouTube search is unavailable. You can still paste a video link.')
  const timeout = AbortSignal.timeout(10_000)
  const { data, error } = await supabase.functions.invoke<{ results: VideoSearchResult[]; nextPage?: string | null }>('youtube-metadata', {
    body: { action: 'search', roomId, query, page: options.page, pageSize: options.pageSize },
    signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
  })
  if (error instanceof FunctionsHttpError) {
    const body = await error.context.json().catch(() => null)
    if (body?.error === 'Invalid video ID') throw new Error('YouTube search requires the latest youtube-metadata function.')
    if (typeof body?.error === 'string') throw new Error(body.error)
  }
  if (error || !Array.isArray(data?.results)) throw new Error('YouTube search is unavailable. You can still paste a video link.')
  return data
}

type Metadata = {
  title: string
  channel: string | null
  duration: number | null
  embeddable?: boolean
}

async function youtubeMetadata(id: string): Promise<Metadata | null> {
  if (!supabase) return null
  try {
    const { data, error } = await supabase.functions.invoke<Metadata>('youtube-metadata', {
      body: { id }, signal: AbortSignal.timeout(5000),
    })
    return !error && data && typeof data.title === 'string' ? data : null
  } catch {
    return null
  }
}

export async function checkYouTubeEmbedding(id: string) {
  if (isYouTubeEmbedBlocked(id)) return false
  return (await youtubeMetadata(id))?.embeddable
}

export async function videoMetadata(id: string): Promise<Metadata> {
  if (import.meta.env.VITE_YOUTUBE_METADATA === 'true') {
    const data = await youtubeMetadata(id)
    if (data) return data
  }

  const url = new URL('https://www.youtube.com/oembed')
  url.search = new URLSearchParams({ url: `https://www.youtube.com/watch?v=${id}`, format: 'json' }).toString()
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4500) })
    if (response.ok) {
      const data = await response.json() as { title?: unknown; author_name?: unknown }
      if (typeof data.title === 'string') {
        return {
          title: data.title.slice(0, 250),
          channel: typeof data.author_name === 'string' ? data.author_name.slice(0, 150) : null,
          duration: null,
        }
      }
    }
  } catch {
    // A metadata lookup should not block an otherwise valid link.
  }
  return { title: `YouTube video · ${id}`, channel: null, duration: null }
}

export async function queueSearchResult(roomId: string, result: VideoSearchResult) {
  if (!supabase) return 'Room queue is unavailable.'
  try {
    const { error } = await supabase.rpc('add_media_queue', {
      room: roomId, media: { kind: 'youtube', id: result.id }, media_title: result.title.slice(0, 250),
      media_channel: result.channel.slice(0, 150) || null, media_duration: result.duration ?? null,
    })
    if (error?.code === '23505') return 'That video is already playing or queued.'
    return error ? 'Could not add the video. Try again.' : null
  } catch { return 'Could not add the video. Try again.' }
}
