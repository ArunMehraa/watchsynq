import { recordYouTubeEmbedError } from '../../room/youtubeEmbedding'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useVideoVolume, type VolumeController } from '../../room/useVideoVolume'

type VideoData = { video_id: string; title: string; author: string }
import { registerVideo, roomVideo, type MusicVideoPlayer } from '../sync'

type Player = MusicVideoPlayer & { loadVideoById(id: string): void; cueVideoById(id: string): void; loadPlaylist(options: { list: string }): void; cuePlaylist(options: { list: string }): void; getVideoData(): VideoData; getVolume(): number; setVolume(volume: number): void; mute(): void; unMute(): void; isMuted(): boolean; destroy(): void }
type PlayerConstructor = new (element: HTMLElement, options: { width: string; height: string; playerVars: { origin: string; playsinline: number; controls?: number; disablekb?: number }; events: { onReady: (event: { target: Player }) => void; onStateChange: (event: { data: number; target: Player }) => void; onAutoplayBlocked: () => void; onError: (event: { data: number; target: Player }) => void } }) => Player
declare global { interface Window { YT?: { Player: PlayerConstructor }; onYouTubeIframeAPIReady?: () => void } }

let apiPromise: Promise<PlayerConstructor> | null = null
function loadPlayerApi(): Promise<PlayerConstructor> {
  if (window.YT?.Player) return Promise.resolve(window.YT.Player)
  if (!apiPromise) apiPromise = new Promise((resolve, reject) => {
    const previous = window.onYouTubeIframeAPIReady
    window.onYouTubeIframeAPIReady = () => {
      previous?.()
      if (window.YT?.Player) resolve(window.YT.Player)
      else reject(new Error('YouTube player could not load.'))
    }
    const script = document.createElement('script')
    script.src = 'https://www.youtube.com/iframe_api'
    script.onerror = () => { apiPromise = null; reject(new Error('YouTube player could not load.')) }
    document.head.appendChild(script)
  })
  return apiPromise
}

export function YouTubeEmbed({ video, playlist, autoPlay = true, ducking = 1, userVolume, stage = false, onBlocked, onPlaying, onLoadingChange }: { video?: string; playlist?: string; autoPlay?: boolean; ducking?: number; userVolume?: number; stage?: boolean; onBlocked?: () => void; onPlaying?: (video: VideoData) => void; onLoadingChange?: (loading: boolean) => void }) {
  const mountRef = useRef<HTMLDivElement>(null)
  const blockedRef = useRef(onBlocked)
  blockedRef.current = onBlocked
  const loadingRef = useRef(onLoadingChange)
  loadingRef.current = onLoadingChange
  const onPlayingRef = useRef(onPlaying)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [volume, setVolume] = useState<VolumeController | null>(null)
  const volumeRef = useMemo(() => ({ current: volume }), [volume])
  useVideoVolume(volumeRef, Boolean(volume), false, ducking, userVolume)
  useEffect(() => { onPlayingRef.current = onPlaying }, [onPlaying])
  useEffect(() => {
    let active = true
    let player: Player | null = null
    const recorded = new Set<string>()
    setError('')
    setVolume(null)
    loadingRef.current?.(true)
    void loadPlayerApi().then(PlayerClass => {
      if (!active || !mountRef.current) return
      const slot = document.createElement('iframe')
      slot.title = 'YouTube player'
      slot.referrerPolicy = 'strict-origin-when-cross-origin'
      slot.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'
      slot.allowFullscreen = true
      const parameters = new URLSearchParams({ enablejsapi: '1', origin: window.location.origin, playsinline: '1' })
      if (playlist) { parameters.set('listType', 'playlist'); parameters.set('list', playlist) }
      if (stage) { parameters.set('controls', '0'); parameters.set('disablekb', '1') }
      slot.src = 'https://www.youtube.com/embed/' + (playlist ? 'videoseries' : video ? encodeURIComponent(video) : '') + '?' + parameters
      slot.width = slot.height = '100%'
      mountRef.current.replaceChildren(slot)
      player = new PlayerClass(slot, {
        width: '100%', height: '100%', playerVars: { origin: window.location.origin, playsinline: 1, ...(stage ? { controls: 0, disablekb: 1 } : {}) },
        events: {
          onReady: ({ target }) => {
            if (!active) return
            if (!autoPlay) loadingRef.current?.(false)
            registerVideo(target)
            setVolume({ getVolume: () => target.isMuted() ? 0 : target.getVolume() / 100, setVolume: value => {
              if (!active) return
              target.setVolume(value * 100)
              if (value === 0) target.mute()
              else target.unMute()
            } })
            if (playlist) {
              if (autoPlay) target.loadPlaylist({ list: playlist })
              else target.cuePlaylist({ list: playlist })
            } else if (video) {
              if (autoPlay) target.loadVideoById(video)
              else target.cueVideoById(video)
            }
          },
          onStateChange: event => {
            if (!active) return
            if (event.data !== -1) loadingRef.current?.(event.data === 3)
            if (event.data !== 1) return
            setError('')
            registerVideo(event.target)
            const current = event.target.getVideoData()
            if (current.video_id && !recorded.has(current.video_id)) {
              recorded.add(current.video_id)
              onPlayingRef.current?.(current)
            }
          },
          onAutoplayBlocked: () => { if (active) { loadingRef.current?.(false); blockedRef.current?.() } },
          onError: ({ data, target }) => {
            if (!active) return
            loadingRef.current?.(false)
            if (data === 101 || data === 150) {
              recordYouTubeEmbedError(playlist ? target.getVideoData()?.video_id : video, data)
            }
            if (roomVideo === target) registerVideo(null)
            const message = data === 101 || data === 150 ? 'YouTube blocked playback in this embed. Choose another video or use an audio track.'
              : data === 153 ? 'YouTube could not identify this embed. Try opening Synq in a regular browser tab.'
              : data === 100 ? 'This YouTube video is private or unavailable.'
              : 'YouTube could not load this video.'
            setError(message + ' (YouTube error ' + data + ')')
          },
        },
      })
    }).catch(cause => { if (active) { loadingRef.current?.(false); setError(cause instanceof Error ? cause.message : 'YouTube player could not load.') } })
    return () => { active = false; if (roomVideo === player) registerVideo(null); player?.destroy() }
  }, [video, playlist, autoPlay, stage, attempt])
  return <div className="youtube-player">
    {error && <div className="spotify-error" role="alert">
      <p>{error}</p>
      <button type="button" className="button button-outline" onClick={() => setAttempt(value => value + 1)}>Retry player</button>
    </div>}
    <div className="youtube-player-mount" ref={mountRef} />
  </div>
}
