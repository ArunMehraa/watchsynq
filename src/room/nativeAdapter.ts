import type { MediaSource } from './mediaSource'
import type { PlayerEvents, PlayerState } from './playerController'
import { automateDuck } from './mediaDucking'

export function mountNative(container: HTMLElement, source: MediaSource, file: File | null, events: PlayerEvents, localUrl?: string | null) {
  const video = document.createElement('video')
  video.playsInline = true
  video.preload = localUrl ? 'metadata' : 'auto'
  video.controls = true
  video.setAttribute('aria-label', 'Room video')
  container.replaceChildren(video)
  let state: PlayerState = 'idle'
  let active = true
  let objectUrl: string | undefined
  let hls: import('hls.js').default | undefined
  let liveHls = false
  let volumeContext: AudioContext | undefined
  let volumeGain: GainNode | undefined
  let volumeWritten = false

  // Connecting cross-origin media without CORS can silence it. Local files and blobs are safe.
  const canUseGain = source.kind === 'local' && Boolean(file || localUrl?.startsWith('blob:'))
  const owner = container.ownerDocument
  function releaseVolumeListeners() {
    owner.removeEventListener('pointerdown', prepareVolume)
    owner.removeEventListener('keydown', prepareVolume)
  }
  function prepareVolume() {
    if (volumeGain) {
      if (volumeContext?.state !== 'running') void volumeContext?.resume().catch(() => undefined)
      return
    }
    if (!active || volumeContext || volumeWritten || typeof AudioContext === 'undefined') return
    try {
      const context = new AudioContext({ latencyHint: 'interactive' })
      volumeContext = context
      void context.resume().then(() => {
        if (!active || volumeWritten || context.state !== 'running') return
        const gain = context.createGain()
        gain.connect(context.destination)
        context.createMediaElementSource(video).connect(gain)
        volumeGain = gain
      }).catch(() => undefined)
    } catch { /* Keep native volume when Web Audio is unavailable. */ }
  }
  if (canUseGain) {
    owner.addEventListener('pointerdown', prepareVolume)
    owner.addEventListener('keydown', prepareVolume)
    if (navigator.userActivation?.hasBeenActive) prepareVolume()
  }

  function emit(value: PlayerState) { state = value; events.state(value) }
  video.addEventListener('loadedmetadata', () => {
    state = 'paused'
    events.ready({
      get live() { return liveHls || video.duration === Infinity },
      play: () => { void video.play().catch(error => {
        if (error?.name === 'NotAllowedError') events.blocked()
      }) },
      pause: () => video.pause(),
      seekTo: value => { if (Number.isFinite(video.duration)) video.currentTime = value },
      getCurrentTime: () => video.currentTime,
      setPlaybackRate: rate => { video.playbackRate = rate },
      getVolume: () => video.muted ? 0 : video.volume,
      setVolume: volume => {
        volumeWritten = true
        releaseVolumeListeners()
        video.volume = volume
        video.muted = volume === 0
      },
      setDucking: (ratio, duration, silent) => {
        if (!volumeGain) return false
        automateDuck(volumeGain, silent ? 0 : ratio, duration)
        return true
      },
      getDuration: () => video.duration,
      getState: () => state,
      getPlaybackRate: () => video.playbackRate,
      getPlaybackRates: () => [0.5, 0.75, 1, 1.25, 1.5, 2],
      continuousRate: true,
      getQualities: () => hls?.levels.length ? [
        { id: '-1', label: 'Auto' },
        ...hls.levels.map((level, index) => ({ id: String(index), label: level.height ? `${level.height}p` : `${Math.round(level.bitrate / 1000)} kbps` })),
      ] : [],
      setQuality: id => { if (hls) hls.nextLevel = Number(id) },
    })
  }, { once: true })
  video.addEventListener('playing', () => emit('playing'))
  video.addEventListener('pause', () => { if (!video.ended) emit('paused') })
  video.addEventListener('waiting', () => { if (!video.paused) emit('buffering') })
  video.addEventListener('ended', () => emit('ended'))
  video.addEventListener('ratechange', events.rate)
  video.addEventListener('seeked', events.seeked)
  video.addEventListener('error', () => events.fail('The browser could not play this video. Check the link and the browser’s codec support.'))

  if (source.kind === 'local' && localUrl) video.src = localUrl
  else if (source.kind === 'local' && file) video.src = objectUrl = URL.createObjectURL(file)
  else if (source.kind === 'direct') video.src = source.url
  else if (source.kind === 'hls') {
    const url = source.url
    void import('hls.js').then(({ default: Hls }) => {
      if (!active) return
      if (Hls.isSupported()) {
        hls = new Hls({ lowLatencyMode: true })
        hls.on(Hls.Events.LEVEL_LOADED, (_, data) => { liveHls = data.details.live })
        hls.on(Hls.Events.ERROR, (_, data) => {
          if (data.fatal) events.fail('Could not play this HLS stream. Check the stream URL and its cross-origin settings.')
        })
        hls.loadSource(url)
        hls.attachMedia(video)
      } else if (video.canPlayType('application/vnd.apple.mpegurl')) video.src = url
      else events.fail('This browser does not support HLS playback.')
    }).catch(() => events.fail('Could not load the HLS player.'))
  }

  return () => {
    active = false
    releaseVolumeListeners()
    void volumeContext?.close().catch(() => undefined)
    hls?.destroy()
    video.pause()
    video.removeAttribute('src')
    video.load()
    if (objectUrl) URL.revokeObjectURL(objectUrl)
  }
}
