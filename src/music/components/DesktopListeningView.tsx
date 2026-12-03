import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowDown, ArrowLeft, AudioLines, Disc3, Mic2, Settings, SlidersHorizontal } from 'lucide-react'
import { VinylRecord } from './VinylRecord'
import type { RoomMusicPlayerProps } from './RoomMusicPlayer'

export type ListeningView = 'now' | 'lyrics'
export type StudioDestination = 'music' | 'sound' | 'visualizer' | 'settings'
export type DesktopSession = {
  studioOpen: boolean
  toggleStudio: () => void
  lockedAction?: () => void
  empty: boolean
  presence: string
  nextTitle?: string
  playNext?: () => void
  preview?: string
  navigate: (destination: StudioDestination) => void
}

export function DesktopListeningView({ phone = false, view, changeView, session, player, lyrics, wave, leave, hasProvider }: {
  phone?: boolean; view: ListeningView; changeView: (view: ListeningView) => void; session: DesktopSession
  player: RoomMusicPlayerProps; lyrics: ReactNode; wave: ReactNode; hasProvider: boolean
  leave: (destination: StudioDestination) => void
}) {
  const { artwork, title, subtitle, playing, loading } = player
  const dragStart = useRef<number | null>(null)
  const LibraryArrow = phone ? ArrowDown : ArrowLeft
  const back = useRef<HTMLButtonElement>(null)
  useEffect(() => { back.current?.focus({ preventScroll: true }) }, [])
  return <>
    <div className="listen-atmosphere" data-view={view} aria-hidden="true">{artwork}</div>
    <header className="listen-player-header"
      onTouchStart={phone ? event => { dragStart.current = event.touches.length === 1 ? event.touches[0]!.clientY : null } : undefined}
      onTouchMove={phone ? event => {
        if (dragStart.current === null) return
        const distance = Math.max(0, event.touches[0]!.clientY - dragStart.current)
        event.currentTarget.parentElement?.style.setProperty('--sheet-drag', Math.min(60, distance * .45) + 'px')
      } : undefined}
      onTouchCancel={phone ? event => { dragStart.current = null; event.currentTarget.parentElement?.style.removeProperty('--sheet-drag') } : undefined}
      onTouchEnd={phone ? event => {
        event.currentTarget.parentElement?.style.removeProperty('--sheet-drag')
        if (dragStart.current !== null && event.changedTouches[0]!.clientY - dragStart.current > 64) leave('music')
        dragStart.current = null
      } : undefined}>
      <button ref={back} type="button" onClick={() => leave('music')}><LibraryArrow size={15}/> {!phone && view === 'lyrics' ? 'Back to library' : 'Library'}</button>
      {view === 'lyrics' && !session.empty ? <div className="listen-track-anchor">{artwork}<span><strong>{title}</strong><small>{subtitle}</small></span></div>
        : null}
      {(phone || view !== 'lyrics' || session.empty) && <span className="listen-presence">{session.presence}</span>}
      <div className="listen-view-switch" role="group" aria-label="Expanded player view">
        <button aria-pressed={view === 'now'} onClick={() => changeView('now')}>Now Playing</button>
        <button aria-pressed={view === 'lyrics'} onClick={() => changeView('lyrics')}>Lyrics</button>
      </div>
      {!phone && <div className="listen-quick-tools">
        {([{ name: 'Sound', to: 'sound', Icon: SlidersHorizontal }, { name: 'Visualizer', to: 'visualizer', Icon: AudioLines },
          { name: 'Music settings', to: 'settings', Icon: Settings }] as const).map(({ name, to, Icon }) =>
          <button key={to} aria-label={name} title={name} onClick={() => leave(to)}><Icon size={16}/></button>)}
      </div>}
    </header>
    <section className="listen-immersion" aria-label={view === 'now' ? 'Now Playing' : 'Lyrics'} data-view={view}>
      {session.empty ? <div className="listen-interlude"><Disc3/><h2>Nothing playing right now.</h2><button onClick={() => leave('music')}>Browse library</button></div>
        : view === 'lyrics' ? <div className="listen-verse-stage">{lyrics || <div className="listen-interlude"><Mic2/>
          <h2>Lyrics aren’t available for this track.</h2><button onClick={() => changeView('now')}>Back to Now Playing</button></div>}</div>
        : <div className="listen-feature">
          {!hasProvider && <div className="listen-cover-stage" data-playing={playing && !loading}>
            <VinylRecord/><div className="listen-cover">{artwork ?? <Disc3 size={42}/>}</div>
          </div>}
          <div className="listen-feature-wave" aria-hidden="true">{wave}</div>
          <h2 title={title}>{title}</h2><p title={subtitle}>{subtitle}</p>
          {session.preview && <button className="listen-lyric-preview" onClick={() => changeView('lyrics')}>{session.preview}</button>}
          {session.nextTitle && (session.playNext
            ? <button className="listen-next-pill" title={'Play next · ' + session.nextTitle} onClick={session.playNext}>Up next · {session.nextTitle}</button>
            : <span className="listen-next-pill">Up next · {session.nextTitle}</span>)}
        </div>}
    </section>
  </>
}
