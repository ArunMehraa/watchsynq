import { useEffect, useRef, useState } from 'react'
import { supabase, type ChatKeyEnvelope } from '../lib/supabase'
import { openDeviceRoomKey, sealDeviceRoomKey, type DeviceIdentity } from './deviceKeyCrypto'
import { createRoomFileKey, unlockRoomFileKey } from './roomFileCrypto'

type OpenKey = { tag: string; secret: string; key: CryptoKey; commitment: string }
type KeyState = { epoch: string; keys: Map<string, OpenKey> }
type Options = {
  room: string; owner: string; controller: string; user: string; peer: string; identity?: DeviceIdentity
  registered: boolean; deliveryRevision: number
}

function keyContext(epoch: string, commitment: string) { return { kind: 'chat' as const, session: epoch, commitment } }

async function openKey(room: string, identity: DeviceIdentity, box: ChatKeyEnvelope, known?: OpenKey) {
  const tag = `${box.publisher_key}:${box.envelope}:${box.commitment}`
  if (known?.tag === tag) return known
  try {
    const secret = await openDeviceRoomKey(identity, box.publisher_key, room, keyContext(box.epoch, box.commitment), box.envelope)
    const key = await unlockRoomFileKey(room, box.epoch, box.commitment, secret, 'chat')
    return key ? { tag, secret, key, commitment: box.commitment } : undefined
  } catch { return undefined }
}

export function useRoomChatKeys({ room, owner, controller, user, peer, identity, registered, deliveryRevision }: Options) {
  const [state, setState] = useState<KeyState>(() => ({ epoch: '', keys: new Map() }))
  const [updatedEpoch, setUpdatedEpoch] = useState('')
  const [recovering, setRecovering] = useState(false)
  const lastUsableEpoch = useRef('')
  const replacedEpoch = useRef('')
  const [setupError, setSetupError] = useState('')
  const [revision, setRevision] = useState(0)
  const current = useRef(state)
  const wake = useRef<() => void>(() => undefined)
  const refresh = () => setRevision(value => value + 1)

  useEffect(() => {
    if (!supabase || !identity || !registered) return
    const client = supabase
    const device = identity
    const abort = new AbortController()
    const delivered = new Set<string>()
    let timer: number | undefined
    let syncing = false
    let followUp = false
    let missing: { epoch: string; since: number } | undefined
    const canPrepareKey = user === owner || user === controller

    function readState(signal: AbortSignal) {
      return client.rpc('read_room_chat_key_state', { room, device_key: device.publicKey })
        .abortSignal(signal).single()
    }

    async function publish(epoch: string, key: Omit<OpenKey, 'tag'>, targetPeer: string, publicKey: string, signal: AbortSignal) {
      const envelope = await sealDeviceRoomKey(device, publicKey, room, keyContext(epoch, key.commitment), key.secret).catch(() => null)
      if (!envelope || signal.aborted) return false
      const { data, error } = await client.rpc('publish_room_chat_key', { room, expected_epoch: epoch,
        key_commitment: key.commitment, publisher_peer: peer, recipient_peer: targetPeer, recipient_public_key: publicKey,
        key_envelope: envelope }).abortSignal(signal)
      if (error?.code === '42501' && user !== owner) return false
      if (error) throw error
      return data === true
    }

    async function sync() {
      if (!navigator.onLine || abort.signal.aborted) return
      syncing = true
      const cycle = new AbortController()
      const cancel = () => cycle.abort()
      const signal = cycle.signal
      abort.signal.addEventListener('abort', cancel, { once: true })
      const timeout = window.setTimeout(cancel, 12_000)
      let delay = 4500
      try {
        const { data, error } = await readState(signal)
        if (signal.aborted) return
        if (error) throw error
        const keys = new Map<string, OpenKey>()
        // Supabase checks the publisher and the active key commitment.
        for (const box of data.envelopes) {
          if (keys.has(box.epoch) ||
            (box.epoch === data.epoch && box.commitment !== data.commitment)) continue
          const opened = await openKey(room, device, box, current.current.keys.get(box.epoch))
          if (opened) keys.set(box.epoch, opened)
          if (signal.aborted) return
        }
        if (canPrepareKey && !data.commitment) {
          const candidate = await createRoomFileKey(room, data.epoch, 'chat')
          if (await publish(data.epoch, candidate, peer, device.publicKey, signal)) keys.set(data.epoch, { ...candidate, tag: '' })
        }
        if (signal.aborted) return
        const previous = current.current
        const active = keys.get(data.epoch)
        if (previous.epoch !== data.epoch || keys.size !== previous.keys.size ||
          [...keys].some(([epoch, key]) => previous.keys.get(epoch) !== key)) {
          if (previous.epoch !== data.epoch) delivered.clear()
          current.current = { epoch: data.epoch, keys }
          setState(current.current)
        }
        setSetupError('')
        const needsRecovery = canPrepareKey && Boolean(data.commitment) && !active
        setRecovering(needsRecovery)
        delay = active ? 30_000 : 2000
        if (active && lastUsableEpoch.current !== data.epoch) {
          if (lastUsableEpoch.current || (replacedEpoch.current && replacedEpoch.current !== data.epoch)) {
            setUpdatedEpoch(data.epoch)
          }
          lastUsableEpoch.current = data.epoch
          replacedEpoch.current = ''
        }

        if (needsRecovery) {
          // Give a device holding the existing key time to deliver an envelope.
          if (missing?.epoch !== data.epoch) missing = { epoch: data.epoch, since: performance.now() }
          if (performance.now() - missing.since < 12000) return
          const { data: latest, error: latestError } = await readState(signal)
          if (signal.aborted) return
          if (latestError) throw latestError
          if (latest.epoch === data.epoch) {
            for (const box of latest.envelopes) {
              if (box.epoch === latest.epoch && box.commitment === latest.commitment &&
                await openKey(room, device, box)) {
                delay = 0
                return
              }
            }
            if (signal.aborted) return
            const { data: rotated, error: rotateError } = await client.rpc('recover_room_chat_key', {
              room, expected_epoch: data.epoch, requester_peer: peer,
            }).abortSignal(signal)
            if (rotateError) throw rotateError
            if (!rotated) { delay = 4500; return }
            replacedEpoch.current = data.epoch
          }
          missing = undefined
          delay = 0
          return
        }
        missing = undefined
        if (!active) return

        const { data: connected, error: deviceError } = await client.rpc('read_room_crypto_devices', { room }).abortSignal(signal)
        if (deviceError) throw deviceError
        for (const target of connected) {
          if (signal.aborted) return
          if (target.peer_id === peer) continue
          const id = `${data.epoch}:${target.peer_id}:${target.public_key}`
          if (!delivered.has(id) && await publish(data.epoch, active, target.peer_id, target.public_key, signal)) delivered.add(id)
        }
      } catch (error) {
        if (!abort.signal.aborted) {
          setSetupError((error as { code?: string })?.code === 'PGRST202'
            ? 'Encrypted chat needs the latest Supabase migration.' : 'Could not sync encrypted chat keys. Retrying…')
        }
      } finally {
        window.clearTimeout(timeout)
        abort.signal.removeEventListener('abort', cancel)
        syncing = false
        if (!abort.signal.aborted) timer = window.setTimeout(() => void sync(), followUp ? 750 : delay)
        followUp = false
      }
    }

    const retry = () => {
      if (syncing) { followUp = true; return }
      window.clearTimeout(timer)
      timer = window.setTimeout(() => void sync(), 300)
    }
    const foreground = () => { if (!document.hidden) retry() }
    wake.current = retry
    window.addEventListener('online', retry)
    window.addEventListener('pageshow', foreground)
    document.addEventListener('visibilitychange', foreground)
    void sync()
    return () => {
      abort.abort()
      window.clearTimeout(timer)
      wake.current = () => undefined
      window.removeEventListener('online', retry)
      window.removeEventListener('pageshow', foreground)
      document.removeEventListener('visibilitychange', foreground)
    }
  }, [room, owner, controller, user, peer, identity, registered, revision])

  useEffect(() => { if (deliveryRevision) wake.current() }, [deliveryRevision])

  function refreshActiveKey() {
    current.current = { ...current.current, epoch: '' }
    setState(current.current)
    refresh()
  }

  useEffect(() => {
    if (!updatedEpoch) return
    const timeout = window.setTimeout(() => setUpdatedEpoch(''), 12000)
    return () => window.clearTimeout(timeout)
  }, [updatedEpoch])

  return {
    keys: state.keys, epoch: state.epoch, ready: Boolean(registered && state.keys.get(state.epoch)),
    keyUpdated: Boolean(updatedEpoch && updatedEpoch === state.epoch),
    recovering, setupError, refreshActiveKey,
  }
}
