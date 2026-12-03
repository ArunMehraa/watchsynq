import { readMedia, type MediaSource } from './mediaSource'

export const HEARTBEAT_MS = 4_000
export type Playback = {
  source: MediaSource | null
  playing: boolean
  time: number
  rate: number
  waitingFor?: string
}

export type PlaybackCommand = 'play' | 'pause' | 'seek' | 'rate' | 'queue'

export type PlaybackEvent = 'VIDEO' | 'PLAY' | 'PAUSE' | 'SEEK' | 'PLAYBACK_RATE' | 'HEARTBEAT' | 'BUFFER_WAIT'
export type Snapshot = Playback & {
  event: PlaybackEvent
  sender: string
  sequence: number
  seekVersion?: number
  effectiveAt: number
  queueItemId?: string | null
}

const events = new Set<PlaybackEvent>(['VIDEO', 'PLAY', 'PAUSE', 'SEEK', 'PLAYBACK_RATE', 'HEARTBEAT', 'BUFFER_WAIT'])
export const initialPlayback = (source: MediaSource | null): Playback => ({ source, playing: false, time: 0, rate: 1 })
export const clockNow = () => performance.timeOrigin + performance.now()

export function readSnapshot(payload: unknown, offset?: number): Snapshot | null {
  if (!payload || typeof payload !== 'object') return null
  const data = payload as Record<string, unknown>
  const { playing, time, rate, event, sender, sequence, sentAt, waitingFor } = data
  const source = readMedia(data.source)
  if (
    (data.source !== null && !source) || typeof playing !== 'boolean' ||
    typeof time !== 'number' || !Number.isFinite(time) || time < 0 ||
    typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0.25 || rate > 4 ||
    typeof sender !== 'string' || sender.length > 64 || typeof sequence !== 'number' ||
    !Number.isSafeInteger(sequence) || sequence < 1 || typeof sentAt !== 'number' || !Number.isFinite(sentAt) ||
    typeof event !== 'string' || !events.has(event as PlaybackEvent)
  ) return null
  const now = clockNow()
  return {
    source, playing, time, rate, event: event as PlaybackEvent, sender, sequence,
    seekVersion: typeof data.seekVersion === 'number' && Number.isSafeInteger(data.seekVersion) && data.seekVersion >= 0 && data.seekVersion <= sequence ? data.seekVersion : undefined,
    effectiveAt: offset !== undefined ? Math.min(now, Math.max(now - 5000, sentAt - offset)) : now,
    waitingFor: typeof waitingFor === 'string' ? waitingFor.slice(0, 100) : undefined,
    queueItemId: data.queueItemId === null || (typeof data.queueItemId === 'string' && /^[\da-f-]{36}$/i.test(data.queueItemId))
      ? data.queueItemId : undefined,
  }
}

export function projectedTime(snapshot: Snapshot, now: number, duration: number) {
  const elapsed = snapshot.playing ? Math.max(0, now - snapshot.effectiveAt) * snapshot.rate / 1000 : 0
  return Math.min(snapshot.time + elapsed, duration > 0 ? duration : Infinity)
}

export function clockSample(t0: number, t1: number, t2: number, t3: number) {
  const rtt = t3 - t0 - (t2 - t1)
  if (![t0, t1, t2, t3].every(Number.isFinite) || t2 < t1 || rtt < 0 || rtt > 5000) return null
  return { offset: ((t1 - t0) + (t2 - t3)) / 2, rtt }
}
