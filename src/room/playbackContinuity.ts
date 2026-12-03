import type { UniversalPlayerController } from './playerController'
import type { Snapshot } from './playback'

// A player aligns on entry and once per controller seek. Ordinary samples only
// describe transport state, even if the local media clock is far behind.
export class PlaybackAnchor {
  private source?: string
  private version = 0

  pending(source: string, version = 0) {
    return source !== this.source || version > this.version
  }

  applied(source: string, version = 0) {
    this.source = source
    this.version = version
  }
}

export function followVideo(
  player: UniversalPlayerController, anchor: PlaybackAnchor, snapshot: Snapshot, target: number, canStart: boolean,
) {
  const state = player.getState()
  const duration = player.getDuration()
  const align = anchor.pending(snapshot.sender, snapshot.seekVersion)
  if (align && (player.live || (Number.isFinite(duration) && duration > 0))) {
    anchor.applied(snapshot.sender, snapshot.seekVersion)
    if (!player.live && Math.abs(target - player.getCurrentTime()) > 0.1) player.seekTo(target)
  }
  if (!snapshot.playing && (state === 'playing' || state === 'buffering')) player.pause()
  const rate = player.continuousRate || player.getPlaybackRates().includes(snapshot.rate) ? snapshot.rate : 1
  if (player.getPlaybackRate() !== rate) player.setPlaybackRate(rate)
  if (canStart && snapshot.playing && state !== 'playing' && state !== 'buffering' &&
    (state !== 'ended' || (align && target < duration))) {
    player.play()
    return true
  }
  return false
}

// Give Realtime a chance to rejoin its socket before replacing the channel.
// The warning measures the whole outage, including time spent retrying.
export function playbackRecovery(
  schedule: (run: () => void, delay: number) => number,
  cancel: (timer: number) => void,
  warn: () => void,
  retry: () => void,
  jitter = Math.random,
) {
  let warning: number | undefined
  let recovery: number | undefined
  let attempts = 0

  function retryNow() {
    if (recovery !== undefined) cancel(recovery)
    recovery = undefined
    retry()
  }

  function healthy() {
    if (warning !== undefined) cancel(warning)
    if (recovery !== undefined) cancel(recovery)
    warning = recovery = undefined
    attempts = 0
  }

  return {
    failed() {
      warning ??= schedule(warn, 15_000)
      if (recovery === undefined) {
        const delay = Math.min(30_000, 5_000 * 2 ** Math.min(attempts++, 3))
        recovery = schedule(retryNow, delay * (1 + jitter() * 0.2))
      }
    },
    resume() { if (recovery !== undefined) retryNow() },
    healthy,
  }
}

// The iframe clock can freeze while buffering or while its tab is asleep.
// Measure from the last actual movement, allowing all elapsed playback time.
export function iframeClockJump(last: { time: number; at: number }, position: number, now: number, rate: number) {
  const travel = position - last.time
  return travel < -1 || travel > (now - last.at) / 1000 * rate + 1.5
}
