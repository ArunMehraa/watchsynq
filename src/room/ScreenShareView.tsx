import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { Crosshair, Film, MonitorUp, Play, RotateCcw, Square, Volume2, VolumeX } from 'lucide-react'
import { StagePrompt } from './StagePrompt'
import type { useLaser } from './useLaser'
import { useVideoVolume } from './useVideoVolume'

export function ScreenShareView({ stream, name, local, movie, movieTitle, finished, relay, ducking, error, retry, laser, laserStatus, stop }: {
  stream: MediaStream | null; name: string; local: boolean; movie: HTMLVideoElement | null; movieTitle?: string
  finished: boolean; relay: boolean
  ducking: number; error: string; retry: () => void; laser: ReturnType<typeof useLaser>
  laserStatus: string
  stop?: () => void
}) {
  const video = useRef<HTMLVideoElement>(null)
  const movieMount = useRef<HTMLDivElement>(null)
  const stroke = useRef<{ pointer: number; id: string } | null>(null)
  const volume = useMemo(() => ({
    getVolume: () => (movie ?? video.current)?.volume ?? 1,
    setVolume: (value: number) => {
      const player = movie ?? video.current
      if (player) player.volume = value
    },
  }), [movie])
  const volumeRef = useMemo(() => ({ current: volume }), [volume])
  useVideoVolume(volumeRef, Boolean(stream) && (!local || Boolean(movie)), false, ducking)
  useEffect(() => {
    if (!movie) return
    movieMount.current?.append(movie)
    return () => movie.remove()
  }, [movie])
  const [receivedSize, setReceivedSize] = useState<{ width: number; height: number } | null>(null)
  const [blocked, setBlocked] = useState(false)
  const [mutedToStart, setMutedToStart] = useState(false)
  const [replayError, setReplayError] = useState(false)
  useEffect(() => { setReplayError(false) }, [movie])
  useEffect(() => {
    const element = video.current
    if (!element || !stream) return
    let active = true
    setBlocked(false)
    setReceivedSize(null)
    setMutedToStart(false)
    element.muted = local
    element.srcObject = stream
    void element.play().catch(async () => {
      if (!active) return
      if (!local && stream.getAudioTracks().length) {
        element.muted = true
        try {
          await element.play()
          if (active) setMutedToStart(true)
          return
        } catch { /* Offer a play button when muted autoplay also fails. */ }
      }
      if (active) setBlocked(true)
    })
    return () => { active = false; element.srcObject = null }
  }, [stream, local])
  useEffect(() => { if (!laser.enabled) stroke.current = null }, [laser.enabled])

  function point(event: PointerEvent<HTMLDivElement>, strokeId: string | null, immediate = false) {
    if (movieTitle || !laser.enabled || !video.current) return
    const { videoWidth, videoHeight } = video.current
    if (!videoWidth || !videoHeight) return
    const box = event.currentTarget.getBoundingClientRect()
    const scale = Math.min(box.width / videoWidth, box.height / videoHeight)
    const width = videoWidth * scale
    const height = videoHeight * scale
    const x = (event.clientX - box.left - (box.width - width) / 2) / width
    const y = (event.clientY - box.top - (box.height - height) / 2) / height
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) laser.move(x, y, strokeId, immediate)
  }

  function startStroke(event: PointerEvent<HTMLDivElement>) {
    if (!stream || !laser.enabled || movieTitle || event.isPrimary === false || (event.pointerType === 'mouse' && event.button !== 0)) return
    const id = crypto.randomUUID()
    stroke.current = { pointer: event.pointerId, id }
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* Drawing can continue inside the stage. */ }
    point(event, id, true)
  }

  function movePointer(event: PointerEvent<HTMLDivElement>) {
    const active = stroke.current
    if (active && active.pointer === event.pointerId) point(event, active.id)
    else if (!active && event.isPrimary !== false && event.pointerType !== 'touch') point(event, null)
  }

  function endStroke(event: PointerEvent<HTMLDivElement>, sample = false) {
    const active = stroke.current
    if (!active || active.pointer !== event.pointerId) return
    stroke.current = null
    if (sample) point(event, active.id, true)
  }

  function updateReceivedSize() {
    const element = video.current
    if (element?.videoWidth && element.videoHeight) {
      setReceivedSize({ width: element.videoWidth, height: element.videoHeight })
    }
  }

  const videoRatio = receivedSize ? receivedSize.width / receivedSize.height : 16 / 9
  const frameSize = movie ? { width: movie.videoWidth, height: movie.videoHeight } : stream && receivedSize
  const ShareIcon = movieTitle ? Film : MonitorUp
  const hasAudio = Boolean(stream?.getAudioTracks().length)
  const shareTitle = movieTitle || 'Share screen'
  const sharer = local ? 'You’re sharing' : `Shared by ${name}`
  const retryButton = !local && error && <button className="button button-outline" onClick={retry}>
    <RotateCcw size={15} aria-hidden="true" /> Retry connection
  </button>
  return <div className="screen-shell">
    <div className="watch-screen share-screen" data-empty={!stream} data-laser-enabled={laser.enabled}
      onPointerMove={movePointer} onPointerDown={startStroke} onPointerUp={event => endStroke(event, true)}
      onPointerCancel={endStroke} onLostPointerCapture={endStroke}
      onPointerLeave={event => { if (!event.currentTarget.hasPointerCapture?.(event.pointerId)) endStroke(event) }}>
      {movie && <div className="shared-movie-mount" ref={movieMount} />}
      {stream && !movie && <video ref={video} autoPlay playsInline muted={local || mutedToStart} controls={Boolean(movieTitle) || !laser.enabled}
        aria-label={movieTitle ? 'Live shared movie' : 'Live screen share'} onLoadedMetadata={updateReceivedSize} onResize={updateReceivedSize} />}
      {stream && !movieTitle && <div className="laser-overlay" aria-hidden="true" style={{ aspectRatio: videoRatio, width: `min(100cqw, ${100 * videoRatio}cqh)` }}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none">
          {laser.lasers.flatMap(pointer => pointer.points.slice(1).map((point, index) => {
            const previous = pointer.points[index]
            return point.stroke !== null && previous && point.stroke === previous.stroke
              ? <line key={`${pointer.id}:${point.sequence}`} x1={previous.x * 100} y1={previous.y * 100} x2={point.x * 100} y2={point.y * 100}
                  stroke={pointer.color} strokeWidth="3" vectorEffect="non-scaling-stroke" strokeLinecap="round"
                  opacity={Math.max(0, 1 - (performance.now() - point.at) / 1100)} /> : null
          }))}
        </svg>
        {laser.lasers.map(pointer => {
          const point = pointer.points.at(-1)
          return point && <span className="laser-cursor" key={pointer.id} style={{
            top: `${point.y * 100}%`, left: `${point.x * 100}%`, color: pointer.color,
            opacity: Math.max(0, 1 - (performance.now() - point.at) / 1100),
          }}>⌖ <b>{pointer.name}</b></span>
        })}
      </div>}
      {!stream && <StagePrompt icon={ShareIcon} title={error ? 'Share connection unavailable' : `Connecting to ${name}’s ${movieTitle ? 'movie' : 'screen share'}…`}
        role={error ? 'alert' : 'status'} description={error || undefined}>
        {retryButton || undefined}
      </StagePrompt>}
    </div>
    <div className="transport mode-transport">
      <div className="mode-transport-info">
        <span className="mode-transport-icon"><ShareIcon size={19} aria-hidden="true" /></span>
        <div><strong title={shareTitle}>{shareTitle}</strong><small>{sharer}{local && relay ? ' · Via relay' : ''}{finished ? ' · Video ended' : ''}{frameSize?.width && frameSize.height ? ` · ${frameSize.width}×${frameSize.height}` : ''}</small></div>
      </div>
      {local && stream && <span className="mode-transport-badge"
        title={!hasAudio && !movieTitle ? 'Share a browser tab and enable tab audio in the browser picker.' : undefined}>
        {hasAudio ? <Volume2 size={15} aria-hidden="true" /> : <VolumeX size={15} aria-hidden="true" />}
        {hasAudio ? 'Audio shared' : 'No audio captured'}
      </span>}
      <div className="mode-transport-actions">
        {stream && !movieTitle && (laser.available
          ? <button className="button button-outline" aria-pressed={laser.enabled} onClick={() => laser.setEnabled(value => !value)}>
            <Crosshair size={15} aria-hidden="true" /> Laser pointer
          </button>
          : <span className="mode-transport-badge" role="status" title={laserStatus}>
            <Crosshair size={15} aria-hidden="true" /> {laserStatus}
          </span>)}
        {blocked && stream && <button className="button button-primary" onClick={() => {
          const element = video.current
          if (!element) return
          element.muted = local
          void element.play().then(() => setBlocked(false)).catch(() => undefined)
        }}><Play size={15} aria-hidden="true" /> Start playback</button>}
        {mutedToStart && <button className="button button-outline" onClick={() => {
          const element = video.current
          if (!element) return
          element.muted = false
          void element.play().then(() => setMutedToStart(false)).catch(() => {
            element.muted = true
          })
        }}><Volume2 size={15} aria-hidden="true" /> Enable sound</button>}
        {movie && finished && <button type="button" className="button button-primary" onClick={() => {
          setReplayError(false)
          movie.currentTime = 0
          void movie.play().catch(() => setReplayError(true))
        }}><RotateCcw size={15} aria-hidden="true" /> Replay</button>}
        {replayError && <span role="alert">Could not replay the video. Press Play in the player.</span>}
        {stream && retryButton}
        {stop && <button type="button" className="button button-outline mode-stop" onClick={stop}>
          <Square size={14} aria-hidden="true" /> Stop sharing
        </button>}
      </div>
    </div>
  </div>
}
