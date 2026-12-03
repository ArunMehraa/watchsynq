import { ProgressiveImage } from '../ProgressiveImage'
import { formatTime } from './PlaybackScreen'
import { LoadingStatus } from '../LoadingView'
import { dismissDialogBackdrop } from './popupDismissal'
import { isYouTubeEmbedBlocked, useYouTubeEmbedBlocks } from './youtubeEmbedding'
import { useEffect, useLayoutEffect, useId, useRef, useState, type FormEvent, type ReactNode, type UIEvent } from 'react'
import { CircleAlert, Clapperboard, FileUp, Link2, Play, Plus, Search, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { WatchCue, type WatchCueAccess } from './WatchCue'
import { StageModeHeading } from './StageModeHeading'
import { queueSearchResult, searchPublicYouTube, type VideoSearchResult } from './videoMetadata'

export type { VideoSearchResult } from './videoMetadata'
const pageSize = 8

type Props = {
  roomId: string
  mode: 'play' | 'queue'
  queued?: { video_id: string | null }[]
  currentId?: string
  select: (result: VideoSearchResult) => Promise<string | null>
  selectLink: (link: string) => Promise<string | null>
  close: () => void
  onQueued?: () => void
  desktopCue?: WatchCueAccess
  back?: ReactNode
  upload?: { choose: () => void; share: () => void; sharePrivate: () => void; filename?: string; busy: boolean; error: string; initiallyOpen: boolean }
}

export function VideoSearchDialog({ roomId, mode, currentId, queued, select, selectLink, close, back, upload, desktopCue, onQueued }: Props) {
  const [queueBusy, setQueueBusy] = useState('')
  const [queueNotice, setQueueNotice] = useState('')
  async function queueVideo(result: VideoSearchResult) {
    if (queueBusy) return
    setQueueBusy(result.id)
    const error = await queueSearchResult(roomId, result)
    setQueueBusy('')
    setQueueNotice(error || 'Added to queue · ' + result.title)
    if (!error) onQueued?.()
  }
  const titleId = useId()
  const inputId = useId()
  const panelId = useId()
  const linkInputId = useId()
  const inStage = Boolean(upload)
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const resultsPane = useRef<HTMLDivElement>(null)
  const savedScroll = useRef(0)
  useLayoutEffect(() => {
    if (desktopCue?.phone && !desktopCue.hidden && resultsPane.current) resultsPane.current.scrollTop = savedScroll.current
  }, [desktopCue?.phone, desktopCue?.hidden])
  const request = useRef<AbortController | null>(null)
  const [query, setQuery] = useState('')
  const [provider, setProvider] = useState<'youtube' | 'link' | 'upload'>(upload?.initiallyOpen ? 'upload' : 'youtube')
  const [link, setLink] = useState('')
  const [results, setResults] = useState<VideoSearchResult[] | null>(null)
  const [visibleCount, setVisibleCount] = useState(pageSize)
  const [nextPage, setNextPage] = useState<string | null>(null)
  const [lastTerm, setLastTerm] = useState('')
  const [searching, setSearching] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [linkError, setLinkError] = useState('')
  const action = mode === 'play' ? 'Play video' : 'Add to queue'
  const pendingAction = mode === 'play' ? 'Opening…' : 'Adding…'
  const ActionIcon = mode === 'play' ? Play : Plus
  const idleSearch = inStage && !error && !searching && results === null
  useYouTubeEmbedBlocks()
  const availableResults = results?.filter(result => !isYouTubeEmbedBlocked(result.id))
  const hasMore = Boolean(availableResults && (availableResults.length > visibleCount || nextPage))

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    if (element) input.current?.focus()
    return () => {
      request.current?.abort()
      element?.close()
    }
  }, [])

  useEffect(() => { if (!inStage) input.current?.focus() }, [provider, inStage])

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void fetchPage()
  }

  async function fetchPage(page?: string) {
    const keywords = query.trim()
    const term = page ? lastTerm : keywords
    if (!supabase || request.current || selected || (!page && keywords.length < 2) || term.length < 2) return
    const controller = new AbortController()
    request.current = controller
    setSearching(true)
    if (!page) {
      setResults(null)
      setVisibleCount(pageSize)
      setNextPage(null)
      setLastTerm(term)
      savedScroll.current = 0
      if (resultsPane.current) resultsPane.current.scrollTop = 0
    }
    setError('')
    try {
      const data = await searchPublicYouTube(roomId, term, { page, pageSize, signal: controller.signal })
      if (controller.signal.aborted) return
      setResults(current => page && current
        ? [...new Map([...current, ...data.results].map(result => [result.id, result])).values()] : data.results)
      if (page) setVisibleCount(count => count + pageSize)
      setNextPage(data.nextPage && data.nextPage !== page ? data.nextPage : null)
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : 'Video search is unavailable. Try again or paste a video link.')
    } finally {
      if (request.current === controller) {
        request.current = null
        if (!controller.signal.aborted) setSearching(false)
      }
    }
  }

  function loadMore() {
    if (!hasMore || searching || selected || request.current) return
    if (nextPage && (availableResults?.length ?? 0) < visibleCount + pageSize) {
      void fetchPage(nextPage)
    } else {
      setVisibleCount(count => count + pageSize)
    }
  }

  function scrollResults(event: UIEvent<HTMLDivElement>) {
    const pane = event.currentTarget
    if (!desktopCue?.hidden) savedScroll.current = pane.scrollTop
    if (!error && pane.scrollTop > 0 && pane.scrollHeight - pane.clientHeight - pane.scrollTop < 140) loadMore()
  }

  async function choose(result: VideoSearchResult) {
    if (selected) return
    setSelected(result.id)
    setError('')
    try {
      const problem = await select(result)
      if (problem) setError(problem)
      else close()
    } catch {
      setError('Could not open this video. Check your connection and try again.')
    } finally {
      setSelected(null)
    }
  }

  async function playLink(value: string) {
    if (selected || request.current || !value.trim()) return
    setSelected('link')
    setLinkError('')
    try {
      const problem = await selectLink(value.trim())
      if (problem) setLinkError(problem)
      else close()
    } catch {
      setLinkError('Could not open this video. Check your connection and try again.')
    } finally {
      setSelected(null)
    }
  }

  const tabs: (typeof provider)[] = ['youtube', 'link']
  if (upload) tabs.push('upload')
  const sources = {
    youtube: { label: 'YouTube', icon: Play },
    link: { label: 'Paste link', icon: Link2 },
    upload: { label: 'Upload', icon: FileUp },
  }
  const tabBusy = searching || Boolean(selected) || Boolean(upload?.busy)

  function chooseProvider(option: typeof provider) {
    setProvider(option)
    setResults(null)
    setNextPage(null)
    setError('')
    setLinkError('')
  }

  const linkForm = <form className="video-picker-section" onSubmit={event => { event.preventDefault(); void playLink(link) }}>
    <span className="stage-mode-mark"><Link2 size={24} aria-hidden="true" /></span>
    <h3>Open a video link</h3>
    <label htmlFor={linkInputId}>Video or website URL</label>
    <div className="video-search-input">
      <input ref={input} id={linkInputId} type="text" inputMode="url" value={link} maxLength={2048} required
        placeholder="Paste a video or page URL…" disabled={Boolean(selected)} onChange={event => {
          setLink(event.target.value)
          setLinkError('')
        }} />
      <button className="button button-primary" disabled={!link.trim() || searching || Boolean(selected)}>
        <Link2 size={16} aria-hidden="true" /> {selected === 'link' ? pendingAction : action}
      </button>
    </div>
    {linkError && <p className="notice" role="alert">{linkError}</p>}
  </form>

  const resultList = <div ref={resultsPane} className="video-search-scroll" data-idle={idleSearch} onScroll={scrollResults}
      onWheel={event => {
        const pane = event.currentTarget
        if (!error && !event.ctrlKey && event.deltaY > 0 && pane.scrollHeight <= pane.clientHeight) loadMore()
      }}
      tabIndex={availableResults?.length ? 0 : undefined} aria-label="Video search results" role="region">
      {desktopCue?.phone && <h3 className="watch-results-label">YouTube results</h3>}
      {error && <p className="notice video-picker-feedback" role="alert">{desktopCue?.phone && <CircleAlert size={22} aria-hidden="true"/>}{desktopCue?.phone ? 'Couldn’t load YouTube results right now.' : error}
        {lastTerm === query.trim() && lastTerm && !selected && <button type="button" className="button button-outline"
          disabled={searching} onClick={() => void fetchPage(results && nextPage ? nextPage : undefined)}>{desktopCue?.phone ? 'Retry search' : 'Search again'}</button>}
      </p>}
      {!error && !searching && !hasMore && !availableResults?.length && !idleSearch &&
        <div className="video-search-empty" role={results ? 'status' : undefined}>
          <span className="stage-mode-mark"><Search size={24} aria-hidden="true" /></span>
          {results ? <><strong>{desktopCue?.phone ? 'No videos found for “'+lastTerm+'”' : 'No videos found'}</strong><p>Try another keyword or paste a direct video link.</p>{desktopCue?.phone && <button onClick={() => { setResults(null); setQuery(''); setLastTerm('') }}>Clear search</button>}</>
            : <p>Search for a video, then select a result to {mode === 'play' ? 'play it in the room' : 'add it to the queue'}.</p>}
        </div>}
      {searching && !results && <ul className="video-search-results search-placeholders" aria-hidden="true">
        {Array.from({ length: desktopCue?.phone ? 5 : 4 }, (_, i) => i).map(i => <li key={i}><span className="video-result-card">
          <span className="video-result-thumbnail"/><span className="video-search-result-info"><i/><i/></span>
        </span>{desktopCue?.phone && <i className="watch-skeleton-queue"/>}</li>)}
      </ul>}
      {desktopCue && queueNotice && <p role="status" className="watch-queue-notice">{queueNotice}</p>}
      {Boolean(availableResults?.length) && <ul className="video-search-results" aria-label="Video results">
        {availableResults?.slice(0, visibleCount).map(result => <li key={result.id} data-current={result.id === currentId || undefined}>
          <button type="button" className="video-result-card" disabled={desktopCue?.queueOnly || Boolean(selected) || result.id === currentId || (desktopCue && !desktopCue.connected)}
            aria-label={result.id === currentId ? `Already in the player · ${result.title}` : `${action} · ${result.title}`}
            onClick={() => void choose(result)}>
            <span className="video-result-thumbnail">
              <ProgressiveImage src={`https://i.ytimg.com/vi/${result.id}/mqdefault.jpg`} width="320" height="180" loading="lazy" decoding="async" alt="" />
              {desktopCue && Boolean(result.duration) && <time className="watch-runtime">{formatTime(result.duration!)}</time>}
              <span className="video-result-action" aria-hidden="true"><ActionIcon size={17} /></span>
            </span>
            <span className="video-search-result-info">
              <strong title={result.title}>{result.title}</strong>
              <small>{selected === result.id ? pendingAction : !desktopCue?.phone && result.id === currentId ? 'In player' : result.channel}{desktopCue?.phone && result.views && ' · ' + new Intl.NumberFormat('en', {notation:'compact'}).format(Number(result.views)) + ' views'}</small>
            </span>
          </button>
          {desktopCue && (result.id === currentId || queued?.some(item => item.video_id === result.id) ? <span className="watch-result-state">{result.id === currentId ? '● Playing' : 'Queued ✓'}</span> : <button className="watch-queue-add" aria-label={'Add to queue · ' + result.title} disabled={Boolean(queueBusy) || !desktopCue.connected} onClick={() => void queueVideo(result)}><Plus size={16}/><span>Queue</span></button>)}
        </li>)}
      </ul>}
      {searching ? <LoadingStatus className="video-search-status">{results ? 'Loading more videos…' : 'Searching YouTube…'}</LoadingStatus>
        : hasMore && <button type="button" className="button button-outline video-search-more"
          disabled={Boolean(selected)} onClick={loadMore}>More results</button>}
    </div>

  if (desktopCue && upload) return <WatchCue access={desktopCue} back={back}
    initiallyUpload={upload.initiallyOpen} busy={upload.busy} searching={searching} selecting={Boolean(selected)}
    query={query} edit={setQuery} search={() => void fetchPage()} playLink={value => void playLink(value)}
    resetSearch={() => {
      request.current?.abort()
      request.current = null
      setSearching(false)
      setResults(null)
      setNextPage(null)
      setError('')
      setLinkError('')
    }}
    showResults={results !== null || searching || Boolean(error)} results={resultList}
    linkError={linkError} uploadError={upload.error} share={upload.share} sharePrivate={upload.sharePrivate} />

  const content = <>
    {upload ? <div className="video-picker-heading">
      <StageModeHeading icon={Clapperboard} title="Watch a video" titleId={titleId} back={back} />
    </div>
      : <header className="stage-mode-heading">
        <div className="stage-mode-title">
          <span className="stage-mode-mark"><Clapperboard size={23} aria-hidden="true" /></span>
          <h2 id={titleId}>Search videos</h2>
        </div>
        <button type="button" className="icon-button dialog-close" data-tv-back onClick={close}
          disabled={Boolean(selected)} aria-label="Close video search"><X size={19} /></button>
      </header>}
    <div className="video-search-providers room-tabs" role={inStage ? 'tablist' : 'group'} aria-label="Search source" onKeyDown={event => {
      if (!inStage || tabBusy) return
      const index = tabs.findIndex(option => option === provider)
      const nextIndex = event.key === 'ArrowRight' ? (index + 1) % tabs.length
        : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length
        : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
      const next = tabs[nextIndex]
      if (!next) return
      event.preventDefault()
      chooseProvider(next)
      event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus()
    }}>
      {tabs.map(option => {
        const { icon: Icon, label } = sources[option]
        return <button key={option} type="button" className="video-source-tab"
        role={inStage ? 'tab' : undefined} id={inStage ? `${panelId}-${option}` : undefined}
        tabIndex={inStage ? provider === option ? 0 : -1 : undefined}
        aria-controls={inStage ? panelId : undefined} aria-selected={inStage ? provider === option : undefined}
        aria-pressed={inStage ? undefined : provider === option} disabled={tabBusy}
        onClick={() => chooseProvider(option)}><Icon size={16} aria-hidden="true" />{label}</button>
      })}
    </div>
    <div key={provider} className={inStage ? 'stage-view-enter video-picker-tab' : 'video-picker-tab'}
      id={inStage ? panelId : undefined} role={inStage ? 'tabpanel' : undefined} aria-labelledby={inStage ? `${panelId}-${provider}` : undefined}>
    {provider === 'upload' && upload ? <div className="video-picker-section">
      <span className="stage-mode-mark"><FileUp size={24} aria-hidden="true" /></span>
      <h3>Share a video file</h3>
      <p>Share live or send an encrypted original MP4 or WebM up to 2 GiB.</p>
      {upload.filename && <span className="stage-filename" title={upload.filename}>{upload.filename}</span>}
      <div className="stage-prompt-actions">
        <button type="button" className={`button ${upload.filename ? 'button-outline' : 'button-primary'}`}
          disabled={upload.busy} onClick={upload.choose}>
          <FileUp size={16} aria-hidden="true" /> {upload.filename ? 'Choose another file' : 'Choose video file'}
        </button>
        {upload.filename && <>
          <button type="button" className="button button-primary" disabled={upload.busy} onClick={upload.sharePrivate}>
            <Play size={16} aria-hidden="true" /> {upload.busy ? 'Preparing video…' : 'Share encrypted original'}
          </button>
          <button type="button" className="button button-outline" disabled={upload.busy} onClick={upload.share}>Share live</button>
        </>}
      </div>
      {upload.error && <p className="notice" role="alert">{upload.error}</p>}
    </div> : provider === 'link' ? linkForm : <>
      <form className="video-keyword-form" onSubmit={search}>
        <label className="sr-only" htmlFor={inputId}>Video title or keywords</label>
        <div className="video-search-input">
          <div className="video-keyword-field">
            <Search size={17} aria-hidden="true" />
            <input ref={input} id={inputId} type="search" enterKeyHint="search" value={query} maxLength={120} required
              placeholder="Search YouTube by title or keyword"
              onChange={event => setQuery(event.target.value)} />
          </div>
          <button className="button button-primary" disabled={query.trim().length < 2 || searching || Boolean(selected)}>
            Search
          </button>
        </div>
      </form>
    </>}
    {idleSearch && provider === 'youtube' && <div className="video-search-guide">
      <div>
        <h3>Find something to watch</h3>
        <p>Search by title or keyword, then choose a result to play it for the room.</p>
      </div>
      <ProgressiveImage src="/cinema/twin-set.webp" alt="" width={140} height={96} />
    </div>}
    {provider === 'youtube' && resultList}
    </div>
  </>
  if (upload) return <section className="video-picker-page stage-mode-panel stage-view-enter" aria-labelledby={titleId}>{content}</section>
  return <dialog ref={dialog} className="invite-dialog video-search-dialog" aria-labelledby={titleId}
    onClick={dismissDialogBackdrop} onCancel={event => { event.preventDefault(); if (!selected) close() }}>{content}</dialog>
}
