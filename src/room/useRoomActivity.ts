import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { isRoomId, supabase } from '../lib/supabase'
import { decodeDeviceBytes, encodeDeviceBytes } from './deviceKeyCrypto'
import { playbackRecovery } from './playbackContinuity'
import type { PeerMessage } from './usePeerChannel'

type ActivityScope = 'controller' | 'participant' | 'pointer'
type Header = { epoch: string; sender: string; controlEpoch: number; scope: ActivityScope; sequence: number }
type Packet = Header & { ciphertext: string }
type Message = PeerMessage & { scope: ActivityScope; retained?: boolean; ageSeconds?: number }

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })
const maxCiphertext = 48000

async function activityKey(room: string, epoch: string, secret: string) {
  const bytes = Uint8Array.from(secret.match(/../g) ?? [], pair => Number.parseInt(pair, 16))
  const material = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(room),
    info: encoder.encode(JSON.stringify(['synq-room-activity-key-v1', epoch])) }, material,
  { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}

function context(room: string, header: Header) {
  return encoder.encode(JSON.stringify(['synq-room-activity-v1', room, header.epoch, header.sender,
    header.controlEpoch, header.scope, header.sequence]))
}

async function seal(key: CryptoKey, room: string, header: Header, event: string, data: Record<string, unknown>) {
  const body = encoder.encode(JSON.stringify({ event, data }))
  if (body.length > 35972) throw new Error('Room activity is too large.')
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: context(room, header) }, key, body)
  const bytes = new Uint8Array(iv.length + cipher.byteLength)
  bytes.set(iv)
  bytes.set(new Uint8Array(cipher), iv.length)
  return encodeDeviceBytes(bytes)
}

function readPacket(value: unknown, epoch: string, controlEpoch: number, peer: string): Packet | null {
  if (!value || typeof value !== 'object') return null
  const p = value as Record<string, unknown>
  if (p.epoch !== epoch || p.controlEpoch !== controlEpoch || p.sender === peer ||
    typeof p.sender !== 'string' || !isRoomId(p.sender) ||
    (p.scope !== 'controller' && p.scope !== 'participant' && p.scope !== 'pointer') ||
    typeof p.sequence !== 'number' || !Number.isSafeInteger(p.sequence) || p.sequence < 1 ||
    typeof p.ciphertext !== 'string' || p.ciphertext.length < 40 || p.ciphertext.length > maxCiphertext ||
    !/^[A-Za-z0-9_-]+$/.test(p.ciphertext)) return null
  return { epoch, controlEpoch, sender: p.sender, scope: p.scope, sequence: p.sequence, ciphertext: p.ciphertext }
}

export function useRoomActivity({ room, peer, epoch, controlEpoch, secret, receive, refreshKey, refreshControl }: {
  room: string; peer: string; epoch: string; controlEpoch: number; secret?: string
  receive: (message: Message) => void; refreshKey: () => void; refreshControl: () => void
}) {
  const keySecret = secret?.replace(/-/g, '')
  const [connected, setConnected] = useState(false)
  const [restored, setRestored] = useState<{ epoch: string; controlEpoch: number }>()
  const [key, setKey] = useState<{ epoch: string; secret: string; value: CryptoKey }>()
  const [error, setError] = useState('')
  const sequence = useRef(0)
  const handlers = useRef({ refreshKey, refreshControl })
  useEffect(() => { handlers.current = { refreshKey, refreshControl } }, [refreshKey, refreshControl])

  useEffect(() => {
    if (!keySecret || !epoch || !/^[0-9a-f]{32}$/.test(keySecret)) return
    let active = true
    void activityKey(room, epoch, keySecret).then(value => {
      if (active) setKey({ epoch, secret: keySecret, value })
    }).catch(() => { if (active) setError('Could not unlock encrypted room tools.') })
    return () => { active = false }
  }, [room, epoch, keySecret])

  const activeKey = connected && keySecret && key?.epoch === epoch && key.secret === keySecret ? key.value : undefined
  const binding = useMemo(() => activeKey ? { key: activeKey, epoch, controlEpoch } : null, [activeKey, epoch, controlEpoch])
  const transport = useRef<{
    binding: NonNullable<typeof binding>; abort: AbortController
    incoming: Promise<void>; outgoing: Promise<boolean>; pendingReads: number; pendingWrites: number; latest: Map<string, number>
  } | null>(null)

  useEffect(() => {
    if (!binding) return
    const abort = new AbortController()
    transport.current = { binding, abort, incoming: Promise.resolve(), outgoing: Promise.resolve(true),
      pendingReads: 0, pendingWrites: 0, latest: new Map() }
    return () => { abort.abort(); transport.current = null }
  }, [binding])

  const dispatch = useEffectEvent(receive)
  const noticeKeyChange = useEffectEvent((value: unknown) => {
    if (typeof value !== 'string' || !isRoomId(value) || !epoch || value === epoch) return
    transport.current?.abort.abort()
    refreshKey()
  })
  const queuePacket = useEffectEvent((payload: unknown, retained = false) => {
    const current = transport.current
    if (!current || current.binding !== binding || current.pendingReads >= 128) return
    const packetEpoch = retained && payload && typeof payload === 'object' && 'controlEpoch' in payload
      ? payload.controlEpoch : current.binding.controlEpoch
    if (typeof packetEpoch !== 'number' || packetEpoch > current.binding.controlEpoch) return
    const packet = readPacket(payload, current.binding.epoch, packetEpoch, retained ? '' : peer)
    if (!packet) return
    const ageSeconds = retained && payload && typeof payload === 'object' && 'ageSeconds' in payload &&
      typeof payload.ageSeconds === 'number' && Number.isFinite(payload.ageSeconds) ? Math.max(0, payload.ageSeconds) : 0
    current.pendingReads++
    current.incoming = current.incoming.then(async () => {
      const stream = `${packet.sender}:${packet.scope}`
      if (current.abort.signal.aborted || packet.sequence <= (current.latest.get(stream) ?? 0) ||
        (current.latest.size >= 360 && !current.latest.has(stream))) return
      const bytes = decodeDeviceBytes(packet.ciphertext)
      const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12),
        additionalData: context(room, packet) }, current.binding.key, bytes.subarray(12))
      if (current.abort.signal.aborted) return
      const message = JSON.parse(decoder.decode(plaintext))
      if (!message || typeof message.event !== 'string' || message.event.length > 50 || !message.data ||
        typeof message.data !== 'object' || Array.isArray(message.data)) return
      if (!retained) current.latest.set(stream, packet.sequence)
      dispatch({ sender: packet.sender, scope: packet.scope, event: message.event, data: message.data, retained, ageSeconds })
    }).catch(() => undefined).finally(() => { current.pendingReads-- })
    return current.incoming
  })

  useEffect(() => {
    if (!binding || !supabase) return
    const request = new AbortController()
    const timeout = window.setTimeout(() => request.abort(), 5000)
    let active = true
    void Promise.resolve(supabase.rpc('read_retained_room_music', { room }).abortSignal(request.signal)).then(async ({ data }) => {
      if (active && data) await queuePacket(data, true)
    }).catch(() => undefined).finally(() => {
      window.clearTimeout(timeout)
      if (active) setRestored({ epoch, controlEpoch })
    })
    return () => { active = false; window.clearTimeout(timeout); request.abort() }
  }, [binding, room, epoch, controlEpoch])

  useEffect(() => {
    const client = supabase
    if (!client) return
    let active = true
    let channel: ReturnType<typeof client.channel> | undefined
    const recover = playbackRecovery(
      (run, delay) => window.setTimeout(run, delay), timer => window.clearTimeout(timer),
      () => setError('Reconnecting encrypted room tools…'), () => {
        if (navigator.onLine) void subscribe()
        else recover.failed()
      },
    )
    const resume = () => { if (!document.hidden && navigator.onLine) recover.resume() }
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', resume)
    async function subscribe() {
      if (!client || !active) return
      const previous = channel
      channel = undefined
      if (previous) await client.removeChannel(previous).catch(() => undefined)
      try {
        await client.realtime.setAuth()
        if (!active) return
        const current = client.channel(`synq:activity:${room}`, { config: { private: true } })
          .on('broadcast', { event: 'activity' }, ({ payload }) => { if (active && channel === current) queuePacket(payload) })
          .on('broadcast', { event: 'activity-key-changed' }, ({ payload }) => { if (active && channel === current) noticeKeyChange(payload?.epoch) })
        channel = current
        current.subscribe(status => {
          if (!active || channel !== current) return
          setConnected(status === 'SUBSCRIBED')
          if (status === 'SUBSCRIBED') {
            recover.healthy()
            setError('')
          } else recover.failed()
        })
      } catch {
        if (active) { setConnected(false); recover.failed() }
      }
    }
    void subscribe()
    return () => {
      active = false
      recover.healthy()
      window.removeEventListener('online', resume)
      document.removeEventListener('visibilitychange', resume)
      if (channel) void client.removeChannel(channel)
    }
  }, [room])

  const send = useCallback((scope: ActivityScope, event: string, data: Record<string, unknown>) => {
    const active = transport.current
    if (!supabase || !active || !binding || active.binding !== binding || active.pendingWrites >= 160) return Promise.resolve(false)
    const client = supabase
    const current = active
    const { key, epoch: expected_epoch, controlEpoch: expected_control_epoch } = binding
    const header = { epoch: expected_epoch, controlEpoch: expected_control_epoch, sender: peer, scope, sequence: ++sequence.current }
    current.pendingWrites++
    async function publish() {
      try {
        if (current.abort.signal.aborted) return false
        const encrypted_payload = await seal(key, room, header, event, data)
        if (current.abort.signal.aborted) return false
        const args = { room, expected_epoch, author_peer: peer, expected_control_epoch, packet_number: header.sequence, encrypted_payload }
        const retain = scope === 'controller' && event === 'tools-state' && data.type === 'music'
        const result = retain ? await client.rpc('retain_room_music', args).abortSignal(current.abort.signal)
          : await client.rpc('publish_room_activity', { ...args, scope }).abortSignal(current.abort.signal)
        if (retain && result.error?.code === 'PGRST202') {
          const fallback = await client.rpc('publish_room_activity', { ...args, scope }).abortSignal(current.abort.signal)
          return fallback.data === 'sent'
        }
        if (current.abort.signal.aborted) return false
        if (result.data === 'key-changed') { current.abort.abort(); handlers.current.refreshKey() }
        if (result.data === 'control-changed') handlers.current.refreshControl()
        if (result.error?.code === 'PGRST202') setError('Encrypted room tools need the latest Supabase migration.')
        if (result.data === 'sent') setError('')
        return result.data === 'sent'
      } catch { return false }
      finally { current.pendingWrites-- }
    }
    if (scope === 'pointer') return publish()
    current.outgoing = current.outgoing.then(publish)
    return current.outgoing
  }, [binding, room, peer])

  const sendPointer = useCallback((event: string, data: Record<string, unknown>) => send('pointer', event, data), [send])
  const sendRequest = useCallback((event: string, data: Record<string, unknown>) => send('participant', event, data), [send])
  const publishTools = useCallback((data: Record<string, unknown>) => send('controller', 'tools-state', data), [send])
  return { ready: Boolean(binding), musicRestored: restored?.epoch === epoch && restored.controlEpoch === controlEpoch,
    error, sendPointer, sendRequest, publishTools }
}
