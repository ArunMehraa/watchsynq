import { LoadingStatus } from '../LoadingView'
import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { CircleAlert, ExternalLink, FileVideo, HardDrive, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react'
import {
  clockNow, HEARTBEAT_MS,
  projectedTime, type Playback, type PlaybackCommand, type PlaybackEvent, type Snapshot,
} from './playback'
import { PlaybackAnchor, followVideo, iframeClockJump } from './playbackContinuity'
import { defaultYouTubeVolume, useVideoVolume, useYouTubeVolume } from './useVideoVolume'
import { isRoomShortcut } from './roomShortcuts'
import { useUniversalPlayer } from './useUniversalPlayer'
import { StagePreviewControls } from './StagePreviewControls'
import { StagePrompt } from './StagePrompt'
import { MediaTimeline } from './MediaTimeline'
import { sourceKey, sourceLink, type MediaSource } from './mediaSource'
import { stageStyle, type StageEffects, type SubtitleTrack } from './stageEffects'
import type { PlaybackPosition } from './playbackResume'
import type { Quality, UniversalPlayerController } from './playerController'

type ScreenProps = {
  mobileWatch?: boolean
  videoTitle?: string
  watchCinema?: boolean
  effects: StageEffects
  track: SubtitleTrack | null
  suspended: boolean
  restorePreview?: () => void
  closePreview: () => void
  closingPreview: boolean
  roomControls?: ReactNode
  searchAgain?: () => void
  recoveringEmbed?: boolean
  onEmbedUnavailable?: (message: string) => void
  fullscreen: boolean
  tvMode: boolean
  ducking: number
  source: MediaSource
  file: File | null
  localUrl?: string | null
  localFilePrompt?: ReactNode
  chooseLocalFile: () => void
  choosingLocalFile: boolean
  anchorRequest: number
  host: boolean
  connected: boolean
  remote: Snapshot | null
  publish: (event: PlaybackEvent, state: Playback) => void
  updateTime: (time: number | null) => void
  onEnd: () => void
  onStarted: () => void
  seekRequest: { position: number } | null
  resumePosition?: PlaybackPosition
  playerCommand: RefObject<(command: PlaybackCommand, value?: number) => void>
  sendCommand?: (command: PlaybackCommand, value?: number) => void
  autoPlay: boolean
}

function playerTime(player: UniversalPlayerController) {
  const time = player.getCurrentTime()
  return Number.isFinite(time) && time > 0 ? time : 0
}

export function formatTime(seconds: number) {
  const whole = Math.floor(seconds)
  const hours = Math.floor(whole / 3600)
  const minutes = Math.floor(whole / 60) % 60
  const rest = String(whole % 60).padStart(2, '0')
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

export function PlaybackScreen({ mobileWatch, videoTitle, watchCinema, source, file, localUrl, effects, track, suspended, restorePreview, closePreview, closingPreview, roomControls, searchAgain, recoveringEmbed, onEmbedUnavailable, fullscreen, tvMode, ducking, anchorRequest, host, connected, remote, publish, updateTime, onEnd, onStarted, seekRequest, resumePosition, playerCommand, sendCommand, autoPlay, localFilePrompt, chooseLocalFile, choosingLocalFile }: ScreenProps) {
  const previewTouch = useRef<number | undefined>(undefined)
  const minimized = Boolean(restorePreview)
  const key = sourceKey(source)
  const link = sourceLink(source)
  const native = source.kind === 'local' || source.kind === 'direct' || source.kind === 'hls'
  const live = source.kind === 'twitch'
  const youtube = source.kind === 'youtube'
  const [playing, setPlaying] = useState(false)
  const [ended, setEnded] = useState(false)
  const [muted, setMuted] = useState(false)
  const [youtubeVolume, setYouTubeVolume] = useYouTubeVolume()
  const [nativeVolume, setNativeVolume] = useState<number>()
  const adjustableNative = native && watchCinema
  const volume = youtube ? youtubeVolume : nativeVolume ?? 1
  const volumeMuted = muted || ((youtube || adjustableNative) && volume === 0)
  const [needsGesture, setNeedsGesture] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [rate, setRate] = useState(1)
  const [rates, setRates] = useState([1])
  const [qualities, setQualities] = useState<Quality[]>([])
  const [quality, setQuality] = useState('')
  const desiredPlay = useRef(false)
  const anchor = useRef(new PlaybackAnchor())
  const attemptedPlayAt = useRef(-Infinity)
  const [scrubbing, setScrubbing] = useState<number | null>(null)
  const iframeClock = useRef<{ time: number; at: number } | null>(null)
  const lastHostState = useRef<boolean | null>(null)
  const lastHostRate = useRef(1)
  const isRemoteUpdate = useRef(false)
  const autoplayBlocked = useRef(false)
  const pausedInBackground = useRef(false)
  const pendingSeek = useRef<{ previousTime: number; target: number; until: number } | null>(null)
  const programmedSeek = useRef<number | null>(null)
  const received = useRef<Snapshot | null>(null)
  const pendingResume = useRef(resumePosition)
  const wasHost = useRef(host)

  const report = useCallback((event: PlaybackEvent, player: UniversalPlayerController) => {
    if (!host || (!connected && event !== 'SEEK') || pendingResume.current || isRemoteUpdate.current) return
    publish(event, {
      source, playing: desiredPlay.current, time: pendingSeek.current?.target ?? playerTime(player),
      rate: player.getPlaybackRate() || 1,
    })
  }, [host, connected, publish, source])

  const applyRemote = useCallback((player: UniversalPlayerController, snapshot: Snapshot, allowPlay = false) => {
    if (host || sourceKey(snapshot.source) !== key || isRemoteUpdate.current) return
    isRemoteUpdate.current = true
    try {
      const now = clockNow()
      const duration = player.getDuration()
      const target = projectedTime(snapshot, now, duration)
      const canStart = allowPlay || (!autoplayBlocked.current && now - attemptedPlayAt.current > 750)
      desiredPlay.current = snapshot.playing
      if (followVideo(player, anchor.current, snapshot, target, canStart)) attemptedPlayAt.current = now
    } finally {
      isRemoteUpdate.current = false
    }
  }, [host, key])

  const { mount, playerRef, ready, error, retry } = useUniversalPlayer(source, file, !fullscreen && !minimized && !watchCinema, {
    ready: player => {
      pausedInBackground.current = false
      if (host && autoPlay && connected && !suspended) player.play()
      anchor.current = new PlaybackAnchor()
      iframeClock.current = null
      if (!host && received.current) applyRemote(player, received.current)
    },
    state: state => {
      const player = playerRef.current
      if (!player) return
      if (state === 'playing') {
        pausedInBackground.current = false
        autoplayBlocked.current = false
        setNeedsGesture(false)
      }
      if (state === 'ended') {
        setEnded(true)
      } else if (state === 'playing' || state === 'buffering') {
        setEnded(false)
      }
      setPlaying(state === 'playing' || state === 'buffering')
      if (native && state === 'paused' && document.hidden && desiredPlay.current && !suspended) {
        pausedInBackground.current = true
        return
      }
      if (host && !pendingResume.current && ['playing', 'paused', 'ended'].includes(state)) {
        if (state === 'playing') onStarted()
        const active = state === 'playing'
        desiredPlay.current = active
        if (lastHostState.current !== active) {
          lastHostState.current = active
          report(active ? 'PLAY' : 'PAUSE', player)
        }
        if (state === 'ended' && connected) onEnd()
      } else if (!host) {
        const snapshot = received.current
        if (!snapshot && state === 'playing') player.pause()
        if (snapshot && ((!snapshot.playing && state === 'playing') || (snapshot.playing && state === 'paused'))) {
          applyRemote(player, snapshot)
        }
      }
    },
    rate: () => {
      const player = playerRef.current
      if (!player || !host) return
      const actual = player.getPlaybackRate()
      if (lastHostRate.current === actual) return
      lastHostRate.current = actual
      report('PLAYBACK_RATE', player)
    },
    seeked: () => {
      const player = playerRef.current
      if (!player || !host) return
      const target = programmedSeek.current
      programmedSeek.current = null
      if (target !== null && Math.abs(target - playerTime(player)) < 1) return
      pendingSeek.current = null
      report('SEEK', player)
    },
    failed: (message, reason) => {
      updateTime(null)
      if (reason === 'embed-unavailable') onEmbedUnavailable?.(message)
    },
    blocked: () => {
      autoplayBlocked.current = true
      setNeedsGesture(true)
    },
  }, localUrl, mobileWatch)

  useEffect(() => {
    const resume = () => {
      if (document.hidden || !pausedInBackground.current) return
      pausedInBackground.current = false
      const player = playerRef.current
      if (!ready || suspended || !player || !desiredPlay.current || player.getState() !== 'paused') return
      if (host) player.play()
      else if (received.current?.playing) applyRemote(player, received.current)
    }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('pageshow', resume)
    return () => {
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('pageshow', resume)
    }
  }, [applyRemote, host, playerRef, ready, suspended])

  useEffect(() => {
    if (wasHost.current !== host) {
      wasHost.current = host
      lastHostState.current = null
      const snapshot = remote ?? received.current
      pendingResume.current = host && snapshot && sourceKey(snapshot.source) === key
        ? { time: projectedTime(snapshot, clockNow(), 0), playing: snapshot.playing, rate: snapshot.rate }
        : undefined
    }
    const player = playerRef.current
    const checkpoint = pendingResume.current
    if (!host || !connected || !ready || !player || !checkpoint || suspended) return
    pendingResume.current = undefined
    const duration = player.getDuration()
    const canSeek = !live && !player.live
    const target = canSeek && Number.isFinite(duration) && duration > 0
      ? Math.min(checkpoint.time, duration)
      : checkpoint.time
    if (canSeek && target > 0) {
      pendingSeek.current = { previousTime: playerTime(player), target, until: performance.now() + 1_000 }
      programmedSeek.current = target
      player.seekTo(target)
    }
    if (player.continuousRate || player.getPlaybackRates().includes(checkpoint.rate)) {
      player.setPlaybackRate(checkpoint.rate)
    }
    desiredPlay.current = checkpoint.playing && !(canSeek && duration > 0 && target >= duration)
    if (desiredPlay.current) player.play()
    else if (canSeek && target > 0) player.pause()
    report('HEARTBEAT', player)
  }, [host, key, connected, ready, playerRef, suspended, live, report, remote])

  useEffect(() => {
    if (!suspended) return
    const player = playerRef.current
    if (!host || !player) return
    const state = player.getState()
    desiredPlay.current = false
    if (state === 'playing' || state === 'buffering') player.pause()
  }, [suspended, host, playerRef, ready])
  useEffect(() => {
    const player = playerRef.current
    if (ready && host && connected && autoPlay && !suspended && player?.getState() === 'paused') player.play()
  }, [autoPlay, connected, host, playerRef, ready, suspended])
  useVideoVolume(playerRef, ready, Boolean(suspended || volumeMuted), ducking, youtube ? youtubeVolume : adjustableNative ? nativeVolume : undefined)

  useEffect(() => {
    received.current = remote
    const player = playerRef.current
    if (!remote || !player || host) return
    applyRemote(player, remote)
  }, [remote, host, playerRef, applyRemote])

  useEffect(() => {
    if (!ready) return
    const sample = () => {
      const player = playerRef.current
      if (!player) return
      const now = performance.now()
      const position = playerTime(player)
      const actualRate = player.getPlaybackRate() || 1
      const actualDuration = player.getDuration()
      const seekable = !player.live && Number.isFinite(actualDuration) && actualDuration > 0
      const waitingForSeek = pendingSeek.current
      setTime(position)
      updateTime(seekable ? position : null)
      setDuration(seekable ? actualDuration : 0)
      setRate(actualRate)
      const levels = player.getQualities?.() ?? []
      setQualities(before => before.length === levels.length && before.every((item, index) =>
        item.id === levels[index]?.id && item.label === levels[index]?.label) ? before : levels)
      setRates(current => {
        const available = player.getPlaybackRates()
        return available.length && (current.length !== available.length || available.some((value, index) => value !== current[index]))
          ? available : current
      })

      if (waitingForSeek && (now >= waitingForSeek.until || Math.abs(position - waitingForSeek.previousTime) > 0.7)) {
        pendingSeek.current = null
      }
      if (host && youtube && seekable) {
        // YouTube's native seek bar has no seeked event.
        const last = iframeClock.current
        if (last && !waitingForSeek && iframeClockJump(last, position, now, actualRate)) report('SEEK', player)
        if (!last || position !== last.time || waitingForSeek) iframeClock.current = { time: position, at: now }
      }
      const snapshot = received.current
      if (!host && snapshot && anchor.current.pending(snapshot.sender, snapshot.seekVersion)) applyRemote(player, snapshot)

    }
    sample()
    const timer = window.setInterval(sample, 180)
    return () => window.clearInterval(timer)
  }, [ready, connected, host, live, youtube, playerRef, report, applyRemote, updateTime])

  useEffect(() => {
    if (!host || !connected) return
    function heartbeat() {
      if (pendingResume.current) return
      const player = playerRef.current
      if (ready && player && !pendingSeek.current) report('HEARTBEAT', player)
    }
    heartbeat()
    const timer = window.setInterval(heartbeat, HEARTBEAT_MS)
    return () => window.clearInterval(timer)
  }, [host, connected, ready, playerRef, report, anchorRequest])

  const seek = useCallback((position: number) => {
    const player = playerRef.current
    if (!host || !connected || !player || live || player.live) return
    const state = player.getState()
    pendingSeek.current = { previousTime: playerTime(player), target: position, until: performance.now() + 1_000 }
    programmedSeek.current = position
    player.seekTo(position)
    if (state !== 'playing' && state !== 'buffering') player.pause()
    setTime(position)
    updateTime(position)
    publish('SEEK', { source, time: position, playing: state === 'playing' || state === 'buffering', rate: player.getPlaybackRate() || 1 })
  }, [host, connected, live, playerRef, publish, source, updateTime])

  const handledRequest = useRef<typeof seekRequest>(null)
  useEffect(() => {
    if (ready && connected && seekRequest && handledRequest.current !== seekRequest) {
      handledRequest.current = seekRequest
      seek(seekRequest.position)
    }
  }, [ready, connected, seekRequest, seek])

  useEffect(() => {
    if (!host) return
    playerCommand.current = (command, value) => {
      const player = playerRef.current
      if (!player || !connected || suspended) return
      if (command === 'pause') {
        desiredPlay.current = false
        player.pause()
      } else if (command === 'play') {
        if (player.getState() === 'ended') seek(0)
        desiredPlay.current = true
        player.play()
      } else if (command === 'seek' && value !== undefined && value >= 0) {
        const duration = player.getDuration()
        if (Number.isFinite(duration) && duration > 0) seek(Math.min(duration, value))
      } else if (command === 'rate' && value !== undefined && value >= 0.25 && value <= 4 &&
        (player.continuousRate || player.getPlaybackRates().includes(value))) {
        player.setPlaybackRate(value)
      }
    }
    return () => { playerCommand.current = () => undefined }
  }, [host, playerCommand, playerRef, connected, suspended, seek])

  function seekFromControls(position: number) {
    if (sendCommand) sendCommand('seek', position)
    else seek(position)
  }

  function togglePlay() {
    if (sendCommand) {
      sendCommand(remote?.playing ? 'pause' : 'play')
      return
    }
    const player = playerRef.current
    if (!player) return
    if (host && connected && playing && !needsGesture) {
      desiredPlay.current = false
      player.pause()
    }
    else {
      autoplayBlocked.current = false
      setNeedsGesture(false)
      if (!host && remote?.playing) applyRemote(player, remote, true)
      else if (host && connected) {
        if (player.getState() === 'ended') seek(0)
        desiredPlay.current = true
        player.play()
      }
    }
  }

  function toggleMute() {
    const player = playerRef.current
    if (!player) return
    if (youtube && youtubeVolume === 0) setYouTubeVolume(defaultYouTubeVolume)
    if (adjustableNative && nativeVolume === 0) setNativeVolume(1)
    setMuted(!volumeMuted)
  }

  const roomPlaying = sendCommand ? Boolean(remote?.playing) : playing && !needsGesture
  const canTogglePlayback = host || sendCommand ? connected : needsGesture && Boolean(remote?.playing)
  const keyboardActions = useRef({ togglePlay, toggleMute })
  useEffect(() => { keyboardActions.current = { togglePlay, toggleMute } })
  useEffect(() => {
    if (!ready || suspended) return
    const handler = (event: KeyboardEvent) => {
      if (!isRoomShortcut(event)) return
      const remoteToggle = tvMode && (event.key === 'MediaPlayPause' || event.keyCode === 10252)
      const remotePlay = tvMode && (event.key === 'MediaPlay' || event.keyCode === 415)
      const remotePause = tvMode && (event.key === 'MediaPause' || event.keyCode === 19)
      if ((event.code === 'Space' || remoteToggle || remotePlay || remotePause) && canTogglePlayback) {
        if ((!remotePlay || !roomPlaying) && (!remotePause || roomPlaying)) keyboardActions.current.togglePlay()
      } else if (event.code === 'KeyM') keyboardActions.current.toggleMute()
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [ready, suspended, canTogglePlayback, tvMode, roomPlaying])

  useEffect(() => {
    if (!ready || suspended || !('mediaSession' in navigator)) return
    const session = navigator.mediaSession
    session.metadata = typeof MediaMetadata === 'undefined' ? null : new MediaMetadata({ title: 'Synq watch room' })
    const actions: MediaSessionAction[] = []
    if (host) {
      for (const action of ['play', 'pause'] as const) {
        try {
          session.setActionHandler(action, () => {
            const player = playerRef.current
            if (!player) return
            desiredPlay.current = action === 'play'
            if (action === 'play') player.play()
            else player.pause()
          })
          actions.push(action)
        } catch { /* Media Session controls vary by browser. */ }
      }
    }
    return () => {
      for (const action of actions) session.setActionHandler(action, null)
      session.metadata = null
      session.playbackState = 'none'
    }
  }, [ready, suspended, host, playerRef])

  useEffect(() => {
    if (ready && !suspended && !youtube && navigator.mediaSession) {
      navigator.mediaSession.playbackState = playing ? 'playing' : 'paused'
    }
  }, [ready, suspended, youtube, playing])

  const captionTime = time - effects.captionOffset
  const caption = effects.captions && track?.source === key
    ? track.cues.filter(cue => captionTime >= cue.start && captionTime < cue.end).map(cue => cue.text).join('\n')
    : ''
  const captionElement = caption && <p className={`shared-caption${native ? ' caption-overlay' : ''}`}
    style={{ fontSize: effects.captionSize }}>{caption}</p>

  const missingLocalSource = source.kind === 'local' && !file && !localUrl ? source : null
  const clickToToggle = !(mobileWatch && fullscreen) && (fullscreen || watchCinema) && !minimized && native && ready && canTogglePlayback

  return (
    <div onTouchStart={minimized && mobileWatch ? event => { previewTouch.current = event.touches[0]?.clientY } : undefined}
      onTouchEnd={minimized && mobileWatch ? event => {
        const start = previewTouch.current
        const end = event.changedTouches[0]?.clientY
        previewTouch.current = undefined
        if (start !== undefined && end !== undefined && start - end > 40) restorePreview?.()
      } : undefined}
      className={`screen-shell${effects.oled ? ' oled-screen' : ''}`}>
      {minimized && mobileWatch && <progress className="watch-mini-progress" aria-label="Playback progress" value={time} max={duration || 1}/>}
      <div className={`watch-screen${missingLocalSource ? ' local-file-stage' : ''}`}
        onClick={clickToToggle ? togglePlay : undefined}>
        <div className="player-mount" ref={mount} hidden={Boolean(error)}
          style={native ? stageStyle(effects) : undefined} />
        {native && !error && captionElement}
        {error && minimized && <p className="preview-error" role="status">Video unavailable</p>}
        {error && !minimized && !recoveringEmbed && <StagePrompt icon={CircleAlert} title="Video unavailable" description={error} role="alert">
          {link && <a className="button button-outline" href={link} target="_blank" rel="noreferrer">
            <ExternalLink size={15} aria-hidden="true" /> {youtube ? 'Open in YouTube' : 'Open source'}
          </a>}
          {youtube && searchAgain && <button type="button" className="button button-primary" onClick={searchAgain}>
            Back to video search
          </button>}
          <button className="button button-outline" onClick={() => {
            autoplayBlocked.current = false
            setNeedsGesture(false)
            retry()
          }}><RotateCcw size={15} aria-hidden="true" /> Retry player</button>
        </StagePrompt>}
        {!error && missingLocalSource && (localFilePrompt ?? <StagePrompt icon={HardDrive} title="Load the room’s video"
          description={host ? 'Choose this file or select a different video for the room.' : 'Choose the matching file from your device to join playback.'}>
          <span className="stage-filename" title={missingLocalSource.name}><FileVideo size={15} aria-hidden="true" /><span>{missingLocalSource.name}</span></span>
          <button type="button" className="button button-primary" onClick={chooseLocalFile} disabled={choosingLocalFile}>
            {choosingLocalFile ? 'Checking file…' : 'Choose file'}
          </button>
        </StagePrompt>)}
      </div>
      {!native && !error && captionElement}
      {!ready && !error && !missingLocalSource && <LoadingStatus className="screen-loading">Loading player…</LoadingStatus>}
      {restorePreview && mobileWatch && <button className="watch-mini-info" onClick={restorePreview}><strong>{videoTitle}</strong><small>{roomPlaying ? 'Playing' : 'Paused'} · {formatTime(time)} · {connected ? 'Synced' : 'Connecting'}</small></button>}
      {restorePreview ? <StagePreviewControls onRestore={restorePreview} onClose={host && !mobileWatch ? closePreview : undefined} closing={closingPreview} playback={host || sendCommand ? {
        playing: roomPlaying,
        disabled: !ready || !canTogglePlayback || Boolean(error) || Boolean(missingLocalSource),
        toggle: togglePlay,
      } : undefined} /> : !error && !missingLocalSource && !(youtube && fullscreen && !mobileWatch && !tvMode && !sendCommand) && <div className="transport playback-transport" role="group" aria-label="Video playback controls">
        {(!youtube || watchCinema || sendCommand) && !live &&
          <MediaTimeline position={scrubbing ?? time} duration={duration} formatTime={formatTime} seek={host || sendCommand ? {
            'aria-label': 'Video position',
            step: 0.1,
            disabled: !ready || !connected,
            onKeyDown: event => {
              const left = event.key === 'ArrowLeft' || event.keyCode === 37
              const right = event.key === 'ArrowRight' || event.keyCode === 39
              if (!tvMode || (!left && !right) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
              event.preventDefault()
              if (event.repeat) return
              const player = playerRef.current
              const position = player ? playerTime(player) : Number(event.currentTarget.value)
              seekFromControls(Math.max(0, Math.min(duration, position + (left ? -10 : 10))))
            },
            onPointerDown: event => setScrubbing(Number(event.currentTarget.value)),
            onChange: event => {
              const value = Number(event.currentTarget.value)
              if (scrubbing === null) seekFromControls(value)
              else setScrubbing(value)
            },
            onPointerUp: event => {
              seekFromControls(Number(event.currentTarget.value))
              setScrubbing(null)
            },
            onPointerCancel: () => setScrubbing(null),
          } : undefined} />}
        <div className="video-control-row">
          <div className="video-control-group">
            {(host || sendCommand) && <button type="button" className="icon-button video-play-toggle" data-tv-primary
              disabled={!ready || !canTogglePlayback} onClick={togglePlay}
              aria-label={roomPlaying ? 'Pause' : ended ? 'Replay video' : 'Play'}
              title={roomPlaying ? 'Pause' : ended ? 'Replay video' : 'Play'}>
              {roomPlaying ? <Pause size={18} fill="currentColor" /> : ended ? <RotateCcw size={17} /> : <Play size={18} fill="currentColor" />}
            </button>}
            {!host && needsGesture && remote?.playing &&
              <button type="button" className="button button-primary" data-tv-primary onClick={() => {
                const player = playerRef.current
                if (player) applyRemote(player, remote, true)
              }}>Resume synced playback</button>}
            {mobileWatch && fullscreen && (host || sendCommand) && !live && [-10,10].map(delta => <button key={delta} disabled={!ready || !connected} onClick={() => seekFromControls(Math.min(duration,Math.max(0,time+delta)))}>{delta > 0 ? '+' : ''}{delta}s</button>)}
            <button type="button" className="icon-button room-toggle" disabled={!ready} onClick={toggleMute}
              aria-pressed={volumeMuted} aria-label={volumeMuted ? 'Unmute' : 'Mute'} title={volumeMuted ? 'Unmute' : 'Mute'}>
              {volumeMuted ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
            {(youtube || adjustableNative) && <input type="range" className={youtube ? "media-range youtube-volume" : "media-range watch-volume"} aria-label={youtube ? "YouTube volume" : "Video volume"}
              min={0} max={100} step={1} value={volumeMuted ? 0 : Math.round(volume * 100)} disabled={!ready}
              onChange={event => { setMuted(false); (youtube ? setYouTubeVolume : setNativeVolume)(Number(event.target.value) / 100) }} />}
            {live && <span className="screen-time video-live">Live</span>}
          </div>
          <div className="video-control-group video-control-secondary">
            {(host || sendCommand) && !live && <select className="transport-rate" aria-label="Playback speed" title="Playback speed" value={rate}
              disabled={!ready || !connected} onChange={event => {
                const value = Number(event.target.value)
                if (sendCommand) sendCommand('rate', value)
                else playerRef.current?.setPlaybackRate(value)
              }}>
              {rates.map(value => <option key={value} value={value}>{value}×</option>)}
            </select>}
            {qualities.length > 0 && <select className="transport-rate" aria-label="Video quality" title="Video quality" value={quality}
              onChange={event => { setQuality(event.target.value); playerRef.current?.setQuality?.(event.target.value) }}>
              <option value="" disabled>Quality</option>
              {qualities.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>}
            {roomControls && <div className="player-view-actions playback-room-actions">{roomControls}</div>}
          </div>
        </div>
      </div>}
      {(error || missingLocalSource) && !restorePreview && roomControls &&
        <div className="transport playback-transport">{roomControls}</div>}
    </div>
  )
}
