type AudioSession = { type: 'auto' | 'playback' | 'transient' | 'transient-solo' | 'ambient' | 'play-and-record' }

export function beginKaraokeRecording() {
  const session = (navigator as Navigator & { audioSession?: AudioSession }).audioSession
  if (!session) return
  const previous = session.type
  try { session.type = 'play-and-record' } catch { return }
  return () => {
    if (session.type === 'play-and-record') {
      try { session.type = previous } catch { /* The browser controls the hardware route. */ }
    }
  }
}
