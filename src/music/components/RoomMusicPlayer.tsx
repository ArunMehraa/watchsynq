import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { LoaderCircle, Pause, Play, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { MediaTimeline } from '../../room/MediaTimeline'
import './room-player.css'

export type RoomMusicPlayerProps = {
  label: string
  title: string
  subtitle?: string
  artwork?: ReactNode
  position: number
  duration: number
  formatTime: (seconds: number) => string
  playing: boolean
  loading?: boolean
  onToggle?: () => void
  toggleDisabled?: boolean
  controlLocked?: boolean
  onNext?: () => void
  onSeek?: (position: number) => void
  beforePlay?: ReactNode
  afterPlay?: ReactNode
  volume?: { level: number; change: (value: number) => void }
  actions?: ReactNode
  visual?: ReactNode
  expanded?: boolean
}

export function RoomMusicPlayer({
  label, title, subtitle, artwork, position, duration, formatTime, playing, loading, onToggle, onSeek, toggleDisabled, controlLocked,
  beforePlay, afterPlay, volume, actions, onNext, visual, expanded,
}: RoomMusicPlayerProps) {
  const [scrubbing, setScrubbing] = useState<number | null>(null)
  const dragging = useRef(false)
  const previousVolume = useRef(0.8)
  const [pending, setPending] = useState<{ target: number; at: number } | null>(null)
  useEffect(() => {
    if (!pending) return
    const timer = window.setTimeout(() => setPending(null), 8000)
    return () => window.clearTimeout(timer)
  }, [pending])
  useEffect(() => {
    if (!pending) return
    const advance = playing ? (performance.now() - pending.at) / 1000 : 0
    if (position >= pending.target - 0.25 && position <= pending.target + advance + 0.75) setPending(null)
  }, [pending, playing, position])

  function commit(target: number) {
    setPending({ target, at: performance.now() })
    onSeek?.(target)
  }
  const timeline = <MediaTimeline position={scrubbing ?? pending?.target ?? position} duration={duration} formatTime={formatTime} seek={onSeek && {
    'aria-label': 'Track position',
    step: 0.1,
    onPointerDown: event => {
      dragging.current = true
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onChange: event => {
      const target = Number(event.currentTarget.value)
      if (dragging.current) setScrubbing(target)
      else commit(target)
    },
    onPointerUp: event => {
      dragging.current = false
      commit(scrubbing ?? Number(event.currentTarget.value))
      setScrubbing(null)
    },
    onPointerCancel: () => { dragging.current = false; setScrubbing(null) },
  }} />
  return <section className="room-music-player" aria-label={label}>
    <div className="music-player-track">
      {artwork}
      <div className="music-player-track-copy">
        <strong title={title}>{title}</strong>
        {subtitle && <small title={subtitle}>{subtitle}</small>}
      </div>
      {(loading || pending !== null) && !onToggle && <span role="status" aria-label="Loading audio"><LoadingAudioIcon /></span>}
    </div>
    {expanded && timeline}
    {onToggle && <div className="music-player-transport" role="group" aria-label="Track controls">
      {beforePlay}
      <button type="button" className="play-toggle" aria-disabled={controlLocked || undefined} disabled={toggleDisabled || (loading && !playing)} onClick={onToggle}
        title={playing ? 'Pause' : 'Play'} aria-label={loading ? playing ? 'Loading audio, pause' : 'Loading audio' : playing ? 'Pause' : 'Play'}>
        {loading || pending !== null ? <LoadingAudioIcon /> : playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>
      {onNext && <button type="button" className="icon-button" aria-label="Next track" title="Next track" onClick={onNext}><SkipForward size={17} fill="currentColor" /></button>}
      {afterPlay}
    </div>}
    {visual && <div className="now-playing-visual" aria-hidden="true">{visual}</div>}
    {(volume || actions) && <div className="music-player-actions">
      {volume && <div className="music-player-volume">
        <button type="button" className="icon-button" aria-label={volume.level === 0 ? 'Unmute' : 'Mute'}
          title={volume.level === 0 ? 'Unmute' : 'Mute'}
          onClick={() => {
            if (volume.level > 0) previousVolume.current = volume.level
            volume.change(volume.level === 0 ? previousVolume.current : 0)
          }}>
          {volume.level === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}
        </button>
        <input type="range" className="media-range" aria-label="Music volume" min={0} max={1} step={0.01}
          value={volume.level} onChange={event => volume.change(Number(event.target.value))}
          style={{ '--media-progress': `${volume.level * 100}%` } as CSSProperties} />
      </div>}
      {actions}
    </div>}
    {!expanded && timeline}
  </section>
}

export function LoadingAudioIcon({ size = 18 }: { size?: number }) {
  return <LoaderCircle className="music-loading-icon" size={size} aria-hidden="true" />
}
