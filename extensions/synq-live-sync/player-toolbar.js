function createSynqPlayerToolbar(seekTo) {
  const container = document.createElement('div')
  const shadow = container.attachShadow({ mode: 'closed' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(`
      :host { all: initial; position: fixed; inset: auto 0 54px; z-index: 2147483647; pointer-events: none; }
      .toolbar {
        box-sizing: border-box; margin: 0 auto; width: max-content; max-width: calc(100% - 24px);
        display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 8px; padding: 8px;
        border: 1px solid #546274; border-radius: 10px; background: #151b24ee; color: #f2f6fb;
        font: 600 13px system-ui, sans-serif; opacity: 0; transition: opacity 140ms ease;
      }
      :host([data-visible]) .toolbar, .toolbar:focus-within { opacity: 1; pointer-events: auto; }
      button { font: inherit; color: inherit; border: 1px solid #667486; border-radius: 5px; padding: 7px; background: #293544; cursor: pointer; }
      button:disabled { opacity: .55; cursor: default; }
      button:focus-visible, input:focus-visible { outline: 2px solid #b9ddff; outline-offset: 2px; }
      input { width: clamp(90px, 16vw, 220px); accent-color: #a9cefa; }
      [hidden] { display: none; }
  `)
  shadow.adoptedStyleSheets = [sheet]

  const controls = document.createElement('div')
  controls.className = 'toolbar'
  controls.setAttribute('role', 'group')
  controls.setAttribute('aria-label', 'Synq playback controls')

  function button(label) {
    const control = document.createElement('button')
    control.type = 'button'
    control.textContent = label
    controls.append(control)
    return control
  }

  const play = button('Play')
  const timeline = document.createElement('input')
  timeline.type = 'range'
  timeline.min = '0'
  timeline.step = '0.1'
  timeline.setAttribute('aria-label', 'Playback position')
  const time = document.createElement('span')
  controls.append(timeline, time)
  const mute = button('Mute')
  const fullscreen = button('Fullscreen')
  const room = button('Synq chat & voice')
  const feedback = document.createElement('span')
  feedback.setAttribute('role', 'status')
  controls.append(feedback)
  shadow.append(controls)
  let video
  let host = false
  let live = false
  let timer
  let fullscreenTarget

  function reveal() {
    if (!video) return
    container.setAttribute('data-visible', '')
    window.clearTimeout(timer)
    timer = window.setTimeout(() => container.removeAttribute('data-visible'), 3000)
  }

  function attach() {
    if (!video) return
    const activeFullscreen = document.fullscreenElement
    const parent = activeFullscreen && activeFullscreen.tagName !== 'VIDEO' ? activeFullscreen : document.body
    if (parent && container.parentElement !== parent) parent.append(container)
    fullscreen.textContent = activeFullscreen ? 'Exit fullscreen' : 'Fullscreen'
  }

  function fullscreenChanged() {
    if (fullscreenTarget && document.fullscreenElement !== fullscreenTarget) {
      fullscreenTarget.removeAttribute('data-synq-fullscreen-player')
      fullscreenTarget = undefined
    }
    attach()
    reveal()
  }

  function formatTime(seconds) {
    const total = Math.max(0, Math.floor(seconds))
    const remainder = String(total % 60).padStart(2, '0')
    return `${Math.floor(total / 60)}:${remainder}`
  }

  function refresh() {
    if (!video) return
    play.textContent = video.paused ? 'Play' : 'Pause'
    play.disabled = !host && !video.paused
    mute.textContent = video.muted ? 'Unmute' : 'Mute'
    const seekable = !live && Number.isFinite(video.duration) && video.duration > 0
    timeline.hidden = !seekable
    timeline.disabled = !host
    if (seekable) {
      timeline.max = String(video.duration)
      if (shadow.activeElement !== timeline) timeline.value = String(video.currentTime)
    }
    time.textContent = live ? 'Live' : seekable ? `${formatTime(video.currentTime)} / ${formatTime(video.duration)}` : ''
  }

  play.addEventListener('click', () => {
    if (!video) return
    feedback.textContent = ''
    if (video.paused) void video.play().catch(() => { feedback.textContent = 'Use Play on the provider’s player.' })
    else if (host) video.pause()
  })
  timeline.addEventListener('change', () => {
    if (!video || !host || live) return
    feedback.textContent = ''
    void seekTo(video, Number(timeline.value), 0, 0).catch(() => { feedback.textContent = 'The player did not accept the seek.' })
  })
  mute.addEventListener('click', () => { if (video) video.muted = !video.muted })
  fullscreen.addEventListener('click', async () => {
    feedback.textContent = ''
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
      } else if (video?.parentElement) {
        const target = video.parentElement
        fullscreenTarget = target
        target.setAttribute('data-synq-fullscreen-player', '')
        await target.requestFullscreen()
      }
    } catch {
      fullscreenChanged()
      feedback.textContent = 'Use the provider’s fullscreen control.'
    }
  })
  room.addEventListener('click', () => {
    void chrome.runtime.sendMessage({ channel: 'synq-live-player', action: 'focus-room' })
      .then(result => { if (!result?.active) throw new Error('Room unavailable') })
      .catch(() => { feedback.textContent = 'Switch to the Synq tab for chat and voice.' })
  })
  document.addEventListener('fullscreenchange', fullscreenChanged)
  document.addEventListener('pointermove', reveal, { passive: true })
  document.addEventListener('keydown', reveal)

  return {
    show(nextVideo, controlsPlayback, isLive) {
      const changed = video !== nextVideo
      video = nextVideo
      host = controlsPlayback
      live = isLive
      attach()
      refresh()
      if (changed) reveal()
    },
    hide() {
      video = undefined
      window.clearTimeout(timer)
      container.removeAttribute('data-visible')
      container.remove()
    },
  }
}
