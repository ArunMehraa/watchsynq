import { createClient } from 'npm:@supabase/supabase-js@2'
import { AccessToken } from 'npm:livekit-server-sdk@2'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ttl = 14_400

Deno.serve(async request => {
  const reply = (body: object, status = 200) => Response.json(body, { status, headers: cors })
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (request.method !== 'POST') return reply({ error: 'Method unavailable' }, 405)
  const auth = request.headers.get('authorization')
  const jwt = /^Bearer (\S+)$/i.exec(auth ?? '')?.[1]
  if (!auth || !jwt) return reply({ error: 'Sign in required' }, 401)
  try {
    const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: auth } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data: { user } } = await client.auth.getUser(jwt)
    if (!user) return reply({ error: 'Sign in required' }, 401)
    const body = await request.json().catch(() => null)
    if (body?.type === 'turn') {
      const turnId = Deno.env.get('CF_TURN_KEY_ID')
      const turnToken = Deno.env.get('CF_TURN_API_TOKEN')
      if (!turnId || !turnToken) return reply({ error: 'TURN is unconfigured' }, 503)
      // Limit relay credential issuance to users who belong to a Synq room.
      const { data, error } = await client.from('room_members').select('room_id').eq('user_id', user.id).limit(1)
      if (error || !data?.length) return reply({ error: 'Room membership required' }, 403)
      const response = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(turnId)}/credentials/generate-ice-servers`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${turnToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl }),
        signal: AbortSignal.timeout(4500),
      })
      if (!response.ok) return reply({ error: 'Relay service unavailable' }, 502)
      const { iceServers } = await response.json()
      return reply({ iceServers, ttl })
    }
    if (body?.type !== 'sfu' || typeof body.room !== 'string' || !uuid.test(body.room)
      || typeof body.peer !== 'string' || !uuid.test(body.peer) || typeof body.publish !== 'boolean') {
      return reply({ error: 'Invalid room request' }, 400)
    }
    const url = Deno.env.get('LIVEKIT_URL')
    const key = Deno.env.get('LIVEKIT_API_KEY')
    const secret = Deno.env.get('LIVEKIT_API_SECRET')
    if (!url?.startsWith('wss://') || !key || !secret) return reply({ error: 'SFU is unconfigured' }, 503)
    const { data, error } = await client.from('room_members').select('room_id').eq('room_id', body.room).eq('user_id', user.id).maybeSingle()
    if (error || !data) return reply({ error: 'Room membership required' }, 403)
    const token = new AccessToken(key, secret, { identity: `${user.id}:${body.peer}`, ttl: '5m' })
    token.addGrant({
      roomJoin: true, room: `synq-screen-${body.room}`,
      canSubscribe: !body.publish, canPublish: body.publish, canPublishData: false,
      ...(body.publish ? { canPublishSources: ['screen_share', 'screen_share_audio'] } : {}),
    })
    return reply({ url, token: await token.toJwt() })
  } catch {
    return reply({ error: 'Could not prepare the media connection' }, 502)
  }
})
