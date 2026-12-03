import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { readMedia, type MediaSource } from './mediaSource'
import { clockNow, type Snapshot } from './playback'

export type LiveRoomState = {
  mode: string; mediaUrl: string | null; isPlaying: boolean; lastAnchorTime: number; lastUpdatedAtServerClock: string
  serverNow: string; rate: number; duration: number | null; source: MediaSource | null; playbackId: string; hasAnchor: boolean
  queueItemId: string | null; controlEpoch: number; hostId: string; handoverAt: string | null; handoverUser: string | null; handoverName: string | null
}

type LiveUpdate = { mode: string; url: string | null; playing: boolean; time: number; rate: number; duration?: number; force?: boolean;
  videoKey?: string; queueItemId?: string | null }

export function liveVideoSnapshot(state: LiveRoomState, at: number): Snapshot {
  const elapsed = state.isPlaying ? Math.max(0, Date.parse(state.serverNow) - Date.parse(state.lastUpdatedAtServerClock)) * state.rate / 1000 : 0
  return { event: 'VIDEO', sender: `server:${state.controlEpoch}`, sequence: 1, seekVersion: 0,
    source: state.source, playing: state.isPlaying, time: state.lastAnchorTime + elapsed, rate: state.rate,
    effectiveAt: at, queueItemId: state.queueItemId }
}

export function useLiveRoom(room: string, receive: (state: LiveRoomState, at: number) => void) {
  const [ready, setReady] = useState(false)
  const writes = useRef<{ pending?: { data: LiveUpdate; epoch: number }; running: boolean; disabled: boolean }>({ running: false, disabled: false })
  const lastPublished = useRef<{ data: LiveUpdate; epoch: number; at: number } | undefined>(undefined)
  const dispatch = useEffectEvent(receive)

  useEffect(() => {
    const client = supabase
    if (!client) { setReady(true); return }
    let active = true
    let request: AbortController | undefined
    let running = false
    let unavailable = false
    const sync = async () => {
      if (running || unavailable || !navigator.onLine) return
      running = true
      request = new AbortController()
      const timeout = window.setTimeout(() => request?.abort(), 5000)
      const startedAt = clockNow()
      try {
        const result = await client.rpc('sync_live_room', { room }).abortSignal(request.signal)
        if (!active) return
        if (result.error?.code === 'PGRST202') unavailable = true
        const value = result.data as LiveRoomState | null
        if (value && typeof value.hostId === 'string' && Number.isFinite(Date.parse(value.serverNow)) &&
          Number.isFinite(Date.parse(value.lastUpdatedAtServerClock))) {
          dispatch({ ...value, source: readMedia(value.source) }, (startedAt + clockNow()) / 2)
        }
      } catch { /* The next heartbeat retries without interrupting the player. */ }
      finally {
        window.clearTimeout(timeout)
        request = undefined
        running = false
        if (active) setReady(true)
      }
    }
    void sync()
    const fallback = window.setTimeout(() => setReady(true), 5000)
    const heartbeat = window.setInterval(sync, 4000)
    window.addEventListener('online', sync)
    window.addEventListener('pageshow', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      active = false
      request?.abort()
      window.clearTimeout(fallback)
      window.clearInterval(heartbeat)
      window.removeEventListener('online', sync)
      window.removeEventListener('pageshow', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [room])

  const publish = useCallback(async (epoch: number, data: LiveUpdate) => {
    const client = supabase
    const state = writes.current
    if (!client || state.disabled) return
    state.pending = { epoch, data }
    if (state.running) return
    state.running = true
    try {
      while (state.pending) {
        const next = state.pending
        state.pending = undefined
        const { mode, url, playing, time, rate, duration, videoKey, queueItemId } = next.data
        const last = lastPublished.current
        if (!next.data.force && last?.epoch === next.epoch && last.data.mode === mode && last.data.url === url &&
          last.data.playing === playing && last.data.rate === rate && last.data.duration === duration &&
          last.data.videoKey === videoKey && last.data.queueItemId === queueItemId &&
          Math.abs(last.data.time + (playing ? (clockNow() - last.at) * rate / 1000 : 0) - time) < (playing ? 1.5 : .05)) continue
        const at = clockNow()
        const request = new AbortController()
        const timeout = window.setTimeout(() => request.abort(), 5000)
        try {
          const result = await client.rpc('publish_live_room', { room, expected_epoch: next.epoch, stage_mode: mode,
            media_url: url, video_key: videoKey || null, expected_item: queueItemId ?? null, is_playing: playing,
            anchor_seconds: time, playback_rate: rate, duration_seconds: duration ?? null }).abortSignal(request.signal)
          if (result.error?.code === 'PGRST202') { state.disabled = true; state.pending = undefined }
          if (!result.error && result.data === true) lastPublished.current = { ...next, at }
        } finally { window.clearTimeout(timeout) }
      }
    } catch { /* Playback samples are refreshed on the next heartbeat. */ }
    finally { state.running = false }
  }, [room])

  return { ready, publish }
}
