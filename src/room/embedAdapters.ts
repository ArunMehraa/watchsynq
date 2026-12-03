import type { PlayerEvents, PlayerState } from './playerController'

import type Vimeo from '@vimeo/player'

export function mountVimeo(container: HTMLElement, source: { id: string; hash?: string }, events: PlayerEvents) {
  let active = true
  let player: Vimeo | undefined
  let state: PlayerState = 'idle'
  let position = 0
  let duration = 0
  let rate = 1
  let volume = 1
  let sampledAt = performance.now()
  const time = () => position + (state === 'playing' ? (performance.now() - sampledAt) * rate / 1000 : 0)
  const record = (seconds = time()) => { position = seconds; sampledAt = performance.now() }
  const update = (value: PlayerState, seconds?: number) => { record(seconds); state = value; events.state(value) }
  void import('@vimeo/player').then(async ({ default: VimeoPlayer }) => {
    if (!active) return
    const frame = document.createElement('iframe')
    const url = new URL(`https://player.vimeo.com/video/${source.id}`)
    url.searchParams.set('speed', '1')
    if (source.hash) url.searchParams.set('h', source.hash)
    frame.src = url.href
    frame.title = 'Vimeo video player'
    frame.allow = 'autoplay; fullscreen; picture-in-picture'
    frame.allowFullscreen = true
    container.replaceChildren(frame)
    const instance: Vimeo = new VimeoPlayer(frame)
    player = instance
    instance.on('play', data => update('playing', data.seconds))
    instance.on('pause', data => update('paused', data.seconds))
    instance.on('ended', data => update('ended', data.seconds))
    instance.on('bufferstart', () => update('buffering'))
    instance.on('bufferend', () => {
      if (state === 'buffering') { record(); state = 'playing' }
    })
    instance.on('seeked', data => { record(data.seconds); events.seeked() })
    instance.on('timeupdate', data => { record(data.seconds); duration = data.duration ?? duration })
    instance.on('volumechange', data => { volume = data.volume })
    instance.on('playbackratechange', data => { record(); rate = data.playbackRate ?? 1; events.rate() })
    instance.on('error', () => events.fail('Vimeo could not play this video in the room. Check its embed permissions.'))
    await instance.ready()
    duration = await instance.getDuration()
    volume = await instance.getVolume().catch(() => 1)
    if (!active) return
    state = 'paused'
    events.ready({
      play: () => { void instance.play().catch(events.blocked) },
      pause: () => { void instance.pause().catch(() => undefined) },
      seekTo: value => { void instance.setCurrentTime(value).catch(() => undefined) },
      getCurrentTime: time,
      setPlaybackRate: value => { void instance.setPlaybackRate(value).catch(() => undefined) },
      getVolume: () => volume,
      setVolume: value => { volume = value; void instance.setVolume(value).catch(() => undefined) },
      getDuration: () => duration,
      getState: () => state,
      getPlaybackRate: () => rate,
      getPlaybackRates: () => [0.5, 0.75, 1, 1.25, 1.5, 2],
    })
  }).catch(() => { if (active) events.fail('Could not start Vimeo. Check that this video allows embedding.') })
  return () => { active = false; if (player) void player.destroy().catch(() => undefined) }
}

type TwitchPlayer = {
  addEventListener(event: string, callback: () => void): void
  removeEventListener(event: string, callback: () => void): void
  play(): void
  pause(): void
  setVolume(value: number): void
  getVolume(): number
  getMuted(): boolean
  setMuted(muted: boolean): void
  getQualities(): Array<string | { group: string; name: string }>
  setQuality(group: string): void
}
type TwitchSdk = {
  Player: {
    new (id: string, options: { channel: string; width: string; height: string; parent: string[]; autoplay: boolean }): TwitchPlayer
    READY: string; PLAYING: string; PLAY: string; PAUSE: string; OFFLINE: string; ENDED: string; PLAYBACK_BLOCKED: string
  }
}
let twitchRequest: Promise<TwitchSdk> | undefined
function loadTwitch() {
  const browser = window as Window & { Twitch?: TwitchSdk }
  if (browser.Twitch) return Promise.resolve(browser.Twitch)
  twitchRequest ??= new Promise<TwitchSdk>((resolve, reject) => {
    const script = document.createElement('script')
    const fail = () => { clearTimeout(timer); script.remove(); reject(new Error('Twitch SDK unavailable')) }
    const timer = window.setTimeout(fail, 12000)
    script.src = 'https://player.twitch.tv/js/embed/v1.js'
    script.onload = () => {
      if (!browser.Twitch) { fail(); return }
      clearTimeout(timer)
      resolve(browser.Twitch)
    }
    script.onerror = fail
    document.head.append(script)
  }).catch(error => { twitchRequest = undefined; throw error })
  return twitchRequest
}

export function mountTwitch(container: HTMLElement, channel: string, events: PlayerEvents) {
  let active = true
  let state: PlayerState = 'idle'
  let player: TwitchPlayer | undefined
  const listeners: Array<[string, () => void]> = []
  void loadTwitch().then(({ Player }) => {
    if (!active) return
    const target = document.createElement('div')
    target.id = 'twitch-' + crypto.randomUUID()
    target.className = 'twitch-target'
    container.replaceChildren(target)
    const instance = new Player(target.id, { channel, autoplay: false, parent: [location.hostname], width: '100%', height: '100%' })
    player = instance
    const on = (event: string, callback: () => void) => {
      if (!event) return
      listeners.push([event, callback])
      instance.addEventListener(event, callback)
    }
    const update = (value: PlayerState) => { state = value; events.state(value) }
    on(Player.READY, () => {
      target.querySelector('iframe')?.setAttribute('allowfullscreen', '')
      state = 'paused'
      events.ready({
        live: true,
        play: () => instance.play(),
        pause: () => instance.pause(),
        seekTo: () => undefined,
        getCurrentTime: () => 0,
        setPlaybackRate: () => undefined,
        getVolume: () => instance.getMuted() ? 0 : instance.getVolume(),
        setVolume: value => { instance.setVolume(value); instance.setMuted(value === 0) },
        getDuration: () => 0,
        getState: () => state,
        getPlaybackRate: () => 1,
        getPlaybackRates: () => [1],
        getQualities: () => (instance.getQualities() ?? []).map(q => typeof q === 'string' ? { id: q, label: q } : { id: q.group, label: q.name }),
        setQuality: group => instance.setQuality(group),
      })
    })
    on(Player.PLAY, () => update('buffering'))
    on(Player.PLAYING, () => update('playing'))
    on(Player.PAUSE, () => update('paused'))
    on(Player.ENDED, () => update('ended'))
    on(Player.OFFLINE, () => events.fail('This Twitch channel is offline.'))
    on(Player.PLAYBACK_BLOCKED, events.blocked)
  }).catch(() => { if (active) events.fail('Could not start Twitch. Verify the channel and the browser origin.') })
  return () => {
    active = false
    listeners.forEach(([event, callback]) => player?.removeEventListener(event, callback))
  }
}
