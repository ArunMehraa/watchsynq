import { useEffect, useRef, useState } from 'react'
import type { MediaSource } from './mediaSource'
import type { PlayerEvents, UniversalPlayerController } from './playerController'
import { mountYouTube } from './youtubeAdapter'
import { mountNative } from './nativeAdapter'
import { mountTwitch, mountVimeo } from './embedAdapters'

export function useUniversalPlayer(source: MediaSource, file: File | null, nativeControls: boolean, handlers: Omit<PlayerEvents, 'fail'> & { failed: (message: string, reason?: 'embed-unavailable') => void }, localUrl?: string | null, mobileWatch = false) {
  const mobileTransport = useRef(mobileWatch)
  useEffect(() => { mobileTransport.current = mobileWatch }, [mobileWatch])
  const mount = useRef<HTMLDivElement>(null)
  const playerRef = useRef<UniversalPlayerController | null>(null)
  const callbacks = useRef(handlers)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => { callbacks.current = handlers }, [handlers])
  useEffect(() => {
    const container = mount.current
    if (!container) return
    setReady(false)
    setError('')
    if (source.kind === 'local' && !file && !localUrl) return
    let active = true
    let timeout: number
    const events: PlayerEvents = {
      ready: controller => {
        if (!active) return
        window.clearTimeout(timeout)
        playerRef.current = controller
        setError('')
        setReady(true)
        callbacks.current.ready(controller)
      },
      fail: (message, reason) => {
        if (!active) return
        window.clearTimeout(timeout)
        playerRef.current = null
        setReady(false)
        setError(message)
        callbacks.current.failed(message, reason)
      },
      state: value => { if (active) callbacks.current.state(value) },
      rate: () => { if (active) callbacks.current.rate() },
      seeked: () => { if (active) callbacks.current.seeked() },
      blocked: () => { if (active) callbacks.current.blocked() },
    }
    timeout = window.setTimeout(() => events.fail('The video is taking too long to load. Try again.'), localUrl ? 45000 : 15000)
    const dispose = source.kind === 'youtube' ? mountYouTube(container, source.id, events, mobileTransport.current)
      : source.kind === 'vimeo' ? mountVimeo(container, source, events)
      : source.kind === 'twitch' ? mountTwitch(container, source.id, events)
      : mountNative(container, source, file, events, localUrl)
    return () => {
      active = false
      window.clearTimeout(timeout)
      playerRef.current = null
      dispose()
      container.replaceChildren()
    }
  }, [source, file, localUrl, attempt])

  useEffect(() => {
    const video = mount.current?.querySelector('video')
    if (video) video.controls = nativeControls
  }, [source, file, localUrl, attempt, nativeControls])

  return { mount, playerRef, ready, error, retry: () => setAttempt(value => value + 1) }
}
