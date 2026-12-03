import { useCallback, useEffect, useRef, useState } from 'react'
import { isRoomId, supabase, type ChatRecord, type QueueItem, type RoomControls } from '../lib/supabase'

import { notifyMusicStart } from '../music/lib/musicReadyCheck'
import { playbackRecovery } from './playbackContinuity'

const day = 86_400_000
const indiaOffset = 19_800_000
const chatDayStart = () => Math.floor((Date.now() + indiaOffset) / day) * day - indiaOffset

export function useRoomSocial(roomId: string, peer: string, onAccessLost: () => void) {
  const [messages, setMessages] = useState<ChatRecord[]>([])
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [status, setStatus] = useState<'connecting' | 'connected' | 'offline'>('connecting')
  const [chatLoadError, setChatLoadError] = useState(false)
  const [queueLoadError, setQueueLoadError] = useState(false)
  const [queueRefresh, setQueueRefresh] = useState(0)
  const [controls, setControls] = useState<RoomControls | null>(null)
  const [watchPartyRevision, setWatchPartyRevision] = useState(0)
  const [pictureRevision, setPictureRevision] = useState(0)
  const [controlRefresh, setControlRefresh] = useState(0)
  const [deviceLeftRevision, setDeviceLeftRevision] = useState(0)
  const [chatKeyRevision, setChatKeyRevision] = useState(0)
  const chatCutoff = useRef(chatDayStart())
  const chatRead = useRef(0)
  const refreshChat = useRef<() => void>(() => undefined)
  const liveReactions = useRef(new Map<string, number>())
  const accessLost = useRef(onAccessLost)
  useEffect(() => { accessLost.current = onAccessLost }, [onAccessLost])

  const reloadChat = useCallback(() => refreshChat.current(), [])
  const reloadQueue = useCallback(() => setQueueRefresh(value => value + 1), [])
  const reload = useCallback(() => { reloadChat(); reloadQueue() }, [reloadChat, reloadQueue])
  const reloadControls = useCallback(() => setControlRefresh(value => value + 1), [])

  const resetChat = useCallback((cutoff: number) => {
    if (!Number.isFinite(cutoff) || cutoff < chatCutoff.current) return
    chatCutoff.current = cutoff
    chatRead.current += 1
    setMessages(current => current.filter(message => Date.parse(message.created_at) >= cutoff))
    reloadChat()
  }, [reloadChat])

  useEffect(() => {
    const client = supabase
    if (!client) return
    let active = true
    let channel: ReturnType<typeof client.channel> | undefined

    const recovery = playbackRecovery(window.setTimeout.bind(window), window.clearTimeout.bind(window), () => undefined, () => {
      if (navigator.onLine) void subscribe()
      else recovery.failed()
    })
    const reconnect = () => { if (!document.hidden && navigator.onLine) recovery.resume() }
    window.addEventListener('online', reconnect)

    async function subscribe() {
      if (!client || !active) return
      const previous = channel
      channel = undefined
      if (previous) await client.removeChannel(previous).catch(() => undefined)
      try {
        await client.realtime.setAuth()
        if (!active) return
        const current = client.channel(`synq:social:${roomId}`, { config: { private: true } })
          .on('broadcast', { event: 'chat-changed' }, ({ payload }) => {
            if (!active) return
            const id = payload?.reaction_id
            if (typeof id === 'string' && isRoomId(id)) {
              for (const [previous, at] of liveReactions.current) {
                if (performance.now() - at >= 4000) liveReactions.current.delete(previous)
              }
              liveReactions.current.set(id, performance.now())
            }
            reloadChat()
          })
          .on('broadcast', { event: 'room-chat-key' }, ({ payload }) => {
            if (active && channel === current && payload?.peer === peer) setChatKeyRevision(value => value + 1)
          })
          .on('broadcast', { event: 'room-device-enrolled' }, ({ payload }) => {
            if (active && channel === current && payload?.peer !== peer) setChatKeyRevision(value => value + 1)
          })
          .on('broadcast', { event: 'start_playback' }, ({ payload }) => {
            if (active && channel === current && typeof payload?.start_id === 'string' && isRoomId(payload.start_id)) notifyMusicStart(payload.start_id)
          })
          .on('broadcast', { event: 'chat-reset' }, ({ payload }) => {
            if (active && typeof payload?.cutoff === 'string') resetChat(Date.parse(payload.cutoff))
          })
          .on('broadcast', { event: 'watch-party' }, () => { if (active) setWatchPartyRevision(value => value + 1) })
          .on('broadcast', { event: 'room-picture' }, () => { if (active) setPictureRevision(value => value + 1) })
          .on('broadcast', { event: 'room-control' }, () => { if (active) reloadControls() })
          .on('broadcast', { event: 'room-device-left' }, () => { if (active) setDeviceLeftRevision(value => value + 1) })
          .on('broadcast', { event: 'queue' }, () => { if (active) reloadQueue() })
        channel = current
        current.subscribe(state => {
          if (!active || channel !== current) return
          if (state === 'SUBSCRIBED') {
            recovery.healthy()
            setStatus('connected')
            setChatKeyRevision(value => value + 1)
            reload()
            reloadControls()
            setPictureRevision(value => value + 1)
            setWatchPartyRevision(value => value + 1)
          } else {
            setStatus('offline')
            recovery.failed()
          }
        })
      } catch {
        if (active) { setStatus('offline'); recovery.failed() }
      }
    }
    void subscribe()

    return () => {
      active = false
      recovery.healthy()
      window.removeEventListener('online', reconnect)
      if (channel) void client.removeChannel(channel)
    }
  }, [roomId, peer, reload, reloadChat, reloadQueue, resetChat, reloadControls])

  useEffect(() => {
    const catchUp = () => { if (!document.hidden && navigator.onLine) reload() }
    const timer = status === 'connected' ? undefined : window.setInterval(catchUp, 8000)
    window.addEventListener('online', catchUp)
    window.addEventListener('pageshow', catchUp)
    document.addEventListener('visibilitychange', catchUp)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online', catchUp)
      window.removeEventListener('pageshow', catchUp)
      document.removeEventListener('visibilitychange', catchUp)
    }
  }, [status, reload])

  useEffect(() => {
    const refreshAccess = () => { if (!document.hidden) reloadControls() }
    const timer = window.setInterval(refreshAccess, 20_000)
    document.addEventListener('visibilitychange', refreshAccess)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refreshAccess)
    }
  }, [reloadControls])

  useEffect(() => {
    const client = supabase
    if (!client) return
    const controller = new AbortController()
    void Promise.resolve(client.rpc('read_room_controls', { room: roomId }).abortSignal(controller.signal).maybeSingle()).then(({ data, error }) => {
      if (controller.signal.aborted) return
      if (error?.code === '42501') accessLost.current()
      else if (!error && data) setControls(data)
    }).catch(() => undefined)
    return () => controller.abort()
  }, [roomId, controlRefresh])

  useEffect(() => {
    let timer: number
    const schedule = () => {
      const start = chatDayStart()
      if (start > chatCutoff.current) resetChat(start)
      timer = window.setTimeout(schedule, Math.max(250, start + day - Date.now() + 100))
    }
    schedule()
    const visible = () => {
      if (document.hidden) return
      window.clearTimeout(timer)
      schedule()
    }
    document.addEventListener('visibilitychange', visible)
    return () => { window.clearTimeout(timer); document.removeEventListener('visibilitychange', visible) }
  }, [resetChat])

  useEffect(() => {
    const client = supabase
    if (!client) return
    let active = true
    let followUp = false
    let pending: AbortController | null = null

    async function readChat() {
      if (!client || !active) return
      if (pending) { followUp = true; return }
      do {
        followUp = false
        const request = new AbortController()
        pending = request
        const reading = chatRead.current
        const timeout = window.setTimeout(() => request.abort(), 12_000)
        try {
          const { data, error } = await client.rpc('read_room_private_chat', { room: roomId }).abortSignal(request.signal)
          if (!active || request.signal.aborted || reading !== chatRead.current) continue
          setChatLoadError(navigator.onLine && Boolean(error?.code))
          if (!data) continue
          const rows = data.filter(message => Date.parse(message.created_at) >= chatCutoff.current).reverse()
          setMessages(current => {
            const previous = new Map(current.map(row => [row.id, row]))
            const merged = rows.map(row => {
              const saved = previous.get(row.id)
              return saved && (saved.delivered_at || saved.delivered_at === row.delivered_at) ? saved : row
            })
            return merged.length === current.length && merged.every((row, i) => row === current[i]) ? current : merged
          })
        } catch { /* A later refresh will retry. */ }
        finally { window.clearTimeout(timeout); pending = null }
      } while (active && followUp)
    }

    refreshChat.current = () => { void readChat() }
    refreshChat.current()
    return () => {
      active = false
      pending?.abort()
      refreshChat.current = () => undefined
    }
  }, [roomId])

  useEffect(() => {
    const client = supabase
    if (!client) return
    const controller = new AbortController()
    void Promise.resolve(client.rpc('read_media_queue', { room: roomId }).abortSignal(controller.signal)).then(({ data, error }) => {
      if (controller.signal.aborted) return
      setQueueLoadError(navigator.onLine && Boolean(error?.code))
      if (data) setQueue(data)
    }).catch(() => undefined)
    return () => controller.abort()
  }, [roomId, queueRefresh])

  return { deviceLeftRevision, chatKeyRevision, messages, queue, status, pictureRevision, watchPartyRevision, loadError: chatLoadError || queueLoadError,
    controls, liveReactions, reload, reloadChat, resetChat, reloadControls }
}
