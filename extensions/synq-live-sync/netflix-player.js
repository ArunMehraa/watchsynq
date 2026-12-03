// This script runs in Netflix's page world to reach its player controller.
document.addEventListener('synq:netflix-seek', async event => {
  const { id, seconds } = event.detail ?? {}
  if (typeof id !== 'string' || !Number.isFinite(seconds) || seconds < 0 ||
    !location.pathname.startsWith('/watch/')) return

  let ok = false
  try {
    const manager = window.netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer
    const sessions = manager?.getAllPlayerSessionIds?.() ?? []
    const session = sessions.find(value => typeof value === 'string' && value.includes('watch')) ??
      (sessions.length === 1 ? sessions[0] : undefined)
    const player = session === undefined ? null : manager.getVideoPlayerBySessionId?.(session)
    if (typeof player?.seek === 'function') {
      await player.seek(Math.round(seconds * 1000))
      ok = true
    }
  } catch {
    // Netflix can change or remove its internal controller.
  }
  document.dispatchEvent(new CustomEvent('synq:netflix-seek-result', { detail: { id, ok } }))
})
