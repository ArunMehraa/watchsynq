const fallbackDelay = 18
const programDelay = 30
const seekTolerance = 2
let lastVideo
let lastSource
let lastEdge
let lastDuration
let playerSince = 0
let edgeMoved = false
let seekVersion = Date.now()
let followedVersion
let liveAligned = false
let lastSeek = -Infinity
let lastPlayAttempt = -Infinity
let checking = false
let recheck = false
let autoplayBlocked = false
let toolbar

function findPlayer() {
  return [...document.querySelectorAll('video')]
    .filter(video => video.readyState >= HTMLMediaElement.HAVE_METADATA && video.seekable.length && video.videoWidth)
    .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]
}

function seekNetflix(seconds) {
  return new Promise(resolve => {
    const id = crypto.randomUUID()
    const eventName = 'synq:netflix-seek-result'
    const timer = window.setTimeout(() => finish(false), 1200)
    function finish(ok) {
      window.clearTimeout(timer)
      document.removeEventListener(eventName, receive)
      resolve(ok)
    }
    function receive(event) {
      if (event.detail?.id === id) finish(event.detail.ok === true)
    }
    document.addEventListener(eventName, receive)
    document.dispatchEvent(new CustomEvent('synq:netflix-seek', { detail: { id, seconds } }))
  })
}

async function seek(video, target, tolerance, cooldown) {
  if (video.seeking || performance.now() - lastSeek < cooldown) return false
  if (Math.abs(video.currentTime - target) <= tolerance) return true
  lastSeek = performance.now()
  if (location.hostname === 'netflix.com' || location.hostname.endsWith('.netflix.com')) {
    if (!await seekNetflix(target)) throw new Error('Netflix seek unavailable')
  } else {
    video.currentTime = target
  }
  return true
}

async function alignLivePlayer(video, range, edge) {
  if (video.paused || video.seeking || video.ended) return 'waiting'
  const start = video.seekable.start(range)
  const programStart = video.getStartDate?.()?.getTime()
  const programTarget = (Date.now() - programStart) / 1000 - programDelay
  const hasProgramClock = Number.isFinite(programTarget) && programTarget >= start && programTarget < edge - 2
  const target = hasProgramClock ? programTarget : edge - fallbackDelay
  if (target < start) return 'short-window'
  if (!liveAligned) liveAligned = await seek(video, target, seekTolerance, 6000)
  return hasProgramClock ? 'aligned' : 'edge'
}

async function followHost(video, snapshot) {
  if (!snapshot || Date.now() - snapshot.receivedAt > 12_000) return 'waiting-host'
  if (Math.abs(video.duration - snapshot.duration) > 2) return 'different-title'
  const elapsed = snapshot.playing ? Math.max(0, Date.now() - snapshot.receivedAt) / 1000 : 0
  const target = Math.min(video.duration, snapshot.position + elapsed * snapshot.rate)
  if (!snapshot.playing && !video.paused) video.pause()
  if (video.playbackRate !== snapshot.rate) video.playbackRate = snapshot.rate
  const version = snapshot.seekVersion ?? 0
  for (let range = 0; followedVersion !== version && range < video.seekable.length; range++) {
    if (target >= video.seekable.start(range) && target <= video.seekable.end(range)) {
      if (await seek(video, target, 0.15, 0)) followedVersion = version
      break
    }
  }
  if (snapshot.playing && video.paused && !video.ended && target < video.duration &&
    performance.now() - lastPlayAttempt >= 2500) {
    lastPlayAttempt = performance.now()
    // Report a blocked autoplay attempt without delaying subsequent sync checks.
    void video.play().then(() => { autoplayBlocked = false }, () => { autoplayBlocked = true })
  }
  return snapshot.playing && video.paused && autoplayBlocked ? 'press-play' : 'following'
}

async function readPlayer({ host, snapshot }) {
  const video = findPlayer()
  if (!video) {
    toolbar?.hide()
    return { status: 'waiting' }
  }

  const range = video.seekable.length - 1
  const edge = video.seekable.end(range)
  const duration = video.duration
  if (video !== lastVideo || video.currentSrc !== lastSource || edge < lastEdge - 1) {
    followedVersion = undefined
    liveAligned = false
    seekVersion = Math.max(Date.now(), seekVersion + 1)
    lastVideo = video
    lastSource = video.currentSrc
    lastEdge = edge
    lastDuration = duration
    edgeMoved = false
    playerSince = performance.now()
    lastSeek = -Infinity
    lastPlayAttempt = -Infinity
    autoplayBlocked = false
  } else if (edge > lastEdge + 0.25) {
    if (duration !== lastDuration || video.seekable.start(range) > 0) edgeMoved = true
    lastEdge = edge
    lastDuration = duration
  }

  const live = edgeMoved || duration === Infinity
  try {
    toolbar ??= createSynqPlayerToolbar(seek)
    toolbar.show(video, host, live)
  } catch {
    // Provider layout changes should not interrupt playback sync.
  }
  try {
    if (live) return { status: await alignLivePlayer(video, range, edge) }
    if (!Number.isFinite(duration) || duration <= 0 || performance.now() - playerSince < 4500) return { status: 'waiting' }
    if (!host) return { status: await followHost(video, snapshot) }
    return {
      status: 'hosting',
      playback: {
        seekVersion, position: video.currentTime, duration, rate: video.playbackRate, sampledAt: Date.now(),
        playing: !video.paused && !video.ended,
      },
    }
  } catch {
    return { status: 'blocked' }
  }
}

async function check() {
  if (checking) { recheck = true; return }
  checking = true
  try {
    const request = { channel: 'synq-live-player' }
    const config = await chrome.runtime.sendMessage(request)
    if (config?.active) await chrome.runtime.sendMessage({ ...request, ...await readPlayer(config) })
    else toolbar?.hide()
  } catch {
    toolbar?.hide()
    // The extension can be reloaded while a provider tab is open.
  } finally {
    checking = false
    if (recheck) {
      recheck = false
      void check()
    }
  }
}

for (const event of ['playing', 'pause', 'seeked', 'ratechange', 'waiting', 'ended']) {
  document.addEventListener(event, ({ target }) => {
    if (!(target instanceof HTMLVideoElement)) return
    if (event === 'seeked' && target === lastVideo) seekVersion = Math.max(Date.now(), seekVersion + 1)
    void check()
  }, true)
}
window.setInterval(() => void check(), 1500)
void check()
