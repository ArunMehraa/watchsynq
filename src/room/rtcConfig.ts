import { supabase } from '../lib/supabase'

const stun: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }]
let cached: { servers: RTCIceServer[]; expires: number } | null = null
let pending: Promise<RTCIceServer[]> | null = null

export function currentIceServers() {
  void getIceServers()
  return cached && Date.now() < cached.expires ? cached.servers : stun
}

export function clearIceCredentials() { cached = null; pending = null }

export function getIceServers(): Promise<RTCIceServer[]> {
  if (!supabase || import.meta.env.VITE_ENABLE_TURN !== 'true') return Promise.resolve(stun)
  if (cached && Date.now() < cached.expires) return Promise.resolve(cached.servers)
  if (pending) return pending
  const controller = new AbortController()
  const timeout = window.setTimeout(() => controller.abort(), 5500)
  const request = supabase.functions.invoke<{ iceServers: RTCIceServer[]; ttl: number }>('room-network', {
    body: { type: 'turn' }, signal: controller.signal,
  }).then(({ data, error }) => {
    if (error || !data || !Array.isArray(data.iceServers) || !Number.isFinite(data.ttl)) return stun
    const servers = [...stun, ...data.iceServers.flatMap(server => {
      const urls = (typeof server.urls === 'string' ? [server.urls] : server.urls).filter(url => !/:53(?:\?|$)/.test(url))
      return urls.length ? [{ ...server, urls }] : []
    })]
    if (pending === request) cached = { servers, expires: Date.now() + Math.max(0, data.ttl - 1800) * 1000 }
    return servers
  }).catch(() => stun).finally(() => {
    window.clearTimeout(timeout)
    if (pending === request) pending = null
  })
  pending = request
  return request
}
