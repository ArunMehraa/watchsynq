import { useEffect, useRef, useState, type RefObject } from 'react'
import { cloudAudioUrl } from '../lib/cloud'
import type { MusicVideoPlayer } from '../sync'
import { readEmbeddedLyrics } from './lyrics'
import type { Song } from './stage'

export function BackingTrack({ song, volume, connect, setVolume, playerRef, onUpdate, onBlocked, onEmbeddedLyrics, onLoadErrorChange }: {
  song: Song; volume: number; playerRef: RefObject<MusicVideoPlayer | null>
  connect: (element: HTMLAudioElement) => (() => void) | undefined
  setVolume: (volume: number) => void
  onUpdate: () => void
  onBlocked: () => void
  onLoadErrorChange: (failed: boolean) => void
  onEmbeddedLyrics: (text: string) => void
}) {
  const audio = useRef<HTMLAudioElement>(null)
  const connected = useRef(false)
  const blocked = useRef(onBlocked)
  blocked.current = onBlocked
  const reportLyrics = useRef(onEmbeddedLyrics)
  reportLyrics.current = onEmbeddedLyrics
  const [grant, setGrant] = useState<{ url: string; retry: number }>()
  const [error, setError] = useState('')
  useEffect(() => { onLoadErrorChange(Boolean(error)) }, [error, onLoadErrorChange])
  const [retry, setRetry] = useState(0)
  const src = song.library ? grant?.retry === retry ? grant.url : undefined : song.audioUrl

  useEffect(() => {
    if (!song.library) return
    const request = new AbortController()
    void cloudAudioUrl(song.id, request.signal, 'karaoke', retry > 0).then(url => {
      if (!request.signal.aborted) setGrant({ url, retry })
    }).catch(cause => {
      if (!request.signal.aborted) setError(cause instanceof Error ? cause.message : 'Could not load this song.')
    })
    return () => request.abort()
  }, [song.id, song.library, retry])

  useEffect(() => {
    const element = audio.current
    if (!element || !src || !song.library) return
    const request = new AbortController()
    async function readTags() {
      const response = await fetch(src!, { signal: request.signal, headers: { Range: 'bytes=0-262143' } })
      if (response.status !== 206 || Number(response.headers.get('content-length')) > 262144) {
        await response.body?.cancel()
        return
      }
      const text = await readEmbeddedLyrics(await response.blob())
      if (!request.signal.aborted && text) reportLyrics.current(text)
    }
    const scan = () => { void readTags().catch(() => undefined) }
    if (element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) scan()
    else element.addEventListener('canplay', scan, { once: true })
    return () => { request.abort(); element.removeEventListener('canplay', scan) }
  }, [src, song.library])

  useEffect(() => {
    const element = audio.current
    if (!element) return
    let disconnect: (() => void) | undefined
    try { disconnect = connect(element) } catch { /* Surface failure below. */ }
    if (!disconnect) {
      setError('Could not connect the backing track to the stage audio mix.')
      return
    }
    connected.current = true
    return () => { connected.current = false; disconnect() }
  }, [connect, retry])

  useEffect(() => { setVolume(volume) }, [setVolume, volume, retry])

  useEffect(() => {
    const element = audio.current
    if (!element || !src || !connected.current) return
    if (retry && !song.library) element.load()
    let live = true
    const player: MusicVideoPlayer = {
      getVideoData: () => ({ video_id: song.id, title: song.title, author: '' }),
      getCurrentTime: () => element.currentTime,
      getDuration: () => Number.isFinite(element.duration) ? element.duration : 0,
      getPlayerState: () => element.seeking ? 3 : element.ended ? 0 : element.paused ? 2 : element.readyState < 3 ? 3 : 1,
      isReady: () => !element.seeking && element.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA,
      seekTo: seconds => { if (Number.isFinite(element.duration)) element.currentTime = Math.min(element.duration, seconds) },
      pauseVideo: () => element.pause(),
      playVideo: () => {
        if (element.error || !element.paused) return
        void element.play().catch((reason: unknown) => {
          if (live && reason instanceof DOMException && reason.name === 'NotAllowedError') blocked.current()
        })
      },
    }
    const events = ['loadedmetadata', 'durationchange', 'canplay', 'playing', 'pause', 'waiting', 'seeking', 'seeked', 'ended']
    for (const event of events) element.addEventListener(event, onUpdate)
    playerRef.current = player
    onUpdate()
    return () => {
      live = false
      if (playerRef.current === player) playerRef.current = null
      for (const event of events) element.removeEventListener(event, onUpdate)
      element.pause()
    }
  }, [song.id, song.title, song.library, playerRef, onUpdate, src, retry])
  return <div className="karaoke-audio">
    <audio ref={audio} crossOrigin="anonymous" src={src} preload="auto"
      onError={event => {
        if (src && event.currentTarget.error) setError(song.library ? 'Could not stream this backing track.'
          : 'Could not stream this backing track. Use an audio host that allows cross-origin playback.')
      }} />
    {!src && !error && <span role="status">Loading saved song…</span>}
    {error && <p role="alert">{error} <button type="button" onClick={() => {
      setError('')
      setRetry(value => value + 1)
    }}>Retry audio</button></p>}
  </div>
}
