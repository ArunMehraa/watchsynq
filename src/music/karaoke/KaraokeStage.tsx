import { PlaybackAnchor } from '../../room/playbackContinuity'
import { clockNow } from '../../room/playback'
import { BackingTrack } from './BackingTrack'
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Mic2, Music2, Headphones, Plus, SkipBack, SkipForward } from 'lucide-react'
import { useRoomVoice } from '../../room/useRoomVoice'
import type { PeerMessage } from '../../room/usePeerChannel'
import { musicPosition, musicTransitSeconds } from '../musicPlayback'
import { LoadingAudioIcon, RoomMusicPlayer } from '../components/RoomMusicPlayer'
import type { MusicSession, MusicVideoPlayer } from '../sync'
import { useTransit } from './beatSync'
import { TrackArtwork } from './TrackArtwork'
import type { KaraokePosition, Song } from './stage'
import { KaraokeSongs } from './KaraokeSongs'
import { songCredits, type LyricsQuery } from './lyrics'
import { KaraokeLyrics } from './KaraokeLyrics'
import { KaraokeMix } from './KaraokeMix'
import { drySettings, type Reading, type VocalSettings } from './vocals'
import { MicSeats } from './MicSeats'
import type { Viewer } from '../../room/useRoomChannel'
import type { Readings } from './VocalMeter'
import './karaoke.css'
import './mobile-karaoke.css'

type Props = {
  phone: boolean
  viewers: Viewer[]; audienceSize: number; music: MusicSession; peer: string; name: string; host: boolean; canControl: boolean; online: boolean
  queueTarget: HTMLDivElement | null
  end: () => void
  act: (action: Record<string, unknown>) => Promise<boolean>
  send: (event: string, data: Record<string, unknown>) => Promise<boolean>
  receive: RefObject<((message: PeerMessage) => void) | null>
  signalingClock: (peer: string) => { offset: number; rtt: number } | undefined
  reportPosition: (sample: KaraokePosition) => void
  shareLyrics: (id: string, text: string, automatic: boolean) => void
}
function formatTrackTime(seconds: number) {
  const time = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0
  return `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`
}


export default function KaraokeStage({ phone, viewers, audienceSize, music, queueTarget, peer, name, host, canControl, online, end, act, send, receive, signalingClock, reportPosition, shareLyrics }: Props) {
  const k = music.karaoke!
  const ids = k.singers.map(s => s.peer).join(',')
  const lead = k.singers[0]?.peer
  const master = lead === peer
  const singing = k.singers.some(s => s.peer === peer)
  const waiting = k.waiting.some(s => s.peer === peer)
  const lastStrength = useRef(0.3)
  const [settings, setSettings] = useState<VocalSettings>(drySettings)
  const [musicVolume, setMusicVolume] = useState(100), [vocalVolume, setVocalVolume] = useState(100)
  const [panel, setPanel] = useState<'stage' | 'songs' | 'mix'>('stage')
  const addSongs = useRef<HTMLButtonElement>(null)
  const stageRoot = useRef<HTMLElement>(null)
  const [blocked, setBlocked] = useState(false)
  const [backingBuffering, setBackingBuffering] = useState(false)
  const [backingFailed, setBackingFailed] = useState(false)
  const [backingConnection, setBackingConnection] = useState(0)
  const [status, setStatus] = useState('')
  const [view, setView] = useState({ title: '', duration: 0, position: 0 })
  const [automatic, setAutomatic] = useState(true)
  const [inputDeviceId, setInputDeviceId] = useState('')
  const [monitorLevels, setMonitorLevels] = useState<Record<string, number>>({})
  const backing = automatic ? 85 : musicVolume
  const vocals = automatic ? 100 : vocalVolume
  const readings = useRef<Readings>(new Map())
  useEffect(() => {
    const current = new Set(ids.split(','))
    for (const id of readings.current.keys()) if (!current.has(id)) readings.current.delete(id)
  }, [ids])
  const read = useCallback((id: string, value: Reading) => { readings.current.set(id, { ...value, at: performance.now() }) }, [])
  const vocalSettings = useMemo(() => ({ ...settings, root: k.root }), [settings, k.root])
  const audio = useMemo(() => ({ audienceSize, master: lead, singers: ids ? ids.split(',') : [], volume: vocals / 100, monitorBacking: phone, monitorLevels: automatic ? undefined : monitorLevels, settings: vocalSettings, read, inputDeviceId }),
    [audienceSize, lead, ids, phone, vocals, automatic, monitorLevels, vocalSettings, read, inputDeviceId])
  const session = music.session
  const sendLatest = useRef(send)
  sendLatest.current = send
  const signal = useCallback((event: string, data: Record<string, unknown>) => {
    void sendLatest.current('karaoke-voice', { session, stage: k.id, event, data })
  }, [session, k.id])
  const voice = useRoomVoice(peer, name, online, signal, audio)
  const microphones = voice.microphones.inputs.filter(device =>
    device.deviceId && device.deviceId !== 'default' && device.deviceId !== 'communications')
  const partner = k.singers[1]?.peer
  const transit = useTransit(master ? undefined : lead, voice.stageConnection)
  const partnerTransit = useTransit(singing ? undefined : partner, voice.stageConnection)
  const [partnerTiming, setPartnerTiming] = useState<{ peer: string; lead: string; turn: number; ms: number }>()
  const partnerDelay = partnerTiming?.peer === partner && partnerTiming?.turn === k.turn &&
    partnerTiming?.lead === lead ? partnerTiming?.ms : undefined
  const differenceMs = !singing && voice.joined && partnerDelay !== undefined && transit !== undefined && partnerTransit !== undefined
    ? partnerDelay + partnerTransit - transit : 0
  const { readStageTiming, setDuetDelays } = voice
  useEffect(() => {
    setDuetDelays(lead, partner, differenceMs)
  }, [setDuetDelays, lead, partner, differenceMs])
  useEffect(() => {
    if (!partnerTiming) return
    const timer = window.setTimeout(() => setPartnerTiming(undefined), 6500)
    return () => window.clearTimeout(timer)
  }, [partnerTiming])
  useEffect(() => {
    if (peer !== partner || !lead || !voice.joined || !online) return
    const report = () => signal('audio-duet-timing', { lead, turn: k.turn,
      ms: voice.transmitting && transit !== undefined ? transit + readStageTiming().vocalMs : null })
    report()
    const timer = window.setInterval(report, 2500)
    return () => window.clearInterval(timer)
  }, [peer, partner, lead, k.turn, online, signal, transit, readStageTiming, voice.joined, voice.transmitting])
  const clock = useRef<{ lead: string; turn: number; seekVersion: number; position: number; duration: number; playing: boolean; at: number; backingMs: number } | null>(null)
  const turn = k.turn
  const displayedTurn = useRef(turn)
  const song = k.current
  const latest = useRef({ act, music, online, blocked, transit, differenceMs, signalingClock, reportPosition })
  latest.current = { act, music, online, blocked, transit, differenceMs, signalingClock, reportPosition }
  const participating = useRef(false)
  const backingPlayer = useRef<MusicVideoPlayer | null>(null)
  const syncBacking = useRef<((userGesture?: boolean) => void) | null>(null)
  const updateBacking = useCallback(() => syncBacking.current?.(), [])
  const credits = song && (song.artist === undefined ? songCredits(song.title) : { title: song.title, artist: song.artist })
  const cue = music.cue
  const receiveVoice = useRef(voice.receive)
  receiveVoice.current = voice.receive
  useEffect(() => {
    receive.current = message => {
      if (message.event === 'audio-duet-timing') {
        const { ms } = message.data
        if (singing || !lead || !partner || message.sender !== partner || message.data.lead !== lead || message.data.turn !== turn) return
        if (ms === null) setPartnerTiming(undefined)
        else if (typeof ms === 'number' && Number.isFinite(ms) && ms >= 0 && ms <= 2000)
          setPartnerTiming({ peer: partner, lead, turn, ms })
        return
      }
      if (message.event !== 'audio-clock') {
        receiveVoice.current(message)
        return
      }
      const { position, duration, playing, turn: currentTurn, sentAt } = message.data
      if (!lead || message.sender !== lead || currentTurn !== turn || typeof playing !== 'boolean' ||
        typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0 || duration > 864000 ||
        typeof position !== 'number' || !Number.isFinite(position) || position < 0 || position > duration + 1) return
      const seekVersion = message.data.seekVersion ?? latest.current.music.cue?.seekVersion ?? 0
      if (typeof seekVersion !== 'number' || !Number.isSafeInteger(seekVersion) || seekVersion < 0) return
      const age = musicTransitSeconds(sentAt, clockNow(), latest.current.signalingClock(lead)) * 1000
      const delay = message.data.backingMs
      const backingMs = typeof delay === 'number' && Number.isFinite(delay) ? Math.min(1000, Math.max(0, delay)) : 0
      clock.current = { lead, turn, backingMs, seekVersion, position, duration, playing, at: performance.now() - age }
      latest.current.reportPosition({ stage: k.id, lead, turn, seekVersion, position })
      syncBacking.current?.()
    }
    return () => { receive.current = null }
  }, [receive, k.id, lead, partner, singing, turn])
  useEffect(() => {
    let anchor = new PlaybackAnchor()
    let previousPlayer: MusicVideoPlayer | null = null
    let previousPosition: { position: number; seekVersion: number } | undefined
    let lastReport: { state: number; seekVersion: number; duration: number } | undefined
    let nextReport = 0
    let nextAction = 0
    setBlocked(false)
    if (displayedTurn.current !== turn) {
      displayedTurn.current = turn
      setView({ title: '', duration: 0, position: 0 })
    }
    function tick(userGesture = false) {
      const { music: current, online, act, transit, reportPosition } = latest.current
      const cue = current.cue
      if (!cue) return
      const now = performance.now()
      const seekVersion = cue.seekVersion ?? 0
      if (!master) {
        const sample = clock.current
        if (sample?.turn === turn) {
          // Inbound transit already includes measured jitter-buffer residence.
          const playoutMs = (transit ?? 150) + sample.backingMs +
            readStageTiming().outputMs + Math.min(2000, Math.max(0, latest.current.differenceMs))
          const elapsed = sample.playing ? (Math.min(3300, now - sample.at) - playoutMs) / 1000 : 0
          const title = current.karaoke?.current?.title ?? ''
          const followingLead = sample.lead === lead && sample.seekVersion === seekVersion
          const target = followingLead ? sample.position + elapsed : cue.position
          const position = Math.max(0, Math.min(sample.duration, target))
          setView(previous => previous.title === title && previous.duration === sample.duration && previous.position === position
            ? previous : { title, duration: sample.duration, position })
        }
        return
      }

      const player = backingPlayer.current
      if (!player || player.getVideoData().video_id !== cue.id) return
      if (player !== previousPlayer) {
        previousPlayer = player
        anchor = new PlaybackAnchor()
        lastReport = undefined
      }
      const duration = player.getDuration()
      if (duration <= 0) return
      const align = anchor.pending(cue.id, seekVersion)
      if (align) {
        const resumePosition = previousPosition?.seekVersion === seekVersion && cue.playing ? previousPosition.position : undefined
        const target = Math.min(duration, resumePosition ?? musicPosition(cue, Date.now()))
        anchor.applied(cue.id, seekVersion)
        if (Math.abs(player.getCurrentTime() - target) > 0.05) player.seekTo(target, true)
        nextAction = 0
      }
      const position = player.getCurrentTime(), state = player.getPlayerState()
      setBackingBuffering(state === 3 && cue.playing)
      previousPosition = { position, seekVersion }
      reportPosition({ stage: k.id, lead: peer, turn, seekVersion, position })
      const { title } = player.getVideoData()
      setView(previous => previous.title === title && previous.duration === duration && previous.position === position
        ? previous : { title, duration, position })
      if (online && (now >= nextReport || !lastReport || lastReport.state !== state ||
        lastReport.seekVersion !== seekVersion || lastReport.duration !== duration)) {
        nextReport = now + 1500
        lastReport = { state, seekVersion, duration }
        signal('audio-clock', { turn, seekVersion, position, duration, playing: state === 1, backingMs: readStageTiming().backingMs, sentAt: clockNow() })
      }
      if (current.karaoke?.loadingTrack) {
        if (online && (state === 0 || player.isReady?.()) && now >= nextAction) {
          nextAction = now + 1500
          void act({ action: 'audio-ready', turn, seekVersion })
        }
        return
      }
      if (!participating.current || (latest.current.blocked && !userGesture)) return
      if (cue.playing && (state === 0 || (state === 2 && position >= duration))) {
        if (online && now >= nextAction) {
          nextAction = now + 1500
          void act({ action: 'audio-ended', turn, seekVersion })
        }
        return
      }
      if (cue.playing && state !== 1 && state !== 3) player.playVideo()
      else if (!cue.playing && (state === 1 || state === 3)) player.pauseVideo()
    }
    syncBacking.current = tick
    tick()
    const timer = window.setInterval(() => tick(), 200)
    return () => { syncBacking.current = null; window.clearInterval(timer) }
  }, [k.id, lead, master, peer, turn, signal, readStageTiming])
  const title = song?.title
  const artist = song?.artist
  useEffect(() => {
    if (!title || !navigator.mediaSession || typeof MediaMetadata === 'undefined') return
    const session = navigator.mediaSession
    session.metadata = new MediaMetadata({ title, artist })
    return () => { session.metadata = null; session.playbackState = 'none' }
  }, [title, artist])
  const playing = Boolean(cue?.playing)
  const seekVersion = cue?.seekVersion
  useEffect(() => { syncBacking.current?.() }, [playing, seekVersion, k.loadingTrack, online])
  useEffect(() => {
    if (title && navigator.mediaSession) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'
  }, [title, playing])
  function configure<K extends keyof VocalSettings>(key: K, value: VocalSettings[K]) { setSettings(s => ({ ...s, [key]: value })) }
  function setStrength(value: number) {
    if (value > 0) lastStrength.current = value
    configure('strength', value)
  }
  async function action(data: Record<string, unknown>) {
    const ok = await act(data)
    setStatus(ok ? '' : 'Could not send the stage change. Try again.')
    return ok
  }
  function enable() {
    participating.current = true
    setBlocked(false)
    voice.join()
    void voice.unlock()
    syncBacking.current?.(true)
  }
  async function add(id: string, credits: LyricsQuery, source: { audioUrl: string } | { library: true; hasArtwork?: true }) {
    if (!online) return 'The room is reconnecting. Try again shortly.'
    if (k.songs.length >= 20 || k.songs.some(song => song.id === id)) return 'The queue is full or already contains this song.'
    return await action({ action: 'add', id, ...credits, ...source }) ? null : 'Could not add this song.'
  }
  async function advance(selection?: Song) {
    enable()
    if (await action({ action: 'next', turn, ...(selection && { selection }) })) setPanel('stage')
  }

  function togglePlayback() {
    if (!cue || !lead || !online || k.loadingTrack) return
    const wasParticipating = participating.current
    participating.current = true
    voice.join()
    void voice.unlock()
    const player = backingPlayer.current
    const localPosition = wasParticipating && player?.getVideoData().video_id === cue.id && player.getDuration() > 0
      ? player.getCurrentTime() : undefined
    const replay = !cue.playing && (player?.getPlayerState() === 0 || (view.duration > 0 && view.position >= view.duration))
    const position = replay ? 0 : localPosition ?? (view.duration > 0 ? view.position : musicPosition(cue, Date.now()))
    if (host && !cue.playing) {
      setBlocked(false)
      if (replay) player?.seekTo(0, true)
      player?.playVideo()
    }
    void action({ action: 'transport', turn, position, playing: !cue.playing, seek: replay })
  }

  function seek(position: number) {
    if (cue) void action({ action: 'transport', turn, position, playing: cue.playing, seek: true })
  }

  const loading = Boolean(lead && (k.loadingTrack || (master && backingBuffering && cue?.playing)) &&
    (!master || (!backingFailed && !blocked)))

  const allowSeek = Boolean(canControl && online && cue && !k.loadingTrack && view.duration > 0)
  function changeSeat() {
    if (!singing && !waiting) enable()
    void action({ action: singing || waiting ? 'leave' : 'join', name })
  }
  function toggleMic() {
    if (!voice.joined || !participating.current) enable()
    voice.toggleOpenMic()
  }
  const seatButton = <button className={!singing && !waiting ? 'karaoke-primary' : undefined} disabled={!online}
    onClick={changeSeat}>{singing ? 'Leave stage' : waiting ? 'Leave singer queue' :
      k.singers.length < (k.duet ? 2 : 1) ? 'Take the stage' : 'Join singer queue'}</button>
  const micButton = singing && <button disabled={!online || voice.requesting} aria-pressed={voice.openMic}
    aria-label={voice.openMic ? 'Mute microphone' : 'Enable microphone'} onClick={toggleMic}><Mic2 size={15} />
    {voice.requesting ? 'Connecting…' : voice.openMic ? 'Mic on' : 'Mic off'}</button>
  const audioButton = (!voice.joined || voice.audioBlocked || blocked) &&
    <button disabled={!online} onClick={enable}>{phone ? 'Enable audio' : 'Enable karaoke audio'}</button>
  const tabs = [['stage', 'Stage'], ['songs', 'Add songs'], ['mix', 'My mix']] as const
  const seatsFull = k.singers.length >= (k.duet ? 2 : 1)
  const openActions = <div className="karaoke-actions">
    {(!phone || waiting || (!singing && seatsFull)) && seatButton}
    {audioButton}{micButton}
    {canControl && k.songs.length > 0 && <button disabled={!online} onClick={() => void advance()}>Start song</button>}
    <button className="karaoke-outline" onClick={() => setPanel('songs')}><Plus size={16} /> Add backing track</button>
  </div>
  const seating = <div className="karaoke-switch" role="group" aria-label="Microphone seating">{['Solo', 'Duet'].map((label, i) =>
        <button key={label} disabled={!host || !online} aria-pressed={k.duet === Boolean(i)}
          onClick={() => { if (k.duet !== Boolean(i)) void action({ action: 'duet' }) }}>{label}</button>)}</div>
  return <section data-phone={phone || undefined} ref={stageRoot} className="karaoke-stage" data-view={panel} data-performance={song ? 'active' : 'open'}
    aria-label="Karaoke stage" tabIndex={-1} onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.repeat ||
        (event.target as HTMLElement).closest('input,textarea,button,select,summary,a,[contenteditable=true]')) return
      if (event.code === 'Space' && canControl && online && cue && lead && !k.loadingTrack) {
        event.preventDefault()
        togglePlayback()
      } else if (event.key.toLowerCase() === 'm' && singing && online && !voice.requesting) toggleMic()
    }}>
    <div className="karaoke-toolbar">
      <div className="karaoke-switch" role="tablist" aria-label="Karaoke views">
        {tabs.map(([id, label], index) => <button key={id} ref={id === 'songs' ? addSongs : undefined}
          id={'karaoke-tab-' + id} role="tab" aria-selected={panel === id} aria-controls={'karaoke-panel-' + id}
          tabIndex={panel === id ? 0 : -1} onClick={() => setPanel(id)} onKeyDown={event => {
            const next = event.key === 'ArrowRight' ? (index + 1) % tabs.length : event.key === 'ArrowLeft' ? (index + 2) % tabs.length :
              event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
            if (next < 0) return
            event.preventDefault()
            setPanel(tabs[next]![0])
            stageRoot.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
          }}>{label}</button>)}
      </div>
      {!phone && seating}
      {host && <button className="karaoke-end" onClick={end}>{phone ? 'End' : 'End karaoke'}</button>}
    </div>
    <div className="karaoke-panel karaoke-performance" role="tabpanel" id="karaoke-panel-stage" aria-labelledby="karaoke-tab-stage"
      tabIndex={0} hidden={panel !== 'stage'}>
      {song && credits ? <KaraokeLyrics key={turn} id={song.id} position={view.position} credits={credits} duration={view.duration} host={host}
        visible={panel === 'stage'} onSeek={allowSeek ? seek : undefined} embedded={null}
        text={music.lyrics?.id === song.id ? music.lyrics.text : undefined} share={(text, automatic) => shareLyrics(song.id, text, automatic)} /> : <div className="karaoke-invitation">
        <p className="karaoke-eyebrow"><i />{lead ? 'On stage · Ready' : phone ? 'Open stage' : 'Open stage · Ready'}</p>
        <h2>{lead ? <>Ready to <em>sing?</em></> : <>The stage is <em>open.</em></>}</h2>
        <p><Headphones size={17} /> {phone ? 'Wear headphones before taking the stage' : 'Wear headphones to keep the backing track out of your mic.'}</p>
        {!phone && openActions}
      </div>}
      {phone && !song && <div className="karaoke-seat-heading"><span>Microphone seats</span>{seating}</div>}
      {panel === 'stage' && <MicSeats readLevel={voice.readPlayoutLevel} online={online} phone={phone} peer={peer} micOn={voice.openMic} performing={Boolean(song)} duet={k.duet} singers={k.singers} viewers={viewers} readings={readings}
        canJoin={online && !singing && !waiting} join={changeSeat} />}
      {phone && song && host && <details className="karaoke-seating-options"><summary>Microphone seating</summary>{seating}</details>}
      {phone && !song && openActions}
      {k.waiting.length > 0 && <p className="karaoke-waiting">Up next · {k.waiting.map(s => s.name).join(' · ')}</p>}
    </div>
    {queueTarget && createPortal(<section className="karaoke-lineup" aria-label="Karaoke song queue">
      {k.current && <div className="karaoke-now-playing">
        <small className={loading ? 'music-loading-status' : undefined}>{loading ? <><LoadingAudioIcon size={14} /> Loading song</>
          : k.loadingTrack ? 'Waiting for audio' : cue?.playing ? 'Now playing' : 'Paused'}</small>
        <strong>{view.title || k.current.title}</strong>
      </div>}
      {k.songs.length ? <ol className="queue-list">{k.songs.map(song => <li key={song.id}>
        <span className="queue-thumb queue-media-icon"><Music2 size={16} aria-hidden="true" /></span>
        <div className="queue-info"><strong>{song.title}</strong>{song.artist && <small>{song.artist}</small>}</div>
      </li>)}</ol> : <p className="social-empty">{k.current ? 'No songs up next.' : 'Your song queue is empty.'}</p>}
      <div className="karaoke-queue-actions">
        <button type="button" className="button button-outline" onClick={() => {
          setPanel('songs')
          addSongs.current?.focus()
        }}>Add songs</button>
        {canControl && Boolean(k.current || k.songs.length) && <button type="button" className="button button-primary" disabled={!online}
          onClick={() => void advance()}>{k.current ? k.songs.length ? 'Play next' : 'Finish song' : 'Start song'}</button>}
      </div>
    </section>, queueTarget)}
    <div className="karaoke-panel karaoke-add-songs" role="tabpanel" id="karaoke-panel-songs" aria-labelledby="karaoke-tab-songs" hidden={panel !== 'songs'}>
      <KaraokeSongs phone={phone} active={panel === 'songs'} host={host} online={online} songs={k.songs} add={add} currentId={song?.id} singNow={canControl ? advance : undefined} start={!song && canControl && k.songs.length > 0 ? advance : undefined} />
    </div>
    <section className="karaoke-panel karaoke-mix-panel" role="tabpanel" id="karaoke-panel-mix" aria-labelledby="karaoke-tab-mix" hidden={panel !== 'mix'}>
      <KaraokeMix readLevel={voice.readPlayoutLevel} phone={phone} channels={k.singers.flatMap((singer, i) => singer.peer === peer ? [] : [{
        label: i === 0 ? 'Lead + backing' : 'Duet vocal', name: singer.name,
        avatar: viewers.find(v => v.peers.includes(singer.peer))?.avatar,
        value: monitorLevels[singer.peer] ?? 100,
        change: (level: number) => setMonitorLevels(previous => ({ ...previous, [singer.peer]: level })),
      }])} automatic={automatic} setAutomatic={setAutomatic} master={master} singing={singing} online={online}
        backing={backing} vocals={vocals} setMusicVolume={setMusicVolume} setVocalVolume={setVocalVolume}
        transit={transit} settings={settings} configure={configure} setStrength={setStrength} previousStrength={lastStrength.current}
        microphones={microphones} inputDeviceId={inputDeviceId} setInputDeviceId={setInputDeviceId}
        deviceLocked={voice.requesting || voice.openMic} songKey={k.root} setSongKey={root => void action({ action: 'root', root })}
        atDefaults={automatic && !Object.keys(monitorLevels).length && musicVolume === 100 && vocalVolume === 100 && settings === drySettings}
        reset={() => { setMonitorLevels({}); setAutomatic(true); setMusicVolume(100); setVocalVolume(100); setSettings(drySettings); lastStrength.current = .3 }} />
    </section>
    {song && master && voice.joined && <BackingTrack key={turn + ':' + backingConnection} song={song} volume={backing / 100}
        connect={voice.connectBacking} setVolume={voice.setBackingVolume} playerRef={backingPlayer} onUpdate={updateBacking} onBlocked={() => setBlocked(true)}
        onLoadErrorChange={setBackingFailed}
        onEmbeddedLyrics={text => {
          if (host) shareLyrics(song.id, text, true)
          else signal('audio-lyrics', { turn, id: song.id, text })
        }} />}
    {voice.participants.some(p => p.status === 'failed') && <button className="karaoke-reconnect" disabled={!online} onClick={() => {
      setBackingConnection(previous => previous + 1)
      voice.leave()
      voice.join()
    }}>Reconnect vocals</button>}
    {voice.transmitting && voice.micNotice === 'bluetooth' && <p role="status">Your Bluetooth headset microphone can reduce music and vocal quality. Choose a built-in or wired microphone for clearer audio.</p>}
    {(status || voice.error) && <p role="alert">{status || voice.error}</p>}

    {song && phone && panel !== 'stage' ? panel === 'songs' && <button className="karaoke-song-status" onClick={() => setPanel('stage')}>
      <Music2 size={14} /><strong>{credits?.title || song.title}</strong><span>· {loading ? 'Loading' : cue?.playing ? 'Playing' : 'Ready on stage'}</span>
    </button> : song ? <div className="karaoke-player">
      <RoomMusicPlayer label="Karaoke playback" title={view.title || song.title}
        subtitle={!lead ? 'Take the stage to play this song' : k.loadingTrack ? 'Waiting for the lead singer’s audio…' : song.artist || (song.library ? 'Shared library' : 'Audio link')}
        artwork={<TrackArtwork id={song.id} available={song.hasArtwork} />}
        position={view.position} duration={view.duration} formatTime={formatTrackTime} playing={Boolean(cue?.playing)} loading={loading}
        onToggle={canControl ? togglePlayback : undefined} toggleDisabled={!lead || !online || Boolean(k.loadingTrack)}
        onSeek={allowSeek ? seek : undefined}
        beforePlay={<button type="button" title="Restart song" aria-label="Restart song" disabled={!allowSeek} onClick={() => seek(0)}><SkipBack size={17} /></button>}
        actions={<>{audioButton}{micButton}{!phone && seatButton}<div className="karaoke-quick-mix">
          <button onClick={() => setPanel('mix')}>{phone ? 'Mix · ' + (automatic ? 'Auto' : 'Manual') : 'My mix'}</button>
          <input type="range" min={0} max={150} aria-label="Stage audio" aria-valuetext={vocals + '%'} value={vocals}
            onChange={event => { if (automatic) setMusicVolume(backing); setAutomatic(false); setVocalVolume(Number(event.target.value)) }} />
        </div>{phone && seatButton}</>}
        afterPlay={canControl && k.songs.length > 0 && <button type="button" title="Play next song" aria-label="Play next song"
          disabled={!online} onClick={() => void advance()}><SkipForward size={18} aria-hidden="true" /></button>} />
    </div> : (!phone || panel === 'stage') && <p className="karaoke-status-strip">{k.songs.length ? k.songs.length + ' queued · ' + k.songs[0]!.title : 'No backing track selected'}</p>}
  </section>
}
