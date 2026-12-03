import { useEffect, useRef } from 'react'
import { SpotifyPage, type SpotifyController, type SpotifyPlayback } from './SpotifyPage'

export function ConnectedMusicPage({
  host,
  requestSpotifyTrack,
  active,
  requestedProvider,
  ducking,
  onSpotifyStart,
  onSpotifyPlayback,
  onSpotifyController,
}: {
  host: boolean
  requestSpotifyTrack: (id: string) => Promise<void>
  active: boolean
  requestedProvider?: 'spotify'
  ducking: number
  onSpotifyStart: () => void
  onSpotifyPlayback: (state: SpotifyPlayback) => void
  onSpotifyController: (controller: SpotifyController | null) => void
}) {
  const panel = useRef<HTMLElement>(null)
  useEffect(() => {
    if (active && requestedProvider) panel.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }, [active, requestedProvider])

  return <section ref={panel} id="provider-account-panel" className="connected-page hub-account-panel" style={{ display: active && requestedProvider ? undefined : 'none' }}>
    <div style={{ display: requestedProvider === 'spotify' ? undefined : 'none' }}>
      <SpotifyPage host={host} ducking={ducking} requestTrack={requestSpotifyTrack} onPlaybackStart={onSpotifyStart} onPlaybackChange={onSpotifyPlayback} onControllerChange={onSpotifyController} showDisconnect={false} />
    </div>
  </section>
}
