import type { ComponentPropsWithoutRef, CSSProperties } from 'react'

type TimelineProps = {
  position: number
  duration: number
  formatTime: (seconds: number) => string
  seek?: ComponentPropsWithoutRef<'input'>
}

export function MediaTimeline({ position, duration, formatTime, seek }: TimelineProps) {
  const end = Number.isFinite(duration) && duration > 0 ? duration : 0
  const elapsed = Number.isFinite(position) ? Math.max(0, Math.min(position, end)) : 0
  const progress = { '--media-progress': `${end ? elapsed / end * 100 : 0}%` } as CSSProperties

  return <div className="media-timeline">
    <span>{formatTime(elapsed)}</span>
    {seek
      ? <input {...seek} className="media-range" type="range" min={0} max={end || 1} value={elapsed}
        disabled={seek.disabled || !end} aria-valuetext={formatTime(elapsed)} style={progress} />
      : <progress className="media-progress" aria-label="Playback progress" max={end || 1} value={elapsed}
        aria-valuetext={`${formatTime(elapsed)} of ${formatTime(end)}`} />}
    <span>{formatTime(end)}</span>
  </div>
}
