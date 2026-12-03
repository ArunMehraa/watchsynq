function latencySeconds(value: number | undefined) {
  return value !== undefined && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
}

export function outputLatency(context?: AudioContext | null) {
  return latencySeconds(context?.baseLatency) + latencySeconds(context?.outputLatency)
}

export function captureLatency(track?: MediaStreamTrack | null) {
  const settings = track?.getSettings() as (MediaTrackSettings & { latency?: number }) | undefined
  return latencySeconds(settings?.latency)
}

// Move between two fixed taps so a timing correction doesn't bend the music's pitch.
export function connectPlayoutDelay(context: AudioContext, source: AudioNode, output: AudioNode, max: number, initial: number) {
  const taps = [0, 1].map(index => {
    const delay = context.createDelay(max)
    const gain = context.createGain()
    delay.delayTime.value = initial
    gain.gain.value = index === 0 ? 1 : 0
    source.connect(delay).connect(gain).connect(output)
    return { delay, gain }
  })
  let active = 0, seconds = initial, fadeEnd = 0
  return {
    get seconds() { return seconds },
    set(value: number) {
      const next = Math.min(max, Math.max(0, value))
      if (Math.abs(next - seconds) < 0.005 && !(next === 0 && seconds !== 0)) return
      const now = context.currentTime
      // A fast slider drag can arrive before the last crossfade completes.
      const start = Math.max(now, fadeEnd)
      const old = taps[active]!
      const fresh = taps[1 - active]!
      fresh.delay.delayTime.setValueAtTime(next, start)
      for (const [param, from, to] of [[old.gain.gain, 1, 0], [fresh.gain.gain, 0, 1]] as const) {
        param.setValueAtTime(from, start)
        param.linearRampToValueAtTime(to, start + 0.018)
      }
      fadeEnd = start + 0.018
      seconds = next
      active = 1 - active
    },
    disconnect() {
      for (const { delay, gain } of taps) {
        delay.disconnect()
        gain.disconnect()
      }
    },
  }
}
