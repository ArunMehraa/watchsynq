export type PlaybackPosition = { time: number; playing: boolean; rate: number }

export function readPlaybackPosition(key: string, playbackId: string): PlaybackPosition | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null') as (PlaybackPosition & { playbackId: string }) | null
    return value?.playbackId === playbackId && Number.isFinite(value.time) && value.time >= 0 &&
      typeof value.playing === 'boolean' && Number.isFinite(value.rate) && value.rate >= 0.25 && value.rate <= 4
      ? value : null
  } catch {
    return null
  }
}

export function savePlaybackPosition(key: string, playbackId: string, { time, playing, rate }: PlaybackPosition) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ playbackId, time, playing, rate }))
  } catch {
    // Playback continues when browser storage is unavailable.
  }
}
