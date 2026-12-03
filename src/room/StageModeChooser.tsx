import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import { ArrowLeft, ArrowRight, Film, Monitor, MonitorUp } from 'lucide-react'
import { MobileActivityDeck } from './MobileActivityDeck'
import { ActivityPortals } from './ActivityPortals'
import { StageModeHeading } from './StageModeHeading'

export type StageMode = 'video' | 'exhibition' | 'screen' | 'movie' | 'music' | 'karaoke'
export type ScreenShareQuality = 'motion' | 'detail'

export function StageModeChooser({ mobileDeck, desktop, screenSetup, setScreenSetup, canLaunch, request, clearRequest, ready, busy, transport, sharingError, screenUnavailable, onMusic, onKaraoke, onVideo, onExhibition, onScreen, onSyncFile }: {
  screenSetup: boolean
  setScreenSetup: (open: boolean) => void
  mobileDeck?: { selected: number; preview: (index: number) => void }
  desktop: boolean
  canLaunch: boolean
  request: string | null
  clearRequest: () => void
  ready: boolean
  busy: boolean
  transport?: { mode: 'direct' | 'relay'; setMode: (mode: 'direct' | 'relay') => void }
  sharingError: string
  screenUnavailable: string
  onMusic: () => void
  onKaraoke: () => void
  onVideo: () => void
  onExhibition: () => void
  onScreen: (quality: ScreenShareQuality) => void
  onSyncFile: () => void
}) {
  const [selected, setSelected] = useState(0)
  useEffect(() => () => setScreenSetup(false), [setScreenSetup])
  const screenTrigger = useRef<HTMLButtonElement>(null)
  const firstQuality = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)
  const modes = [
    { id: 'video', featured: true, label: 'Watch a video', detail: 'Search, paste a link, or share a file', select: onVideo },
    { id: 'music', featured: true, label: 'Listen together', detail: 'Shared music, spatial audio and EQ', select: onMusic },
    { id: 'gallery', label: 'Photo gallery', detail: 'Take turns sharing photos', select: onExhibition },
    { id: 'screen', label: 'Share screen', detail: screenUnavailable ? 'Unavailable in this browser' : 'Share a tab, window, or display', select: () => setScreenSetup(true), unavailable: Boolean(screenUnavailable) },
    { id: 'offline', label: 'Sync offline video', detail: 'Play copies of the same file in sync', select: onSyncFile },
    { id: 'karaoke', label: 'Karaoke', detail: 'Backing tracks and synced lyrics', select: onKaraoke },
  ]
  const consume = useEffectEvent((id: string) => {
    clearRequest()
    launch(id)
  })
  function launch(id: string) {
    const choice = modes.find(item => item.id === id)
    if (choice && canLaunch && !busy && !choice.unavailable && (ready || id === 'music')) {
      setScreenSetup(false)
      choice.select()
    }
  }
  useEffect(() => { if (request) consume(request) }, [request])

  useEffect(() => {
    if (screenSetup) { restoreFocus.current = true; firstQuality.current?.focus() }
    else if (restoreFocus.current) {
      restoreFocus.current = false
      screenTrigger.current?.focus()
    }
  }, [screenSetup])

  const screenPage = screenSetup && <section key="screen-setup" className="screen-idle mode-screen share-screen-stage stage-view-enter" aria-labelledby="screen-share-title">
    <div className="mode-picker screen-share-setup">
      <StageModeHeading icon={MonitorUp} title="Share screen" titleId="screen-share-title"
        back={<button type="button" className="button button-outline mode-back" aria-label="Back to modes" title="Back to modes" disabled={busy} onClick={() => {
          setScreenSetup(false)
        }}><ArrowLeft size={16} aria-hidden="true" /></button>} />
      <p className="share-screen-intro">Choose how to share your tab, window, or display.</p>
      <div className="screen-share-choices" role="group" aria-label="Screen share quality">
        <button type="button" ref={firstQuality} disabled={!canLaunch || busy || !ready || Boolean(screenUnavailable)} onClick={() => onScreen('detail')}>
          <Monitor size={21} aria-hidden="true" /><span><strong>Text / Screen</strong><small>Sharper text and app windows</small></span><ArrowRight size={16} aria-hidden="true" />
        </button>
        <button type="button" disabled={!canLaunch || busy || !ready || Boolean(screenUnavailable)} onClick={() => onScreen('motion')}>
          <Film size={21} aria-hidden="true" /><span><strong>Video / Motion</strong><small>Smoother movies and games</small></span><ArrowRight size={16} aria-hidden="true" />
        </button>
      </div>
      {transport && <label className="source-transport">
        Screen sharing connection
        <select className="transport-rate" disabled={busy} value={transport.mode}
          onChange={event => transport.setMode(event.target.value === 'relay' ? 'relay' : 'direct')}>
          <option value="direct">Direct</option>
          <option value="relay">Relay</option>
        </select>
      </label>}
      {!ready && <p className="mode-connection" role="status">Waiting for the room connection…</p>}
      {screenUnavailable && <p className="notice mode-status">{screenUnavailable}</p>}
      {sharingError && <p className="notice mode-status" role="alert">{sharingError}</p>}
    </div>
  </section>

  if (mobileDeck) return screenPage || <MobileActivityDeck {...mobileDeck} launch={launch} canLaunch={canLaunch}
    ready={ready} busy={busy} error={sharingError} screenUnavailable={screenUnavailable} screenTrigger={screenTrigger} />

  if (desktop) return <AnimatePresence initial={false} propagate>{screenPage || <ActivityPortals key="activities" selected={selected} preview={setSelected} launch={launch}
    canLaunch={canLaunch} ready={ready} busy={busy} error={sharingError}
    screenUnavailable={screenUnavailable} screenTrigger={screenTrigger} />}</AnimatePresence>

  if (screenPage) return screenPage

  return <section className="screen-idle mode-screen mode-chooser stage-view-enter" aria-labelledby="stage-mode-title">
    <div className="mode-picker">
      <div className="mode-picker-heading">
        <h2 id="stage-mode-title">What’s <em>on?</em></h2>
      </div>
      {!ready && <p className="mode-connection" role="status">Waiting for the room connection…</p>}
      <div className="mode-options">
        {modes.map(({ id, featured, label, detail, select, unavailable }) => <button key={id} type="button" className="mode-option"
          data-mode={id} data-featured={featured} data-tv-primary={id === 'video' || undefined}
          ref={id === 'screen' ? screenTrigger : undefined} onClick={select} disabled={busy || unavailable || (!ready && id !== 'music')}>
          <span className="mode-art" aria-hidden="true" />
          <span className="mode-copy"><strong>{label}</strong><small>{detail}</small></span>
          <span className="mode-action" aria-hidden="true"><ArrowRight size={16} /></span>
        </button>)}
      </div>
      {sharingError && <p className="notice mode-status" role="alert">{sharingError}</p>}
    </div>
  </section>
}
