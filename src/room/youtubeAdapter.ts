import { recordYouTubeEmbedError } from './youtubeEmbedding'
import type { PlayerEvents, PlayerState } from './playerController'

type YouTubeEvent = { target: YouTubePlayer }
type YouTubeOptions = {
  events: {
    onReady: (event: YouTubeEvent) => void
    onStateChange: (event: YouTubeEvent & { data: number }) => void
    onPlaybackRateChange: (event: YouTubeEvent & { data: number }) => void
    onError: (event: YouTubeEvent & { data: number }) => void
    onAutoplayBlocked: () => void
  }
}

type YouTubePlayer = {
  playVideo(): void
  pauseVideo(): void
  seekTo(seconds: number, allowSeekAhead: boolean): void
  getCurrentTime(): number
  getDuration(): number
  getPlayerState(): number
  getPlaybackRate(): number
  getAvailablePlaybackRates(): number[]
  setPlaybackRate(rate: number): void
  setVolume(volume: number): void
  getVolume(): number
  isMuted(): boolean
  mute(): void
  unMute(): void
  destroy(): void
}

type YouTubeAPI = { Player: new (frame: HTMLIFrameElement, options: YouTubeOptions) => YouTubePlayer }
type YouTubeWindow = Window & { YT?: YouTubeAPI; onYouTubeIframeAPIReady?: () => void }
let apiRequest: Promise<YouTubeAPI> | undefined

function loadYouTube() {
  const browser = window as YouTubeWindow
  if (browser.YT?.Player) return Promise.resolve(browser.YT)
  if (apiRequest) return apiRequest
  apiRequest = new Promise<YouTubeAPI>((resolve, reject) => {
    const script = document.createElement('script')
    const previous = browser.onYouTubeIframeAPIReady
    function cleanup() {
      window.clearTimeout(timeout)
      script.onerror = null
      if (browser.onYouTubeIframeAPIReady === ready) browser.onYouTubeIframeAPIReady = previous
    }
    function failed() {
      cleanup()
      script.remove()
      reject(new Error('YouTube did not load.'))
    }
    function ready() {
      if (!browser.YT?.Player) return
      cleanup()
      resolve(browser.YT)
      previous?.()
    }
    const timeout = window.setTimeout(failed, 12_000)
    browser.onYouTubeIframeAPIReady = ready
    script.onerror = failed
    script.src = 'https://www.youtube.com/iframe_api'
    script.async = true
    document.head.append(script)
  }).catch(error => {
    apiRequest = undefined
    throw error
  })
  return apiRequest
}

function youtubeState(state: number): PlayerState {
  switch (state) {
    case 0: return 'ended'
    case 1: return 'playing'
    case 2: return 'paused'
    case 3: return 'buffering'
    default: return 'idle'
  }
}

export function mountYouTube(container: HTMLElement, id: string, events: PlayerEvents, mobileTransport = false) {
  let active = true
  let player: YouTubePlayer | undefined
  void loadYouTube().then(api => {
    if (!active) return
    const frame = document.createElement('iframe')
    const url = new URL(`https://www.youtube.com/embed/${id}`)
    url.search = new URLSearchParams({
      enablejsapi: '1', origin: window.location.origin, controls: mobileTransport ? '0' : '1', ...(mobileTransport ? { rel: '0', modestbranding: '1' } : {}), playsinline: '1', fs: '0',
    }).toString()
    frame.title = 'YouTube video player'
    frame.src = url.toString()
    frame.allow = 'autoplay; encrypted-media; picture-in-picture'
    frame.referrerPolicy = 'strict-origin-when-cross-origin'
    container.replaceChildren(frame)
    player = new api.Player(frame, {
      events: {
        onReady: ({ target }) => events.ready({
          play: () => target.playVideo(),
          pause: () => target.pauseVideo(),
          seekTo: value => target.seekTo(value, true),
          getCurrentTime: () => target.getCurrentTime(),
          setPlaybackRate: value => target.setPlaybackRate(value),
          getVolume: () => target.isMuted() ? 0 : target.getVolume() / 100,
          setVolume: value => {
            target.setVolume(value * 100)
            if (value === 0) target.mute()
            else target.unMute()
          },
          getDuration: () => target.getDuration(),
          getState: () => youtubeState(target.getPlayerState()),
          getPlaybackRate: () => target.getPlaybackRate(),
          getPlaybackRates: () => target.getAvailablePlaybackRates(),
        }),
        onStateChange: ({ data }) => events.state(youtubeState(data)),
        onPlaybackRateChange: events.rate,
        onAutoplayBlocked: events.blocked,
        onError: ({ data }) => {
          recordYouTubeEmbedError(id, data)
          switch (data) {
            case 100: events.fail('YouTube could not find this video. It may be private or removed.', 'embed-unavailable'); break
            case 101: case 150: events.fail(`YouTube blocked this video in the embed (error ${data}).`, 'embed-unavailable'); break
            case 153: events.fail('YouTube could not identify the embed (error 153). Try opening Synq in a regular browser tab.'); break
            default: events.fail(`YouTube could not play this video (error ${data}).`)
          }
        },
      },
    })
  }).catch(() => { if (active) events.fail('Could not load YouTube. Check your connection and try again.') })

  return () => {
    active = false
    player?.destroy()
  }
}
