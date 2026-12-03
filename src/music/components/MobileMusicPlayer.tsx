import { DesktopListeningView, type DesktopSession, type ListeningView } from './DesktopListeningView'
import { VinylRecord } from './VinylRecord'
import { cloneElement, useState, useEffect, useRef, type ReactElement, type ReactNode } from 'react'
import { AudioLines, Settings, ArrowLeft, ChevronUp, Disc3, ArrowUpRight, SlidersHorizontal, Maximize2, Pause, Play, SkipForward, Volume2, VolumeX } from 'lucide-react'
import { PhoneMiniPlayer } from './PhoneMiniPlayer'
import { createPortal } from 'react-dom'
import { LoadingAudioIcon, type RoomMusicPlayerProps } from './RoomMusicPlayer'

const nowPlayingHash = '#now-playing'

export function MobileMusicPlayer({ phone = false, desktopSession, target, player, lyrics, visual, sleeveVisual, docked, provider, mobileStageVisible, openStage }: {
  phone?: boolean
  desktopSession?: DesktopSession
  target?: HTMLDivElement | null
  sleeveVisual: ReactNode
  visual: ReactNode
  docked: boolean
  player: ReactElement<RoomMusicPlayerProps>
  lyrics: ReactNode
  provider?: ReactNode
  mobileStageVisible: boolean
  openStage: () => void
}) {
  const [expanded, setExpanded] = useState(() => location.hash === nowPlayingHash)
  const [lyricsEnabled, setLyricsEnabled] = useState(true)
  const [view, changeView] = useState<ListeningView>('now')
  const expandButton = useRef<HTMLButtonElement>(null)
  const restorePhoneFocus = useRef(false)
  useEffect(() => {
    if (!phone || expanded || !restorePhoneFocus.current || !mobileStageVisible) return
    restorePhoneFocus.current = false
    expandButton.current?.focus({ preventScroll: true })
  }, [phone, expanded, mobileStageVisible])
  const restoreExpanded = useRef(false)
  const previousVolume = useRef(0.8)
  const { title, subtitle, artwork, playing, loading, onToggle, toggleDisabled, onNext, volume } = player.props
  const showingLyrics = lyricsEnabled && Boolean(lyrics)

  useEffect(() => {
    const sync = () => setExpanded(location.hash === nowPlayingHash)
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [])

  function back() {
    if (history.state?.synqNowPlaying) history.back()
    else {
      history.replaceState(history.state, '', location.pathname + location.search)
      setExpanded(false)
    }
  }

  function open() {
    openStage()
    if (location.hash !== nowPlayingHash) {
      history.pushState({ ...history.state, synqNowPlaying: true }, '', nowPlayingHash)
      setExpanded(true)
    }
  }

  if (desktopSession && phone) {
    function chooseView(next: ListeningView) {
      restorePhoneFocus.current = true
      changeView(next)
      open()
    }
    const leave = (destination: 'music' | 'sound' | 'settings' | 'visualizer') => {
      back()
      desktopSession.navigate(destination)
    }
    return <div className="music-playback phone-listen-player" data-expanded={expanded || undefined} data-loading={loading || undefined}>
      {expanded && <DesktopListeningView phone view={view} changeView={changeView} session={desktopSession}
        player={player.props} lyrics={lyrics} wave={sleeveVisual} leave={leave} hasProvider={Boolean(provider)}/>}
      {provider}
      {expanded && cloneElement(player, {
        expanded: true, artwork: undefined, visual: undefined,
        toggleDisabled: toggleDisabled || (!onToggle && !desktopSession.lockedAction),
        controlLocked: Boolean(!onToggle && desktopSession.lockedAction),
        onToggle: onToggle ?? desktopSession.lockedAction ?? (() => {}),
        actions: <>{player.props.actions}
          {!volume && <span className="phone-device-volume">Device volume</span>}
          <button type="button" aria-label="Sound studio" onClick={() => leave('sound')}><SlidersHorizontal size={18}/></button>
          <button type="button" aria-label="Visualizer" onClick={() => leave('visualizer')}><AudioLines size={18}/></button>
          <button type="button" aria-label="Music settings" onClick={() => leave('settings')}><Settings size={18}/></button>
        </>,
      })}
      {target && !expanded && createPortal(<PhoneMiniPlayer player={player.props} idle={desktopSession.empty}
        expandRef={expandButton} choose={chooseView} lockedAction={desktopSession.lockedAction}/>, target)}
    </div>
  }
  if (desktopSession) {
    const choose = (next: ListeningView) => { changeView(next); open() }
    const collapse = () => { back(); expandButton.current?.focus({ preventScroll: true }) }
    const studioActive = !expanded && desktopSession.studioOpen
    function toggleDesktopStudio() {
      if (!desktopSession) return
      if (expanded) {
        restoreExpanded.current = true
        collapse()
        if (!desktopSession.studioOpen) desktopSession.toggleStudio()
      } else {
        desktopSession.toggleStudio()
        if (studioActive && restoreExpanded.current) open()
        restoreExpanded.current = false
      }
    }
    return <div className="music-playback listen-desktop-player" data-expanded={expanded || undefined} data-loading={loading || undefined}>
      {expanded && <DesktopListeningView view={view} changeView={changeView} session={desktopSession} player={player.props}
        lyrics={lyrics} wave={sleeveVisual} hasProvider={Boolean(provider)}
        leave={destination => {
          if (destination === 'sound') return toggleDesktopStudio()
          restoreExpanded.current = false
          collapse()
          desktopSession.navigate(destination)
        }}/>}
      {provider}
      {cloneElement(player, {
        actions: <>{player.props.actions}
          <button type="button" aria-label={studioActive ? 'Return from sound studio' : 'Open sound studio'} title={studioActive ? 'Return from sound studio' : 'Sound studio'}
            aria-pressed={studioActive} onClick={toggleDesktopStudio}><SlidersHorizontal size={16}/></button>
          <button type="button" className="listen-dock-lyrics" aria-label="Show lyrics" title="Lyrics"
            aria-pressed={expanded && view === 'lyrics'} onClick={() => choose(expanded && view === 'lyrics' ? 'now' : 'lyrics')}>Lyrics</button>
          <button type="button" ref={expandButton} className="listen-expand" aria-label={expanded ? 'Collapse player' : 'Expand player'}
            title={expanded ? 'Collapse player' : 'Expand player'} onClick={() => expanded ? collapse() : choose('now')}><ArrowUpRight size={16}/></button>
        </>,
      })}
    </div>
  }
  return <div className="music-playback" data-expanded={expanded || undefined} role={expanded ? 'region' : undefined}
    aria-label={expanded ? 'Now playing' : undefined}>
    {expanded && <header className="now-playing-heading">
      <button type="button" className="icon-button" aria-label="Back to Listen Together" onClick={back}>
        <ArrowLeft size={19} aria-hidden="true" />
      </button>
      <h2>Now playing</h2>
    </header>}
    {provider}
    {expanded ? <>
      {showingLyrics ? <section className="now-playing-lyrics" aria-label="Lyrics">{lyrics}</section>
        : !provider && <div className="now-playing-artwork">
          {artwork ?? <span className="music-player-art"><Disc3 size={42} aria-hidden="true" /></span>}
        </div>}
      {cloneElement(player, {
        artwork: undefined,
        expanded: true,
        visual,
        actions: <>{player.props.actions}{lyrics && <button type="button" className="now-playing-lyrics-toggle"
          aria-pressed={showingLyrics} onClick={() => setLyricsEnabled(value => !value)}>Lyrics</button>}</>,
      })}
    </> : !docked && cloneElement(player, {
      artwork: <div className="listen-sleeve" data-spinning={playing || undefined}><VinylRecord />{artwork ?? <span className="music-player-art"><Disc3 /></span>}</div>,
      visual: sleeveVisual,
      actions: <>{player.props.actions}<button type="button" className="icon-button"
      aria-label={lyrics ? "Open lyrics" : "Open Now playing"} onClick={() => { if (lyrics) setLyricsEnabled(true); open() }}>{lyrics ? "Lyrics" : <Maximize2 size={17} />}</button></> })}
    {target && (!expanded || !mobileStageVisible) && createPortal(<div className="mobile-music-bar" role="group" aria-label="Current track">
      <button type="button" className="mobile-music-open" aria-label={`Open player for ${title}`}
        onClick={open}>
        <span className="mobile-music-art">{artwork ?? <Disc3 size={20} aria-hidden="true" />}</span>
        <span className="music-player-track-copy"><strong>{title}</strong>{subtitle && <small>{subtitle}</small>}</span>
        <ChevronUp size={17} aria-hidden="true" />
      </button>
      {loading && !onToggle && <span className="mobile-music-action" role="status" aria-label="Loading audio"><LoadingAudioIcon /></span>}
      {onToggle && <button type="button" className="mobile-music-toggle"
        aria-label={loading ? playing ? 'Loading audio, pause' : 'Loading audio' : playing ? 'Pause' : 'Play'}
        disabled={toggleDisabled || (loading && !playing)} onClick={onToggle}>
        {loading ? <LoadingAudioIcon /> : playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
      </button>}
      {onNext && <button type="button" className="mobile-music-action" aria-label="Next track" onClick={onNext}><SkipForward size={19} /></button>}
      {volume && <button type="button" className="mobile-music-action" aria-label={volume.level ? 'Mute' : 'Unmute'} onClick={() => {
        if (volume.level > 0) previousVolume.current = volume.level
        volume.change(volume.level ? 0 : previousVolume.current)
      }}>{volume.level ? <Volume2 size={19} /> : <VolumeX size={19} />}</button>}
    </div>, target)}
  </div>
}
