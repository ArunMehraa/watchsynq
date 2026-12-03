export const duckAttackMs = 200
export const duckHoldMs = 750
export const duckReleaseMs = 600
export const defaultDuckLevel = 0.25

export function duckDuration(previous: number, next: number) {
  return next < previous ? duckAttackMs : duckReleaseMs
}

export function automateDuck(gain: GainNode, ratio: number, duration: number) {
  const now = gain.context.currentTime
  const level = gain.gain
  if (typeof level.cancelAndHoldAtTime === 'function') level.cancelAndHoldAtTime(now)
  else {
    const current = level.value
    level.cancelScheduledValues(now)
    level.setValueAtTime(current, now)
  }
  if (duration > 0) level.linearRampToValueAtTime(ratio, now + duration / 1000)
  else level.setValueAtTime(ratio, now)
}
