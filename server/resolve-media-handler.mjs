import { createClient } from '@supabase/supabase-js'
import { publicPageUrl, resolvePageMedia } from './page-media.mjs'

const roomIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

async function requestBody(request) {
  if (typeof request.body === 'object' && request.body !== null) return request.body
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    const bytes = Buffer.from(chunk)
    size += bytes.length
    if (size > 8192) return null
    chunks.push(bytes)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

export async function handleResolveMedia(request, response, env) {
  function reply(status, body) {
    response.statusCode = status
    response.setHeader('Content-Type', 'application/json; charset=utf-8')
    response.setHeader('Cache-Control', 'no-store')
    response.end(JSON.stringify(body))
  }
  if (request.method !== 'POST') return reply(405, { error: 'Method not allowed.' })
  const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1]
  if (!token) return reply(401, { error: 'Sign in to discover videos on a page.' })
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_PUBLISHABLE_KEY) {
    return reply(503, { error: 'Page-link discovery is not configured.' })
  }

  const body = await requestBody(request).catch(() => null)
  const page = typeof body?.url === 'string' && publicPageUrl(body.url)
  if (!page || typeof body?.roomId !== 'string' || !roomIdPattern.test(body.roomId)) {
    return reply(400, { error: 'Enter a public HTTPS page URL.' })
  }

  const signal = AbortSignal.timeout(8500)
  try {
    const supabase = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_PUBLISHABLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        headers: { Authorization: `Bearer ${token}` },
        fetch: (input, init) => fetch(input, { ...init, signal }),
      },
    })
    const { data: { user } } = await supabase.auth.getUser(token)
    if (!user) return reply(401, { error: 'Sign in again to discover videos.' })
    const { data: member, error } = await supabase.from('room_members').select('room_id')
      .eq('room_id', body.roomId).eq('user_id', user.id).maybeSingle()
    if (error || !member) return reply(403, { error: 'Join the room before discovering videos.' })

    const media = await resolvePageMedia(page, signal)
    if (media) return reply(200, media)
    return reply(422, { error: 'No supported video was found. Try a media link or share the browser tab.' })
  } catch {
    return reply(422, { error: 'Could not read this public video page. Try a media link or share the browser tab.' })
  }
}
