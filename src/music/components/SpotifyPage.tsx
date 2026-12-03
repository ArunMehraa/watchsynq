import { ProgressiveImage } from '../../ProgressiveImage'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ExternalLink, ListMusic, Music2, Pause, Play, SkipBack, SkipForward } from 'lucide-react'
import { useVideoVolume, type VolumeController } from '../../room/useVideoVolume'
import { beginSpotifyLogin, finishSpotifyLogin, saveSpotifyClientId, spotifyApi, spotifyClientId, spotifyRedirectUri, spotifySignOut, spotifySignedIn, spotifyToken } from '../lib/spotify'

type SpotifyTrack = { id: string; uri: string; name: string; artists: { name: string }[]; album: { name: string; images: { url: string }[] }; duration_ms: number }
type SavedTrack = { track: SpotifyTrack | null }
type SpotifyPlaylist = { id: string; uri: string; name: string; images: { url: string }[]; items?: { total: number }; tracks?: { total: number } }
type Page<T> = { items: T[]; next: string | null }
type PlaybackState = { paused: boolean; position: number; duration: number; track_window: { current_track: { uri: string; name: string; artists: { name: string }[]; album: { images: { url: string }[] }; duration_ms: number } | null } }
type SpotifyPlayer = {
  connect(): Promise<boolean>; disconnect(): void; activateElement(): Promise<void>
  addListener(event: 'ready', callback: (value: { device_id: string }) => void): void
  addListener(event: 'not_ready', callback: () => void): void
  addListener(event: 'player_state_changed', callback: (state: PlaybackState | null) => void): void
  addListener(event: 'initialization_error' | 'authentication_error' | 'account_error' | 'playback_error', callback: (value: { message: string }) => void): void
  togglePlay(): Promise<void>; resume(): Promise<void>; pause(): Promise<void>; nextTrack(): Promise<void>; previousTrack(): Promise<void>; seek(position: number): Promise<void>; setVolume(value: number): Promise<void>; getCurrentState(): Promise<PlaybackState | null>
}
type SpotifyConstructor = new (options: { name: string; getOAuthToken: (callback: (token: string) => void) => void; volume: number }) => SpotifyPlayer
declare global { interface Window { Spotify?: { Player: SpotifyConstructor }; onSpotifyWebPlaybackSDKReady?: () => void } }

function loadSdk(): Promise<SpotifyConstructor> {
  if (window.Spotify) return Promise.resolve(window.Spotify.Player)
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-spotify-sdk]')
    window.onSpotifyWebPlaybackSDKReady = () => { if (window.Spotify) resolve(window.Spotify.Player) }
    if (existing) return
    const script = document.createElement('script')
    script.src = 'https://sdk.scdn.co/spotify-player.js'
    script.dataset.spotifySdk = 'true'
    script.onerror = () => reject(new Error('Spotify player could not load. Check your connection or browser settings.'))
    document.head.appendChild(script)
  })
}

function message(error: unknown): string { return error instanceof Error ? error.message : 'Spotify could not complete that action.' }

export type SpotifyPlayback = { sampledAt?: number; uri?: string; connected: boolean; ready: boolean; playing: boolean; title: string; artist: string; artwork: string; position: number; duration: number; volume: number }
export type SpotifyController = { resume(): Promise<void>; activate(): Promise<void>; toggle(): Promise<void>; pause(): Promise<void>; next(): Promise<void>; previous(): Promise<void>; seek(seconds: number): Promise<boolean>; setVolume(value: number): Promise<void>; playUri(uri: string): Promise<void> }

export function SpotifyPage({
  host = true,
  ducking = 1,
  requestTrack,
  onPlaybackStart,
  onConnectionChange,
  onPlaybackChange,
  onControllerChange,
  showDisconnect = true
}: {
  host?: boolean
  ducking?: number
  requestTrack?: (id: string) => Promise<void>
  onPlaybackStart: () => void
  onConnectionChange?: () => void
  onPlaybackChange?: (state: SpotifyPlayback) => void
  onControllerChange?: (controller: SpotifyController | null) => void
  showDisconnect?: boolean
}) {
  const [clientId, setClientId] = useState(spotifyClientId)
  const [connected, setConnected] = useState(spotifySignedIn)
  const [deviceId, setDeviceId] = useState('')
  const [saved, setSaved] = useState<SpotifyTrack[]>([])
  const [savedNext, setSavedNext] = useState<string | null>(null)
  const [playlists, setPlaylists] = useState<SpotifyPlaylist[]>([])
  const [playlistNext, setPlaylistNext] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState<PlaybackState['track_window']['current_track']>(null)
  const [{ position, sampledAt }, setSample] = useState({ position: 0, sampledAt: 0 })
  const positionRevision = useRef(0)
  const setPosition = useCallback((position: number) => {
    positionRevision.current++
    setSample({ position, sampledAt: Date.now() })
  }, [])
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(0.8)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const playerRef = useRef<SpotifyPlayer | null>(null)
  const deviceRef = useRef('')
  const volumeController = useRef<VolumeController | null>(null)
  useVideoVolume(volumeController, Boolean(deviceId), false, ducking, volume)

  useEffect(() => {
    const sync = () => {
      const signedIn = spotifySignedIn()
      setConnected(signedIn)
      if (!signedIn) { setDeviceId(''); setPlaying(false); setCurrent(null); setPosition(0); setDuration(0) }
      onConnectionChange?.()
    }
    window.addEventListener('auralis:spotify-auth', sync)
    return () => window.removeEventListener('auralis:spotify-auth', sync)
  }, [onConnectionChange])

  useEffect(() => {
    onPlaybackChange?.({ uri: current?.uri, connected, ready: !!deviceId, playing, title: current?.name || '', artist: current?.artists.map(artist => artist.name).join(', ') || '', artwork: current?.album.images[0]?.url || '', position: position / 1000, sampledAt, duration: duration / 1000, volume })
  }, [connected, deviceId, playing, current, position, sampledAt, duration, volume, onPlaybackChange])

  useEffect(() => {
    if (!playing) return
    let active = true, pending = false
    const timer = window.setInterval(async () => {
      const player = playerRef.current
      if (!player || pending) return
      pending = true
      const revision = positionRevision.current
      try {
        const state = await player.getCurrentState()
        if (active && state && revision === positionRevision.current && state.track_window.current_track?.uri === current?.uri) {
          setPlaying(!state.paused)
          setPosition(state.position)
        }
      } catch { /* The next SDK state event can restore the clock. */ }
      finally { pending = false }
    }, 1000)
    return () => { active = false; window.clearInterval(timer) }
  }, [playing, current?.uri, setPosition])

  useEffect(() => {
    const controller: SpotifyController = {
      resume: async () => { await playerRef.current?.resume() },
      activate: async () => { try { await playerRef.current?.activateElement() } catch (cause) { setError(message(cause)) } },
      toggle: async () => { if (!playerRef.current) return; try { await playerRef.current.activateElement(); await playerRef.current.togglePlay(); if (!playing) onPlaybackStart() } catch (cause) { setError(message(cause)) } },
      pause: async () => { try { await playerRef.current?.pause() } catch (cause) { setError(message(cause)) } },
      next: async () => { try { await playerRef.current?.nextTrack() } catch (cause) { setError(message(cause)) } },
      previous: async () => { try { await playerRef.current?.previousTrack() } catch (cause) { setError(message(cause)) } },
      seek: async seconds => {
        const player = playerRef.current
        if (!player) return false
        try {
          const milliseconds = Math.round(seconds * 1000)
          await player.seek(milliseconds)
          setPosition(milliseconds)
          return true
        } catch { return false }
      },
      setVolume: async value => { setVolume(value) },
      playUri: async uri => {
        const id = deviceRef.current
        if (!id || !playerRef.current) throw new Error('Spotify player is still connecting.')
        await playerRef.current.activateElement()
        await spotifyApi<void>('/me/player', 'PUT', { device_ids: [id], play: false })
        await new Promise(resolve => window.setTimeout(resolve, 400))
        await spotifyApi<void>(`/me/player/play?device_id=${encodeURIComponent(id)}`, 'PUT', { uris: [uri] })
        onPlaybackStart()
      },
    }
    onControllerChange?.(controller)
    return () => onControllerChange?.(null)
  }, [onControllerChange, onPlaybackStart, playing])

  const loadSaved = useCallback(async (next?: string) => {
    const path = next ? new URL(next).pathname.replace('/v1', '') + new URL(next).search : '/me/tracks?limit=50'
    const result = await spotifyApi<Page<SavedTrack>>(path)
    setSaved(current => next ? [...current, ...result.items.map(item => item.track).filter((track): track is SpotifyTrack => !!track)] : result.items.map(item => item.track).filter((track): track is SpotifyTrack => !!track))
    setSavedNext(result.next)
  }, [])
  const loadPlaylists = useCallback(async (next?: string) => {
    const path = next ? new URL(next).pathname.replace('/v1', '') + new URL(next).search : '/me/playlists?limit=50'
    const result = await spotifyApi<Page<SpotifyPlaylist>>(path)
    setPlaylists(current => next ? [...current, ...result.items.filter(Boolean)] : result.items.filter(Boolean))
    setPlaylistNext(result.next)
  }, [])

  useEffect(() => {
    let active = true
    void finishSpotifyLogin().then(completed => {
      if (active && completed) { setConnected(true); onConnectionChange?.() }
    }).catch(cause => { if (active) setError(message(cause)) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!connected) return
    let active = true
    let player: SpotifyPlayer | null = null
    void loadSaved().catch(cause => { if (active) setError(`Could not load liked songs: ${message(cause)}`) })
    void loadPlaylists().catch(cause => { if (active) setError(`Could not load playlists: ${message(cause)}`) })
    void loadSdk().then(async Player => {
      if (!active) return
      player = new Player({ name: 'Synq Music', getOAuthToken: callback => { void spotifyToken().then(callback).catch(cause => { if (active) setError(message(cause)) }) }, volume: 0.8 })
      playerRef.current = player
      const sdk = player
      let targetVolume = 0.8
      let writingVolume = false
      async function updateVolume() {
        if (writingVolume) return
        writingVolume = true
        try {
          let written: number
          do {
            written = targetVolume
            await sdk.setVolume(written)
          } while (active && written !== targetVolume)
        } catch { /* The SDK can reject volume changes when its device is inactive. */ }
        finally { writingVolume = false }
      }
      volumeController.current = {
        getVolume: () => targetVolume,
        setVolume: value => { targetVolume = value; void updateVolume() },
      }
      player.addListener('ready', ({ device_id }) => { if (active) { deviceRef.current = device_id; setDeviceId(device_id) } })
      player.addListener('not_ready', () => { if (active) { deviceRef.current = ''; setDeviceId('') } })
      player.addListener('player_state_changed', state => { if (active && state) { setPlaying(!state.paused); setCurrent(state.track_window.current_track); setPosition(state.position); setDuration(state.duration) } })
      for (const kind of ['initialization_error', 'authentication_error', 'account_error', 'playback_error'] as const) player.addListener(kind, ({ message: detail }) => { if (active) setError(detail) })
      if (!await player.connect() && active) setError('Spotify could not start its browser player. Try another supported browser.')
      else {
        const state = await player.getCurrentState()
        if (active && state) { setPlaying(!state.paused); setCurrent(state.track_window.current_track); setPosition(state.position); setDuration(state.duration) }
      }
    }).catch(cause => { if (active) setError(message(cause)) })
    return () => { active = false; player?.disconnect(); playerRef.current = null; deviceRef.current = '' }
  }, [connected, loadSaved, loadPlaylists])

  const connect = async () => {
    const id = clientId.trim()
    if (!/^[a-f0-9]{32}$/i.test(id)) { setError('Enter the 32-character Client ID from your Spotify developer app.'); return }
    saveSpotifyClientId(id)
    setError('')
    try { await beginSpotifyLogin(id) } catch (cause) { setError(message(cause)) }
  }
  const disconnect = () => { playerRef.current?.disconnect(); spotifySignOut(); setConnected(false); setDeviceId(''); setSaved([]); setPlaylists([]); setPlaying(false); setCurrent(null); setPosition(0); setDuration(0); onConnectionChange?.() }
  const start = async (body: object) => {
    if (!host) return
    const id = deviceRef.current
    if (!id || !playerRef.current) { setError('Spotify player is still connecting. Please wait a moment.'); return }
    setBusy(true); setError('')
    try {
      await playerRef.current.activateElement()
      await spotifyApi<void>('/me/player', 'PUT', { device_ids: [id], play: false })
      await new Promise(resolve => window.setTimeout(resolve, 400))
      await spotifyApi<void>(`/me/player/play?device_id=${encodeURIComponent(id)}`, 'PUT', body)
      onPlaybackStart()
    } catch (cause) { setError(message(cause)) } finally { setBusy(false) }
  }
  const control = async (action: 'togglePlay' | 'nextTrack' | 'previousTrack') => {
    if (!host) return
    try { await playerRef.current?.[action](); if (action === 'togglePlay' && !playing) onPlaybackStart() } catch (cause) { setError(message(cause)) }
  }

  return <div className="spotify-page">
    <div className="provider-heading"><div><h2>Spotify player</h2><p>{host ? 'Play Spotify for the room.' : 'Use Spotify Premium to follow room playback.'}</p></div>{connected && showDisconnect && <button className="button-ghost" type="button" onClick={disconnect}>Disconnect</button>}</div>
    {!connected ? <div className="spotify-connect"><Music2 size={31} /><h2>Connect Spotify Premium</h2><p>Create an app in the Spotify Developer Dashboard, copy its Client ID, and add the redirect URI below to its settings. Your sign-in uses Spotify’s authorization page.</p><label>SPOTIFY CLIENT ID<input value={clientId} onChange={event => setClientId(event.target.value)} placeholder="32-character Client ID" autoComplete="off" spellCheck={false} /></label><label>REDIRECT URI<input value={spotifyRedirectUri()} readOnly onFocus={event => event.currentTarget.select()} /></label><button type="button" className="button-primary" onClick={() => void connect()}>Connect Spotify</button><a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener noreferrer">Open Spotify Developer Dashboard <ExternalLink size={13} /></a></div> : <>
      <div className="spotify-status"><span className={deviceId ? 'status-dot' : 'idle-dot'} />{deviceId ? 'Synq Music Spotify player ready' : 'Connecting browser player…'}<span>Spotify streams play through Spotify. Import your own files to use Synq Music enhancement.</span></div>
      {current && <div className="spotify-now">
        <ProgressiveImage src={current.album.images[0]?.url} alt="Album artwork" />
        <div>
          <small>NOW PLAYING ON SPOTIFY</small>
          <strong>{current.name}</strong>
          <span>{current.artists.map(artist => artist.name).join(', ')}</span>
        </div>
        <div className="spotify-controls"><button type="button" aria-label="Previous Spotify track" onClick={() => void control('previousTrack')}><SkipBack size={18} /></button><button type="button" aria-label={playing ? 'Pause Spotify' : 'Play Spotify'} onClick={() => void control('togglePlay')}>{playing ? <Pause size={19} /> : <Play size={19} />}</button><button type="button" aria-label="Next Spotify track" onClick={() => void control('nextTrack')}><SkipForward size={18} /></button></div>
      </div>}
      <section className="spotify-section"><h2><ListMusic size={19} /> Your playlists</h2>{playlists.length ? <div className="spotify-grid">{playlists.map(list => <button type="button" key={list.id} className="spotify-playlist" disabled={busy || !deviceId || !host} onClick={() => void start({ context_uri: list.uri })}>{list.images?.[0]?.url ? <ProgressiveImage src={list.images[0].url} alt="" /> : <span className="spotify-art-fallback"><ListMusic size={26} /></span>}<strong>{list.name}</strong><small>{list.items?.total ?? list.tracks?.total ?? ''} tracks</small><Play size={16} className="spotify-card-play" /></button>)}</div> : <p>No playlists found in this account.</p>}{playlistNext && <button type="button" className="button-ghost" onClick={() => void loadPlaylists(playlistNext).catch(cause => setError(message(cause)))}>Load more playlists</button>}</section>
      <section className="spotify-section"><h2><Music2 size={19} /> Liked songs</h2>{saved.length ? <div className="spotify-tracks">{saved.map(track => <div key={track.id} className="spotify-track-item">
        <button type="button" disabled={busy || (host && !deviceId)} onClick={() => {
          if (host) void start({ uris: [track.uri] })
          else void requestTrack?.(track.id).catch(cause => setError(message(cause)))
        }}>
          {track.album.images[0]?.url ? <ProgressiveImage src={track.album.images.at(-1)?.url ?? track.album.images[0].url} alt="" /> : <span className="spotify-art-fallback"><Music2 size={19} /></span>}
          <span><strong>{track.name}</strong><small>{track.artists.map(artist => artist.name).join(', ')} · {track.album.name}</small></span>
          <Play size={16} />
        </button>
      </div>)}</div> : <p>No liked songs found in this account.</p>}{savedNext && <button type="button" className="button-ghost" onClick={() => void loadSaved(savedNext).catch(cause => setError(message(cause)))}>Load more songs</button>}</section>
    </>}
    {error && <div className="spotify-error" role="alert">{error}</div>}
  </div>
}
