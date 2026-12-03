import { AwsClient } from 'npm:aws4fetch@1.0.20'
import { createClient } from 'npm:@supabase/supabase-js@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const reply = (body: object, status = 200) => Response.json(body, { status, headers: cors })

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (request.method !== 'POST') return reply({ error: 'Use POST.' }, 405)
  const auth = request.headers.get('Authorization') || ''
  if (!auth.startsWith('Bearer ')) return reply({ error: 'Sign in to Synq.' }, 401)
  try {
    const url = Deno.env.get('SUPABASE_URL')!
    const session = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: auth } }, auth: { persistSession: false },
    })
    const { data: { user } } = await session.auth.getUser(auth.slice(7))
    if (!user) return reply({ error: 'Sign in to Synq.' }, 401)
    const body = await request.json().catch(() => null)
    if (!body || !uuid.test(body.id) || !['read', 'write', 'publish', 'discard', 'remove'].includes(body.action)) {
      return reply({ error: 'Invalid music request.' }, 400)
    }
    const { id, action, kind, library = 'music' } = body
    if (library !== 'music' && library !== 'karaoke') return reply({ error: 'Invalid music library.' }, 400)
    const { data: track, error } = await session.from('music_tracks')
      .select('owner_id,status,size,has_artwork,audio_version,artwork_version').eq('id', id).eq('library_scope', library).maybeSingle()
    if (error) throw error
    if (!track) return action === 'discard' || action === 'remove' ? reply({ ok: true }) : reply({ error: 'Track unavailable.' }, 404)
    if (action !== 'read' && track.owner_id !== user.id) return reply({ error: 'Only the uploader can change this track.' }, 403)

    const prefix = library === 'karaoke' ? 'B2_KARAOKE_' : 'B2_'
    const endpoint = Deno.env.get(prefix + 'S3_ENDPOINT')?.replace(/\/$/, '')
    const bucket = Deno.env.get(prefix + 'BUCKET_NAME')
    const region = Deno.env.get(prefix + 'REGION')
    const key = Deno.env.get(prefix + 'KEY_ID')
    const secret = Deno.env.get(prefix + 'APPLICATION_KEY')
    const musicBucket = Deno.env.get('B2_BUCKET_NAME')
    if (!endpoint || !/^https:\/\/s3\.[a-z0-9-]+\.backblazeb2\.com$/.test(endpoint) ||
      !bucket || !/^[a-z0-9-]+$/.test(bucket) || !region || !key || !secret ||
      (library === 'karaoke' && bucket === musicBucket)) {
      return reply({ error: library === 'karaoke' ? 'A separate Karaoke Backblaze bucket must be configured.' : 'Backblaze B2 is not configured.' }, 503)
    }
    const b2 = new AwsClient({ accessKeyId: key, secretAccessKey: secret, region, service: 's3' })
    const object = (part: string) => new URL(`${endpoint}/${bucket}/synq/${track.owner_id}/${part}/${id}`)
    const parts = track.has_artwork ? ['audio', 'artwork'] : ['audio']
    const versionFor = (part: string): string | null => part === 'audio' ? track.audio_version : track.artwork_version
    if (action === 'read' || action === 'write') {
      if (!parts.includes(kind)) return reply({ error: 'Invalid music file.' }, 400)
      if (track.status !== (action === 'read' ? 'published' : 'draft')) return reply({ error: 'File unavailable.' }, 409)
      const target = object(kind)
      if (action === 'read') target.searchParams.set('versionId', versionFor(kind)!)
      target.searchParams.set('X-Amz-Expires', action === 'read' && kind === 'audio' && body.stream === true ? '7200' : '300')
      const signed = await b2.sign(target.href, { method: action === 'read' ? 'GET' : 'PUT', aws: { signQuery: true } })
      return reply({ url: signed.url, library })
    }

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
    const owned = () => admin.from('music_tracks')
    if (action === 'publish') {
      if (track.status === 'published') return reply({ ok: true })
      if (track.status !== 'draft') return reply({ error: 'Upload unavailable.' }, 409)
      const versions: Record<string, string> = {}
      for (const part of parts) {
        const head = await b2.fetch(object(part).href, { method: 'HEAD' })
        const version = head.headers.get('x-amz-version-id')
        if (!head.ok || !version || (part === 'audio' && Number(head.headers.get('content-length')) !== track.size)) {
          return reply({ error: 'B2 has not received the complete upload.' }, 409)
        }
        versions[part + '_version'] = version
      }
      const result = await owned().update({ status: 'published', ...versions }).eq('id', id).eq('owner_id', user.id).eq('status', 'draft').select('id')
      if (result.error) throw result.error
      return result.data?.length ? reply({ ok: true }) : reply({ error: 'Upload changed.' }, 409)
    }

    // Discard only an unfinished upload, including after a lost publish response.
    if (action === 'discard' && track.status !== 'draft') return reply({ ok: true })
    const hidden = await owned().update({ status: 'deleting' }).eq('id', id).eq('owner_id', user.id).eq('status', track.status).select('id')
    if (hidden.error) throw hidden.error
    if (!hidden.data?.length) return reply({ error: 'Track changed. Try again.' }, 409)
    for (const part of parts) {
      const target = object(part)
      let version = versionFor(part)
      if (!version) {
        const head = await b2.fetch(target.href, { method: 'HEAD' })
        if (head.status === 404) continue
        version = head.headers.get('x-amz-version-id')
        if (!head.ok || !version) throw new Error('Could not inspect upload.')
      }
      target.searchParams.set('versionId', version)
      const removed = await b2.fetch(target.href, { method: 'DELETE' })
      if (!removed.ok && removed.status !== 404) throw new Error('Could not remove upload.')
    }
    const result = await owned().delete().eq('id', id).eq('owner_id', user.id).eq('status', 'deleting')
    if (result.error) throw result.error
    return reply({ ok: true })
  } catch {
    return reply({ error: 'Music storage request failed. Please retry.' }, 502)
  }
})
