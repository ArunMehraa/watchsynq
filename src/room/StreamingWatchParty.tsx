import { useEffect, useEffectEvent, useState } from 'react'
import { ExternalLink, Timer } from 'lucide-react'
import { randomId } from '../lib/randomId'
import { StagePrompt } from './StagePrompt'

const services = [
  { domains: ['netflix.com'], name: 'Netflix' },
  { domains: ['primevideo.com'], name: 'Prime Video' },
  { domains: ['disneyplus.com'], name: 'Disney+' },
  { domains: ['hotstar.com', 'jiohotstar.com'], name: 'Hotstar' },
  { domains: ['sonyliv.com'], name: 'SonyLIV' },
  { domains: ['zee5.com'], name: 'ZEE5' },
]

export function streamingWatchLink(input: string) {
  try {
    const url = new URL(input.trim())
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 2048) return null
    const service = services.find(({ domains }) =>
      domains.some(domain => url.hostname === domain || url.hostname.endsWith('.' + domain)))
    if (service) return { url: url.href, name: service.name }
    if (/^(www\.)?amazon\.(com|in)$/.test(url.hostname) && /^\/(gp\/video|primevideo)(\/|$)/.test(url.pathname)) {
      return { url: url.href, name: 'Prime Video' }
    }
  } catch { /* Links for other players follow the existing resolver. */ }
  return null
}

export type PartyPlayback = {
  seekVersion?: number
  position: number
  duration: number
  rate: number
  playing: boolean
  sampledAt: number
}

export function readPartyPlayback(data: unknown): PartyPlayback | null {
  if (!data || typeof data !== 'object') return null
  const { position, duration, rate, playing, sampledAt, seekVersion } = data as Partial<PartyPlayback>
  if (typeof position !== 'number' || !Number.isFinite(position) || position < 0 ||
    typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0 || position > duration + 1 ||
    typeof rate !== 'number' || !Number.isFinite(rate) || rate < 0.25 || rate > 4 ||
    typeof playing !== 'boolean' || typeof sampledAt !== 'number' || !Number.isFinite(sampledAt)) return null
  if (seekVersion !== undefined && (!Number.isSafeInteger(seekVersion) || seekVersion < 0)) return null
  return { position, duration, rate, playing, sampledAt, seekVersion }
}

const playerStatuses = {
  waiting: 'Sign in if needed and open the video in the provider tab.',
  hosting: 'Your play, pause, and seek actions sync to the room.',
  following: 'Following the host’s playback.',
  'waiting-host': 'Waiting for playback from the host’s companion tab.',
  'different-title': 'Open the same episode or movie as the host to sync.',
  'press-play': 'Press play once in the provider tab to allow playback.',
  aligned: 'Syncing to the shared live program clock.',
  edge: 'Syncing to the same delay behind live. Provider feeds can differ.',
  'short-window': 'Waiting for enough live rewind history to sync.',
  blocked: 'This player did not accept a playback command.',
  unavailable: 'Sync could not connect. You can still open the provider.',
}

function companionStoreUrl() {
  const chromeId = import.meta.env.VITE_SYNQ_CHROME_EXTENSION_ID
  const edgeId = import.meta.env.VITE_SYNQ_EDGE_EXTENSION_ID
  if (/Edg\//.test(navigator.userAgent) && typeof edgeId === 'string' && /^[a-p]{32}$/.test(edgeId)) {
    return `https://microsoftedge.microsoft.com/addons/detail/${edgeId}`
  }
  if (typeof chromeId === 'string' && /^[a-p]{32}$/.test(chromeId)) {
    return `https://chromewebstore.google.com/detail/${chromeId}`
  }
  return null
}

export function StreamingWatchParty({ link, startsAt, start, end, busy, error, host, remote, onPlayback }: {
  link: string
  startsAt: string | null
  start?: () => void
  end?: () => void
  busy: boolean
  error: string
  host: boolean
  remote: PartyPlayback | null
  onPlayback: (playback: PartyPlayback) => void
}) {
  const [session] = useState(() => randomId())
  const [status, setStatus] = useState<keyof typeof playerStatuses | 'ready' | null>(null)
  const [showSetup, setShowSetup] = useState(false)
  const storeUrl = companionStoreUrl()
  const service = streamingWatchLink(link)
  const serviceUrl = service?.url
  const open = Boolean(status && status !== 'ready' && status !== 'unavailable')

  const receivePlayback = useEffectEvent((data: unknown) => {
    const playback = readPartyPlayback(data)
    if (host && playback) onPlayback(playback)
  })

  useEffect(() => {
    const send = (action: 'status' | 'stop') =>
      window.postMessage({ channel: 'synq-live-request', session, action }, location.origin)
    function receive(event: MessageEvent) {
      const { data } = event
      if (event.source !== window || event.origin !== location.origin) return
      if (data?.channel === 'synq-companion-available') { send('status'); return }
      if (data?.channel !== 'synq-live-response' || data.session !== session) return
      if (data.status === 'ready' || Object.hasOwn(playerStatuses, data.status)) {
        setStatus(data.status)
        try { sessionStorage.removeItem('synq.companion-install-started') } catch { /* Storage is optional. */ }
      }
      receivePlayback(data.playback)
    }
    const refresh = () => { if (!document.hidden) send('status') }
    window.addEventListener('message', receive)
    document.addEventListener('visibilitychange', refresh)
    send('status')
    const timer = window.setInterval(() => send('status'), 3000)
    return () => {
      window.removeEventListener('message', receive)
      document.removeEventListener('visibilitychange', refresh)
      window.clearInterval(timer)
      send('stop')
    }
  }, [session, host])

  useEffect(() => {
    if (host || !open || !remote) return
    const elapsed = Date.now() - remote.sampledAt
    if (elapsed > 10_000) return
    const transit = remote.playing ? Math.min(2500, Math.max(0, elapsed)) / 1000 : 0
    const playback = { ...remote, position: Math.min(remote.duration, remote.position + transit * remote.rate) }
    window.postMessage({ channel: 'synq-live-request', session, action: 'follow', playback }, location.origin)
  }, [host, open, remote, session])

  function markInstallStarted() {
    try { sessionStorage.setItem('synq.companion-install-started', String(Date.now())) } catch { /* The room remains open. */ }
    setShowSetup(true)
  }

  function openPlayer() {
    if (!serviceUrl) return
    window.postMessage({ channel: 'synq-live-request', session, action: 'open', url: serviceUrl, host }, location.origin)
  }

  function stopSync() {
    window.postMessage({ channel: 'synq-live-request', session, action: 'stop' }, location.origin)
  }

  const [now, setNow] = useState(Date.now)
  const startTime = startsAt ? Date.parse(startsAt) : 0
  useEffect(() => {
    if (!startTime) return
    setNow(Date.now())
    const timer = window.setInterval(() => {
      const time = Date.now()
      setNow(time)
      if (time >= startTime + 10_000) window.clearInterval(timer)
    }, 200)
    return () => window.clearInterval(timer)
  }, [startTime])

  if (!service) return null
  const seconds = Math.max(0, Math.ceil((startTime - now) / 1000))
  const countdown = seconds > 0 ? `Press play in ${seconds}s`
    : startTime && now < startTime + 10_000 ? 'Press play now' : ''

  return <div className="screen-shell stage-mode-panel streaming-watch-party">
    <StagePrompt icon={Timer} title={`Watch together on ${service.name}`}
      description={status
        ? 'Use the companion to sync your own subscribed player. Keep Synq open for chat and voice.'
        : 'Open the title on your own account and use the countdown to start together, or install the Synq Watch Party companion for automatic sync.'}>
      <a className="button button-primary" href={service.url} target="_blank" rel="noopener noreferrer">
        <ExternalLink size={16} aria-hidden="true" /> Open on {service.name}
      </a>
      {!status && storeUrl && <a className="button button-outline" href={storeUrl} target="_blank"
        rel="noopener noreferrer" onClick={markInstallStarted}>Install Synq companion</a>}
      {!status && !storeUrl && <button type="button" className="button button-outline"
        onClick={() => setShowSetup(value => !value)}>Set up Synq companion</button>}
      {!status && showSetup && <p role="status">{storeUrl
        ? 'Approve the install in the browser store. This room stays open.'
        : 'Load the Synq companion folder as an unpacked extension in Chrome or Edge, then return to this room.'}</p>}
      {(status === 'ready' || status === 'unavailable') && <button type="button" className="button button-outline" onClick={openPlayer}>
        Open synced player
      </button>}
      {open && <>
        <button type="button" className="button button-outline" onClick={() =>
          window.postMessage({ channel: 'synq-live-request', session, action: 'focus-player' }, location.origin)}>
          Back to player
        </button>
        <button type="button" className="button button-outline" onClick={stopSync}>Stop syncing</button>
      </>}
      {status && status !== 'ready' && <p role="status">{playerStatuses[status]}</p>}
      {countdown && <p role="status">{countdown}</p>}
      {start && <button type="button" className="button button-outline" disabled={busy || seconds > 0} onClick={start}>
        Start countdown
      </button>}
      {end && <button type="button" className="button button-outline" disabled={busy} onClick={end}>End watch party</button>}
      {error && <p role="alert" className="notice">{error}</p>}
    </StagePrompt>
  </div>
}
