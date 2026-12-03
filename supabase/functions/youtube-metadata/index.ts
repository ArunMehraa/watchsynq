import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}

function seconds(iso: string | undefined) {
  const parts = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(iso ?? '')
  if (!parts) return null
  const total = Number(parts[1] ?? 0) * 86400 + Number(parts[2] ?? 0) * 3600
    + Number(parts[3] ?? 0) * 60 + Number(parts[4] ?? 0)
  return total <= 864000 ? total : null
}

type YouTubeSearchItem = {
  id?: { videoId?: string }
  snippet?: { title?: string; channelTitle?: string }
}

type YouTubeAvailability = {
  statistics?: { viewCount?: string }
  status?: { embeddable?: boolean }
  contentDetails?: { duration?: string; contentRating?: { ytRating?: string } }
}

function allowsEmbedding(video: YouTubeAvailability) {
  return video.status?.embeddable === true && video.contentDetails?.contentRating?.ytRating !== 'ytAgeRestricted'
}

const videoId = /^[A-Za-z0-9_-]{11}$/
const roomId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

Deno.serve(async request => {
  const reply = (body: object, status = 200) => Response.json(body, { status, headers: cors })
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (request.method !== 'POST') return reply({ error: 'Method not allowed' }, 405)

  const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) return reply({ error: 'Sign in to continue' }, 401)
  const auth = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: { user } } = await auth.auth.getUser(token)
  if (!user) return reply({ error: 'Sign in to continue' }, 401)

  const body = await request.json().catch(() => null)
  const key = Deno.env.get('YOUTUBE_DATA_API_KEY')
  if (body?.action === 'search') {
    const query = typeof body.query === 'string' ? body.query.trim() : ''
    if (query.length < 2 || query.length > 120 || typeof body.roomId !== 'string' || !roomId.test(body.roomId)) {
      return reply({ error: 'Enter a search between 2 and 120 characters.' }, 400)
    }
    const limit = body.pageSize === 8 ? 8 : 12
    try {
      const { data, error } = await auth.from('room_members').select('room_id')
        .eq('room_id', body.roomId).eq('user_id', user.id).maybeSingle()
      if (error || !data) return reply({ error: 'Join the room before searching for videos.' }, 403)
      if (!key) return reply({ error: 'YouTube search is not configured. You can still paste a video link.' }, 503)
      const url = new URL('https://www.googleapis.com/youtube/v3/search')
      url.search = new URLSearchParams({
        key, q: query, part: 'snippet', type: 'video', maxResults: String(limit),
        videoEmbeddable: 'true', videoSyndicated: 'true',
        fields: 'nextPageToken,items(id/videoId,snippet(title,channelTitle))',
      }).toString()
      if (typeof body.page === 'string' && body.page.length > 0 && body.page.length <= 256) {
        url.searchParams.set('pageToken', body.page)
      }
      const signal = AbortSignal.timeout(8500)
      const response = await fetch(url, { signal })
      if (!response.ok) {
        const upstream = await response.json().catch(() => null)
        const reason = upstream?.error?.errors?.[0]?.reason
        if (response.status === 429 || reason === 'quotaExceeded' || reason === 'dailyLimitExceeded') {
          return reply({ error: 'YouTube search has reached its quota. Paste a link or try again later.' }, 429)
        }
        return reply({ error: 'YouTube search is temporarily unavailable. Try again or paste a link.' }, 502)
      }
      const results = await response.json() as { items?: YouTubeSearchItem[]; nextPageToken?: string }
      const candidates = (results.items ?? []).flatMap(item => {
        const id = item.id?.videoId
        const title = item.snippet?.title
        return id && videoId.test(id) && title
          ? [{ id, title, channel: item.snippet?.channelTitle ?? '' }]
          : []
      })
      const verified = new Map<string, {duration: number | null; views?: string}>()
      if (candidates.length) {
        const details = new URL('https://www.googleapis.com/youtube/v3/videos')
        details.search = new URLSearchParams({
          key, part: 'status,contentDetails,statistics', id: candidates.map(item => item.id).join(','),
          fields: 'items(id,statistics(viewCount),status(embeddable),contentDetails(duration,contentRating(ytRating)))',
        }).toString()
        const checks = await fetch(details, { signal })
        if (!checks.ok) return reply({ error: 'Could not verify which YouTube videos allow embedding. Try again shortly.' }, 502)
        const { items = [] } = await checks.json() as { items?: (YouTubeAvailability & { id: string })[] }
        for (const item of items) if (allowsEmbedding(item)) verified.set(item.id, { duration: seconds(item.contentDetails?.duration), views: item.statistics?.viewCount })
      }
      return reply({ results: candidates.filter(item => verified.has(item.id)).map(item => ({ ...item, ...verified.get(item.id) })), nextPage: results.nextPageToken ?? null })
    } catch {
      return reply({ error: 'Video search is temporarily unavailable. Try again or paste a link.' }, 502)
    }
  }

  if (typeof body?.id !== 'string' || !videoId.test(body.id)) {
    return reply({ error: 'Invalid video ID' }, 400)
  }
  if (!key) return reply({ error: 'YouTube Data API is not configured' }, 503)

  try {
    const url = new URL('https://www.googleapis.com/youtube/v3/videos')
    url.search = new URLSearchParams({ id: body.id, part: 'snippet,contentDetails,status', key }).toString()
    const response = await fetch(url, { signal: AbortSignal.timeout(4500) })
    if (!response.ok) return reply({ error: 'YouTube metadata unavailable' }, 502)
    const data = await response.json()
    const video = data.items?.[0]
    if (!video?.snippet?.title) {
      return reply({ title: 'Unavailable video', channel: null, duration: null, embeddable: false })
    }
    return reply({
      title: video.snippet.title.slice(0, 250),
      channel: video.snippet.channelTitle?.slice(0, 150) ?? null,
      duration: seconds(video.contentDetails?.duration),
      embeddable: allowsEmbedding(video),
    })
  } catch {
    return reply({ error: 'YouTube metadata unavailable' }, 502)
  }
})
