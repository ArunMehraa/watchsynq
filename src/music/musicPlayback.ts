import type { PlaybackAnchor } from '../room/playbackContinuity'

export type MusicStart =
  | { kind: 'library' | 'spotify'; id: string }
  | { kind: 'youtube'; video: string }
  | { kind: 'youtube'; playlist: string }

export function readMusicStart(value: unknown): MusicStart | null {
  if (!value || typeof value !== 'object' || !('kind' in value)) return null
  if (value.kind === 'library' && 'id' in value && typeof value.id === 'string' &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value.id)) {
    return { kind: 'library', id: value.id }
  }
  if (value.kind === 'spotify' && 'id' in value && typeof value.id === 'string' && /^[a-zA-Z0-9]+$/.test(value.id) && value.id.length === 22) {
    return { kind: 'spotify', id: value.id }
  }
  if (value.kind === 'youtube') {
    if ('video' in value && typeof value.video === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(value.video)) return { kind: 'youtube', video: value.video }
    if ('playlist' in value && typeof value.playlist === 'string' && /^[a-zA-Z0-9_-]{2,90}$/.test(value.playlist)) return { kind: 'youtube', playlist: value.playlist }
  }
  return null
}

export function musicPosition(cue: { playing: boolean; position: number; at: number }, now: number) {
  return cue.position + (cue.playing ? Math.max(0, now - cue.at) / 1000 : 0)
}

export function musicTransitSeconds(sentAt: unknown, receivedAt: number, clock?: { offset: number; rtt: number }) {
  if (!clock) return 0
  // Older hosts provide no clock sample on the message. Use half the measured round trip.
  const elapsed = typeof sentAt === 'number' && Number.isFinite(sentAt)
    ? receivedAt - (sentAt - clock.offset)
    : clock.rtt / 2
  return Math.min(5000, Math.max(0, elapsed)) / 1000
}

export function canCatchUpMusicStart(position: number, target: number, buffered: TimeRanges) {
  if (target - position < .35) return false
  for (let i = 0; i < buffered.length; i++) {
    if (buffered.start(i) <= target && target + .25 <= buffered.end(i)) return true
  }
  return false
}

export async function followMusicPosition(
  anchor: PlaybackAnchor, source: string, version: number | undefined, position: number, target: number,
  seek: (position: number) => void | boolean | Promise<void | boolean>,
) {
  if (!anchor.pending(source, version)) return true
  if (Math.abs(position - target) > 0.1 && await seek(target) === false) return false
  anchor.applied(source, version)
  return true
}
