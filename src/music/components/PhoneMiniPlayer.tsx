import { useRef, type Ref } from 'react'
import { ArrowUpRight, Disc3, Mic2, Pause, Play } from 'lucide-react'
import { LoadingAudioIcon, type RoomMusicPlayerProps } from './RoomMusicPlayer'
import type { ListeningView } from './DesktopListeningView'

export function PhoneMiniPlayer({ player, idle, expandRef, choose, lockedAction }: {
  lockedAction?: () => void
  player: RoomMusicPlayerProps; idle: boolean; expandRef: Ref<HTMLButtonElement>; choose: (view: ListeningView) => void
}) {
  const start = useRef<number | null>(null)
  const { artwork, title, subtitle, playing, loading, position, duration, onToggle, toggleDisabled } = player
  return <section className="phone-mini-player" aria-label="Current track" data-loading={loading || undefined}
    onTouchStart={event => { start.current = event.touches.length === 1 ? event.touches[0]!.clientY : null }}
    onTouchCancel={() => { start.current = null }}
    onTouchEnd={event => {
      if (!idle && start.current !== null && start.current - event.changedTouches[0]!.clientY > 42) choose('now')
      start.current = null
    }}>
    <progress value={position} max={duration > 0 ? duration : 1} aria-label="Track progress"/>
    <button className="phone-mini-track" disabled={idle} onClick={() => choose('now')} aria-label={'Open player for ' + title}>
      <span className="phone-mini-art">{artwork ?? <Disc3 size={24}/>}</span>
      <span><strong>{title}</strong><small>{idle ? 'Choose a track to listen' : subtitle}</small></span>
    </button>
    <button className="phone-mini-play" aria-disabled={!onToggle && Boolean(lockedAction) || undefined} disabled={idle || (!onToggle && !lockedAction) || toggleDisabled || (loading && !playing)}
      onClick={onToggle ?? lockedAction} aria-label={playing ? 'Pause' : 'Play'}>
      {loading ? <LoadingAudioIcon/> : playing ? <Pause size={17} fill="currentColor"/> : <Play size={17} fill="currentColor"/>}
    </button>
    <button className="phone-mini-lyrics" disabled={idle} onClick={() => choose('lyrics')} aria-label="Show lyrics"><Mic2 size={16}/><span>Lyrics</span></button>
    <button ref={expandRef} disabled={idle} onClick={() => choose('now')} aria-label="Expand player"><ArrowUpRight size={18}/></button>
  </section>
}
