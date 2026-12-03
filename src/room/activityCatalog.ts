export const portals = [
  { id: 'video', short: 'Watch', label: 'Watch a video', title: 'Watch', italic: 'a video', eyebrow: "Tonight’s feature", detail: 'YouTube, links, streaming parties, or uploads in frame-accurate sync.', cta: 'Start watching', art: '/transform/watch-master.png' },
  { id: 'music', short: 'Listen', label: 'Listen together', title: 'Listen', italic: 'together', eyebrow: 'Shared sound', detail: 'Shared library, Spotify, or YouTube with Pass the Aux, spatial EQ, and timed lyrics.', cta: 'Start listening', art: '/transform/listen-master.png' },
  { id: 'karaoke', short: 'Karaoke', label: 'Karaoke', title: 'Sing', italic: 'karaoke', eyebrow: 'Open stage', detail: 'Queue backing tracks, follow synced lyrics, and take the stage solo or as a duet.', cta: 'Take the stage', art: '/transform/karaoke-master.png' },
  { id: 'gallery', short: 'Gallery', label: 'Photo gallery', title: 'Photo', italic: 'gallery', eyebrow: 'Shared memories', detail: 'Take turns sharing and flipping through photos together in one quiet view.', cta: 'Open gallery', art: '/transform/gallery-master.png' },
  { id: 'screen', short: 'Screen', label: 'Share screen', title: 'Share', italic: 'screen', eyebrow: 'Live display', detail: 'Stream a tab, window, or full display tuned for crisp text or smooth motion.', cta: 'Share screen', art: '/transform/share-screen.webp' },
  { id: 'offline', short: 'Offline', label: 'Sync offline video', title: 'Sync', italic: 'offline video', eyebrow: 'Local playback', detail: 'Play matching local movie files on every device in frame-accurate sync.', cta: 'Sync a file', art: '/transform/sync-offline.webp' },
] as const

export function activityLaunchStatus(id: typeof portals[number]['id'], canLaunch: boolean, ready: boolean, screenUnavailable: string) {
  if (!canLaunch) return 'Waiting for the room controller'
  if (id === 'screen' && screenUnavailable) return screenUnavailable
  return !ready && id !== 'music' ? 'Waiting for the room connection…' : ''
}
