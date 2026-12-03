import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { playbackRecovery } from './playbackContinuity'
import { randomId } from '../lib/randomId'
import { supabase, type ChatMessage } from '../lib/supabase'
import { clockNow, clockSample, readSnapshot, type Playback, type PlaybackEvent, type Snapshot } from './playback'

export type Viewer = { id: string; name: string; avatar: string; typingUntil: number; inVoice: boolean; peers: string[] }
type PresenceProfile = { name: string; avatar: string }

type Connection = 'connecting' | 'connected' | 'offline'

export function useRoomChannel(roomId: string, userId: string, profile: PresenceProfile, controllerId: string, controlEpoch: number, sender: string, coordination: boolean, sendPeer: (event: string, data: Record<string, unknown>) => void, receive: (snapshot: Snapshot) => void, receiveTools: (payload: unknown) => void, receiveCommand: (payload: unknown) => void) {
  const host = userId === controllerId
  const handler = useRef(receive)
  const toolsHandler = useRef(receiveTools)
  const commandHandler = useRef(receiveCommand)
  const requestCalibration = useRef<() => void>(() => undefined)
  const channelRef = useRef<RealtimeChannel | null>(null)
  const clockOffsets = useRef(new Map<string, { rtt: number; offset: number }>())
  const sequence = useRef(0)
  const removal = useRef<Promise<unknown> | null>(null)
  const authority = useRef({ id: controllerId, epoch: controlEpoch })
  const resume = useRef<() => void>(() => undefined)
  const delivery = useRef<(ok: boolean, sequence: number) => void>(() => undefined)
  const seekVersion = useRef(0)
  const [showOutage, setShowOutage] = useState(false)
  const [connection, setConnection] = useState<Connection>('connecting')
  const presence = useRef({ typingUntil: 0, inVoice: false })
  const [viewers, setViewers] = useState<Viewer[]>([])
  const [joinNotices, setJoinNotices] = useState<ChatMessage[]>([])
  const [latency, setLatency] = useState<number | null>(null)

  useEffect(() => { handler.current = receive; toolsHandler.current = receiveTools; commandHandler.current = receiveCommand }, [receive, receiveTools, receiveCommand])
  useEffect(() => { authority.current = { id: controllerId, epoch: controlEpoch } }, [controllerId, controlEpoch])
  useEffect(() => { setJoinNotices([]) }, [roomId])

  useEffect(() => {
    const client = supabase
    if (!client) return
    let active = true
    let channel: RealtimeChannel | undefined
    setShowOutage(false)
    setConnection('connecting')
    setViewers([])
    const latestBySender = new Map<string, number>()
    const offsets = clockOffsets.current
    offsets.clear()
    const pings = new Map<string, number>()
    let timers: number[] = []
    let calibrating = false
    const calibrate = (peer: RealtimeChannel) => {
      if (host || calibrating) return
      calibrating = true
      timers.forEach(timer => window.clearTimeout(timer))
      pings.clear()
      timers = [window.setTimeout(() => { calibrating = false; pings.clear() }, 2200)]
      for (let index = 0; index < 3; index++) timers.push(window.setTimeout(() => {
        if (!active || channelRef.current !== peer) return
        const id = randomId()
        const t0 = clockNow()
        pings.set(id, t0)
        sendPeer('clock-ping', { id, t0 })
      }, index * 180))
    }
    const offsetFor = (payload: unknown) => {
      if (!payload || typeof payload !== 'object' || !('sender' in payload) || typeof payload.sender !== 'string') return
      return offsets.get(payload.sender)?.offset
    }
    const validAuthority = (payload: unknown) => {
      if (!payload || typeof payload !== 'object') return false
      const packet = payload as Record<string, unknown>
      return packet.controller === authority.current.id && packet.controlEpoch === authority.current.epoch
        || authority.current.epoch === 0 && packet.controller === undefined && packet.controlEpoch === undefined
    }

    const lastSeek = new Map<string, number>()
    const recovery = playbackRecovery(
      (run, delay) => window.setTimeout(run, delay), timer => window.clearTimeout(timer),
      () => setShowOutage(true), () => {
        if (!navigator.onLine) { recovery.failed(); return }
        void open()
      },
    )
    let lastResult = 0
    delivery.current = (ok, number) => {
      if (number <= lastResult) return
      lastResult = number
      if (ok) {
        recovery.healthy()
        setShowOutage(false)
      } else recovery.failed()
    }
    resume.current = recovery.resume
    const foreground = () => { if (!document.hidden && navigator.onLine) recovery.resume() }
    window.addEventListener('online', foreground)
    document.addEventListener('visibilitychange', foreground)

    async function open() {
      if (!client) return
      const old = channel
      channel = undefined
      channelRef.current = null
      if (old) setConnection('offline')
      if (old) removal.current = client.removeChannel(old).catch(() => undefined)
      try {
        await removal.current
        if (!active) return
        await client.realtime.setAuth()
        if (!active) return
        channel = client.channel(`synq:screening:${roomId}`, {
          config: { private: true, broadcast: { ack: true, self: false }, presence: { key: userId } },
        })
        const current = channel
        let previousViewers: Set<string> | undefined
        current
          .on('broadcast', { event: 'playback' }, ({ payload }) => {
            if (!validAuthority(payload)) return
            const state = readSnapshot(payload, offsetFor(payload))
            if (!active || channel !== current || !state || state.sender === sender || state.sequence <= (latestBySender.get(state.sender) ?? 0)) return
            if (!latestBySender.has(state.sender) && !offsets.has(state.sender)) calibrate(current)
            latestBySender.set(state.sender, state.sequence)
            if (state.seekVersion === undefined) {
              if (state.event === 'SEEK' || state.event === 'VIDEO') lastSeek.set(state.sender, state.sequence)
              state.seekVersion = lastSeek.get(state.sender) ?? 0
            }
            handler.current(state)
          })
          .on('broadcast', { event: 'playback-command' }, ({ payload }) => {
            if (active && channel === current && host && payload?.controlEpoch === authority.current.epoch) commandHandler.current(payload)
          })
          .on('broadcast', { event: 'room-tools' }, ({ payload }) => {
            if (!active || channel !== current || host || !validAuthority(payload)) return
            if (payload.type === 'streaming-playback' && typeof payload.playback?.sampledAt === 'number') {
              const offset = offsetFor(payload)
              const receivedAt = clockNow()
              const sampledAt = offset === undefined ? receivedAt : payload.playback.sampledAt - offset
              if (sampledAt < receivedAt - 10_000) return
              toolsHandler.current({ ...payload, playback: { ...payload.playback, sampledAt: Math.min(receivedAt, sampledAt) } })
              return
            }
            toolsHandler.current(payload)
          })
          .on('broadcast', { event: 'clock-pong' }, ({ payload }) => {
            if (!active || channel !== current || host || !validAuthority(payload) || payload?.target !== sender || typeof payload.sender !== 'string') return
            const t0 = pings.get(payload.id)
            if (t0 === undefined) return
            pings.delete(payload.id)
            const sample = clockSample(t0, payload.t1, payload.t2, clockNow())
            if (!sample || sample.rtt >= (offsets.get(payload.sender)?.rtt ?? Infinity)) return
            offsets.set(payload.sender, sample)
            setLatency(Math.round(sample.rtt))
          })
          .on('presence', { event: 'sync' }, () => {
            if (!active || channel !== current) return
            const entries = Object.entries(current.presenceState<{ peer?: string; name?: string; avatar?: string; typingUntil?: number; inVoice?: boolean }>())
            const nextViewers = entries.map(([id, devices]) => {
              const profile = devices[0]
              return {
                id, peers: devices.flatMap(device => typeof device.peer === 'string' ? [device.peer] : []),
                name: typeof profile?.name === 'string' ? profile.name.slice(0, 100) : 'Viewer',
                avatar: typeof profile?.avatar === 'string' && profile.avatar.startsWith('https://') ? profile.avatar : '',
                inVoice: devices.some(device => device.inVoice === true),
                typingUntil: Math.max(0, ...devices.map(device =>
                  typeof device.typingUntil === 'number' && Number.isFinite(device.typingUntil) ? device.typingUntil : 0)),
              }
            })
            setViewers(nextViewers)
            if (!nextViewers.some(viewer => viewer.id === userId && viewer.peers.includes(sender))) {
              previousViewers = undefined
              return
            }
            const previous = previousViewers
            previousViewers = new Set(nextViewers.map(viewer => viewer.id))
            // The first presence snapshot after joining or reconnecting is the baseline.
            if (!previous) return
            const createdAt = new Date().toISOString()
            const arrivals: ChatMessage[] = nextViewers.filter(viewer => viewer.id !== userId && !previous.has(viewer.id))
              .map(viewer => ({ id: `join-${randomId()}`, room_id: roomId, user_id: null, author: viewer.name,
                entry_kind: 'join', body: 'joined the room', created_at: createdAt, video_id: null, video_time: null }))
            if (arrivals.length) setJoinNotices(current => [...current, ...arrivals].slice(-50))
          })
          .subscribe(status => {
            if (!active || channel !== current) return
            if (status === 'SUBSCRIBED') {
              channelRef.current = current
              recovery.healthy()
              setShowOutage(false)
              setConnection('connected')
              offsets.clear()
              setLatency(null)
              calibrating = false
              requestCalibration.current = () => calibrate(current)
              void current.track({ peer: sender, name: profile.name, avatar: profile.avatar, ...presence.current }).catch(() => undefined)
            } else {
              previousViewers = undefined
              channelRef.current = null
              requestCalibration.current = () => undefined
              setConnection('offline')
              recovery.failed()
            }
          })
      } catch {
        if (active) { setConnection('offline'); recovery.failed() }
      }
    }
    void open()

    return () => {
      active = false
      recovery.healthy()
      delivery.current = () => undefined
      resume.current = () => undefined
      window.removeEventListener('online', foreground)
      document.removeEventListener('visibilitychange', foreground)
      channelRef.current = null
      requestCalibration.current = () => undefined
      timers.forEach(timer => window.clearTimeout(timer))
      if (channel) removal.current = client.removeChannel(channel).catch(() => undefined)
    }
  }, [roomId, userId, sender, profile.name, profile.avatar, host, sendPeer])

  useEffect(() => {
    if (!host && coordination && connection === 'connected') {
      requestCalibration.current()
      sendPeer('state-request', {})
    }
  }, [host, coordination, connection, controlEpoch, sendPeer])

  const broadcast = useCallback(async (event: PlaybackEvent, state: Playback, queueItemId: string | null) => {
    const channel = channelRef.current
    if (!host) return false
    const number = ++sequence.current
    if (event === 'SEEK' || event === 'VIDEO') seekVersion.current = number
    if (!channel) return false
    try {
      const ok = await channel.send({
        type: 'broadcast',
        event: 'playback',
        payload: { ...state, event, sender, queueItemId, controller: userId, controlEpoch, sequence: number, seekVersion: seekVersion.current, sentAt: clockNow() },
      }) === 'ok'
      if (channelRef.current === channel) delivery.current(ok, number)
      return ok
    } catch {
      if (channelRef.current === channel) delivery.current(false, number)
      return false
    }
  }, [sender, host, userId, controlEpoch])

  const reconnect = useCallback(() => resume.current(), [])

  const trackTyping = useCallback((typing: boolean) => {
    presence.current.typingUntil = typing ? Date.now() + 4_000 : 0
    void channelRef.current?.track({ peer: sender, name: profile.name, avatar: profile.avatar, ...presence.current })
      .catch(() => undefined)
  }, [profile.name, profile.avatar, sender])

  const trackVoice = useCallback((inVoice: boolean) => {
    presence.current.inVoice = inVoice
    void channelRef.current?.track({ peer: sender, name: profile.name, avatar: profile.avatar, ...presence.current })
      .catch(() => undefined)
  }, [profile.name, profile.avatar, sender])

  const answerPing = useCallback((data: Record<string, unknown>, target: string) => {
    const t1 = clockNow()
    if (!host || typeof data.id !== 'string' || typeof data.t0 !== 'number') return
    void channelRef.current?.send({
      type: 'broadcast', event: 'clock-pong', payload: { id: data.id, target, sender, t1, t2: clockNow(), controller: userId, controlEpoch },
    }).catch(() => undefined)
  }, [host, sender, userId, controlEpoch])

  const broadcastTools = useCallback(async (payload: object) => {
    if (!host || !channelRef.current) return false
    return channelRef.current.send({
      type: 'broadcast', event: 'room-tools', payload: { ...payload, sender, controller: userId, controlEpoch },
    }).then(result => result === 'ok').catch(() => false)
  }, [host, sender, userId, controlEpoch])

  return { clockOffsets, connection, showOutage, viewers, joinNotices, broadcast, reconnect, trackTyping, trackVoice, answerPing, latency, broadcastTools }
}
