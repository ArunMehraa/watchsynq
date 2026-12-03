import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { isRoomId, supabase } from '../lib/supabase'
import { openDeviceRoomKey, sealDeviceRoomKey, type DeviceIdentity, type RoomKeyContext } from './deviceKeyCrypto'
import { getRoomDevice } from './roomDeviceStore'
import type { PeerMessage } from './usePeerChannel'

type Sharing = RoomKeyContext & { secret: string }
type Receiving = RoomKeyContext & { peer: string; unlock: (secret: string) => Promise<boolean> }
type Options = {
  room: string
  user: string
  controller: string
  sender: string
  online: boolean
  send: (event: string, data: Record<string, unknown>) => void
  sharing?: Sharing
  receiving?: Receiving
}

function matches(data: Record<string, unknown>, context: RoomKeyContext) {
  return data.kind === context.kind && data.session === context.session && data.commitment === context.commitment
}

function contextOf({ kind, session, commitment }: RoomKeyContext) { return { kind, session, commitment } }

async function admittedDevice(room: string, peer: string) {
  if (!supabase) return
  const { data, error } = await supabase.rpc('read_room_crypto_devices', { room, target_peer: peer })
  if (error) throw error
  return data?.[0]
}

export function useRoomDeviceKeys({ room, user, controller, sender, online, send, sharing, receiving }: Options) {
  const scope = JSON.stringify([user, room])
  const [identity, setIdentity] = useState<DeviceIdentity>()
  const [registered, setRegistered] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(new Set<string>())
  const recentRequests = useRef(new Map<string, number>())
  const latest = useRef({ sharing, receiving, controller, registered })
  useEffect(() => { latest.current = { sharing, receiving, controller, registered } }, [sharing, receiving, controller, registered])

  useEffect(() => {
    const abort = new AbortController()
    void getRoomDevice(scope, abort.signal).then(device => {
      if (device && !abort.signal.aborted) setIdentity(device)
    }).catch(() => {
      if (!abort.signal.aborted) setError('This browser could not save its room encryption key.')
    })
    return () => {
      abort.abort()
      latest.current = { controller: '', registered: false, sharing: undefined, receiving: undefined }
    }
  }, [scope])

  useEffect(() => {
    if (!identity || !supabase) return
    const client = supabase
    const publicKey = identity.publicKey
    const abort = new AbortController()
    let timer: number | undefined
    let registering = false
    let registrationExpires = 0
    async function register() {
      if (registering || abort.signal.aborted) return
      registering = true
      let enrolled = false
      const request = new AbortController()
      const cancel = () => request.abort()
      abort.signal.addEventListener('abort', cancel, { once: true })
      const timeout = window.setTimeout(cancel, 9000)
      try {
        if (!navigator.onLine) return
        const { data, error } = await client.rpc('register_room_crypto_device', {
          room, peer: sender, device_key: publicKey,
        }).abortSignal(request.signal)
        if (abort.signal.aborted) return
        enrolled = data === true && !error
        if (enrolled) registrationExpires = Date.now() + 110_000
        const stillRegistered = Date.now() < registrationExpires && error?.code !== '42501'
        setRegistered(stillRegistered)
        setError(stillRegistered ? '' : error?.code === 'PGRST202'
          ? 'Apply the room encryption migrations in Supabase.'
          : 'Could not connect this device to room encryption. Retrying…')
      } catch {
        if (!abort.signal.aborted && Date.now() >= registrationExpires) {
          setRegistered(false)
          setError('Could not connect this device to room encryption. Retrying…')
        }
      } finally {
        window.clearTimeout(timeout)
        abort.signal.removeEventListener('abort', cancel)
        registering = false
        if (!abort.signal.aborted) timer = window.setTimeout(() => void register(), enrolled ? 40000 : 4000)
      }
    }
    const renew = () => {
      if (registering || !navigator.onLine) return
      window.clearTimeout(timer)
      void register()
    }
    const foreground = () => { if (!document.hidden && Date.now() + 45_000 >= registrationExpires) renew() }
    window.addEventListener('online', renew)
    window.addEventListener('pageshow', foreground)
    document.addEventListener('visibilitychange', foreground)
    void register()
    return () => {
      abort.abort()
      window.clearTimeout(timer)
      window.removeEventListener('online', renew)
      window.removeEventListener('pageshow', foreground)
      document.removeEventListener('visibilitychange', foreground)
      setRegistered(false)
    }
  }, [identity, room, sender])

  const requestKey = useEffectEvent(() => {
    if (!online || !registered || !receiving) return
    send('room-file-key-request', { to: receiving.peer, ...contextOf(receiving) })
  })
  const needsKey = Boolean(receiving)
  useEffect(() => {
    if (!online || !registered || !needsKey) return
    requestKey()
    const timer = window.setInterval(requestKey, 3000)
    return () => window.clearInterval(timer)
  }, [online, registered, needsKey, receiving?.session, receiving?.commitment, receiving?.peer])

  async function receive({ event, sender: peer, data }: PeerMessage) {
    if (!registered || !identity || !online || data.to !== sender || !isRoomId(peer)) return
    const { sharing, receiving, controller } = latest.current
    const requesting = event === 'room-file-key-request' && sharing && controller === user && matches(data, sharing)
    const answering = event === 'room-file-key' && receiving && receiving.peer === peer && matches(data, receiving) &&
      typeof data.envelope === 'string' && /^[A-Za-z0-9_-]{80}$/.test(data.envelope)
    if ((!requesting && !answering) || pending.current.has(peer) || pending.current.size >= 12) return
    const now = performance.now()
    const recent = recentRequests.current.get(peer)
    if (requesting && recent !== undefined && now - recent < 2000) return
    if (requesting) {
      if (recentRequests.current.size >= 80) {
        const oldest = recentRequests.current.keys().next().value
        if (oldest !== undefined) recentRequests.current.delete(oldest)
      }
      recentRequests.current.delete(peer)
      recentRequests.current.set(peer, now)
    }
    pending.current.add(peer)
    try {
      const device = await admittedDevice(room, peer)
      if (!device || (answering && device.user_id !== controller)) return
      const stillAdmitted = async () => {
        const current = await admittedDevice(room, peer)
        return current?.user_id === device.user_id && current.public_key === device.public_key
      }
      if (requesting && sharing) {
        const envelope = await sealDeviceRoomKey(identity, device.public_key, room, sharing, sharing.secret)
        if (await stillAdmitted() && latest.current.registered && latest.current.controller === user && latest.current.sharing &&
          matches(contextOf(sharing), latest.current.sharing)) {
          send('room-file-key', { to: peer, ...contextOf(sharing), envelope })
        }
      } else if (answering && receiving && typeof data.envelope === 'string') {
        const secret = await openDeviceRoomKey(identity, device.public_key, room, receiving, data.envelope)
        if (!await stillAdmitted()) return
        const current = latest.current.receiving
        if (latest.current.registered && latest.current.controller === device.user_id && current?.peer === peer && matches(contextOf(receiving), current)) {
          await current.unlock(secret)
        }
      }
    } catch { /* The receiving device retries while it is waiting for the key. */ }
    finally { pending.current.delete(peer) }
  }

  return { identity, registered, error, receive }
}
