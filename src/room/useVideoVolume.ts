import { useEffect, useRef, useSyncExternalStore, type RefObject } from 'react'
import { duckDuration } from './mediaDucking'

export const defaultYouTubeVolume = 0.8
const youtubeVolumeKey = 'synq.youtube.volume'
const volumeListeners = new Set<() => void>()
let youtubeVolume: number | undefined

function readYouTubeVolume() {
  if (youtubeVolume !== undefined) return youtubeVolume
  try {
    const saved = window.localStorage.getItem(youtubeVolumeKey)
    const value = saved === null ? NaN : Number(saved)
    if (Number.isFinite(value) && value >= 0 && value <= 1) {
      youtubeVolume = value
      return value
    }
  } catch { /* Playback can still use the default. */ }
  youtubeVolume = defaultYouTubeVolume
  return youtubeVolume
}

function setYouTubeVolume(value: number) {
  if (!Number.isFinite(value)) return
  youtubeVolume = Math.min(1, Math.max(0, value))
  try { window.localStorage.setItem(youtubeVolumeKey, String(youtubeVolume)) } catch { /* Keep the value for this tab. */ }
  for (const listener of volumeListeners) listener()
}

function subscribeVolume(listener: () => void) {
  volumeListeners.add(listener)
  return () => { volumeListeners.delete(listener) }
}

export function useYouTubeVolume() {
  return [useSyncExternalStore(subscribeVolume, readYouTubeVolume), setYouTubeVolume] as const
}

export type VolumeController = {
  getVolume(): number
  setVolume(volume: number): void
  setDucking?(ratio: number, duration: number, silent: boolean): boolean
}

export function useVideoVolume(
  player: RefObject<VolumeController | null>,
  ready: boolean,
  silent: boolean,
  ducking: number,
  userVolume?: number,
) {
  const baseline = useRef({ player: null as VolumeController | null, volume: 1, written: null as number | null, ratio: 1 })

  useEffect(() => {
    const controller = player.current
    const volume = baseline.current
    if (!ready || !controller) return
    const reported = controller.getVolume()
    const actual = Number.isFinite(reported) ? reported : 1
    const freshPlayer = volume.player !== controller
    if (freshPlayer) {
      volume.player = controller
      volume.written = null
      volume.ratio = 1
    }
    const duration = silent || (freshPlayer && userVolume !== undefined) ? 0
      : ducking === volume.ratio && userVolume !== undefined && userVolume !== volume.volume ? 30
      : duckDuration(volume.ratio, ducking)
    if (controller.setDucking?.(ducking, duration, silent)) {
      if (userVolume !== undefined && actual !== userVolume) controller.setVolume(userVolume)
      volume.ratio = ducking
      return
    }

    if (userVolume !== undefined) volume.volume = userVolume
    else if (volume.written === null || Math.abs(actual - volume.written) > 0.02) volume.volume = actual
    volume.ratio = ducking
    const target = silent ? 0 : volume.volume * ducking
    if (!duration || Math.abs(target - actual) < 0.002) {
      if (target !== actual || (freshPlayer && userVolume !== undefined)) controller.setVolume(target)
      volume.written = target
      return
    }

    const started = performance.now()
    let frame = 0
    let previousTime = started
    const step = (now: number) => {
      const progress = Math.min(1, (now - started) / duration)
      if (progress === 1 || now - previousTime >= 16) {
        const eased = progress * progress * (3 - 2 * progress)
        const value = actual + (target - actual) * eased
        volume.written = value
        controller.setVolume(value)
        previousTime = now
      }
      if (progress < 1) frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [player, ready, silent, ducking, userVolume])
}
