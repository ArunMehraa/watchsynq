import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ArrowRight, FileUp, Link2, Search, Upload, X } from 'lucide-react'
import { privateVideoTypes } from './roomFileTransfer'
import { maxProgressiveVideo } from './privateVideoRanges'
import './watch-cue.css'

type Source = 'auto' | 'youtube' | 'link' | 'upload'
export type WatchCueAccess = {
  phone?: boolean
  hidden?: boolean
  queueOnly?: boolean
  file: File | null
  pick: (file: File | null) => void
  connected: boolean
  fileReady: boolean
}

type Props = {
  access: WatchCueAccess
  back?: ReactNode
  initiallyUpload: boolean
  busy: boolean
  searching: boolean
  selecting: boolean
  query: string
  edit: (value: string) => void
  search: () => void
  playLink: (value: string) => void
  resetSearch: () => void
  showResults: boolean
  results: ReactNode
  linkError: string
  uploadError: string
  share: () => void
  sharePrivate: () => void
}

function isLink(text: string) {
  return /^(?:[a-z][a-z\d+.-]*:\/\/|www\.|(?:[\w-]+\.)+[a-z]{2,}(?:[/:?#]|$))/i.test(text.trim())
}

function supportsEncrypted(file: File) {
  return privateVideoTypes.has(file.type) || /\.(mp4|webm)$/i.test(file.name)
}

export function WatchCue({ access, back, initiallyUpload, busy, searching, selecting, query, edit, search,
  playLink, resetSearch, showResults, results, linkError, uploadError, share, sharePrivate }: Props) {
  const [source, setSource] = useState<Source>(initiallyUpload ? 'upload' : 'auto')
  const [dragging, setDragging] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [hideError, setHideError] = useState(false)
  const [encrypted, setEncrypted] = useState(() => !access.file || supportsEncrypted(access.file))
  const depth = useRef(0)
  const field = useRef<HTMLInputElement>(null)
  const files = useRef<HTMLInputElement>(null)
  const heading = useId()
  const file = source === 'upload' ? access.file : null
  const kind = source === 'upload' || source === 'link' ? source : isLink(query) ? 'link' : 'youtube'
  const pending = selecting || busy
  const needsConnection = kind === 'link' || Boolean(file)
  const canSubmit = !pending && !searching && (!needsConnection || access.connected) && (!file || access.fileReady)
  const expandedResults = kind === 'youtube' && showResults
  const status = feedback || (!hideError && (kind === 'upload' ? uploadError : linkError)) || (selecting ? 'Opening video…' : busy ? 'Preparing video…' :
    !access.connected ? 'Reconnecting to the room…' : kind === 'upload' && !access.fileReady ? 'Connecting to file sharing…' : '')

  useEffect(() => {
    if (!dragging) return
    const dismiss = () => { depth.current = 0; setDragging(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') dismiss() }
    window.addEventListener('keydown', escape)
    window.addEventListener('dragend', dismiss)
    window.addEventListener('blur', dismiss)
    return () => {
      window.removeEventListener('keydown', escape)
      window.removeEventListener('dragend', dismiss)
      window.removeEventListener('blur', dismiss)
    }
  }, [dragging])

  function reset() {
    depth.current = 0
    setDragging(false)
    setFeedback('')
    setHideError(true)
    resetSearch()
  }

  function clear() {
    reset()
    edit('')
    setSource('auto')
    if (file) access.pick(null)
    field.current?.focus()
  }

  function selectSource(value: Source) {
    reset()
    setSource(value)
    edit('')
    if (value === 'upload') files.current?.click()
    else field.current?.focus()
  }

  function pick(file: File) {
    if (access.queueOnly) return
    reset()
    setSource('upload')
    access.pick(null)
    if (!file.size || (!file.type.startsWith('video/') && !/\.(?:mp4|webm|mkv|mov|m4v|ogv|avi)$/i.test(file.name))) {
      setFeedback('Choose a nonempty video file.')
      return
    }
    if (file.size > maxProgressiveVideo) { setFeedback('Choose a video up to 2 GiB.'); return }
    setEncrypted(supportsEncrypted(file))
    access.pick(file)
  }

  function submit() {
    if (access.queueOnly && kind !== 'youtube') return
    if (!canSubmit) return
    setFeedback('')
    setHideError(false)
    if (kind === 'upload') {
      if (!file) files.current?.click()
      else if (encrypted) sharePrivate()
      else share()
    } else if (!query.trim()) field.current?.focus()
    else if (kind === 'link') playLink(query.trim())
    else if (query.trim().length < 2 || query.trim().length > 120) setFeedback('Enter between 2 and 120 characters to search YouTube.')
    else search()
  }

  const cta = kind === 'upload' ? file ? encrypted ? 'Send & play' : 'Start' : 'Choose File'
    : kind === 'link' || (source === 'auto' && !query.trim()) ? 'Play' : 'Search'
  const placeholder = source === 'upload' ? 'Choose or drop a video file…' : source === 'link' ? 'Paste a video or website URL…'
    : source === 'youtube' ? 'Search YouTube by title or keyword…' : 'Search YouTube, paste a video link, or drop a file…'

  return <section className="watch-cue" hidden={access.hidden} data-results={expandedResults || undefined} aria-labelledby={heading}
    onKeyDown={event => {
      if (event.key !== 'Escape' || pending) return
      event.preventDefault()
      event.stopPropagation()
      clear()
    }}
    onDragEnter={event => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      if (!pending) { depth.current++; setDragging(true) }
    }}
    onDragOver={event => {
      if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = pending ? 'none' : 'copy' }
    }}
    onDragLeave={() => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragging(false) }}
    onDrop={event => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      depth.current = 0
      setDragging(false)
      if (pending) return
      if (event.dataTransfer.files.length === 1) pick(event.dataTransfer.files[0]!)
      else setFeedback('Drop one video at a time.')
    }}>
    {back && !(access.phone && expandedResults) && <div className="watch-cue-back">{back}</div>}
    <div className="watch-cue-stack">
      {access.phone && expandedResults && <button className="watch-search-back" aria-label="Back to Watch search home" onClick={clear}>←</button>}
      <header><p className="watch-cue-kicker">Watch together · {expandedResults ? 'YouTube search' : access.phone ? 'Private cinema' : 'Ready to cue'}</p>
        <h2 id={heading}>Cue the <em>evening.</em></h2>{access.phone && <p>Search YouTube, paste any link, or upload a video to watch in sync.</p>}</header>
      <form className="watch-omnibar" aria-busy={searching || pending} data-busy={searching || pending || undefined} aria-label="Choose a video source" onSubmit={event => { event.preventDefault(); submit() }}>
        {kind === 'upload' ? <FileUp /> : kind === 'link' ? <Link2 /> : <Search />}
        <input ref={field} aria-label={kind === 'upload' ? 'Selected video file' : 'Search YouTube or enter a video URL'} autoComplete="off" spellCheck={false} maxLength={2048}
          placeholder={access.phone && source === 'auto' ? 'Search YouTube or paste URL…' : placeholder} value={source === 'upload' ? access.file?.name ?? '' : query} readOnly={source === 'upload'} disabled={pending}
          onChange={event => {
            if (!access.phone || !expandedResults) reset()
            edit(event.target.value)
          }} />
        {query && kind !== 'upload' && <button type="button" className="watch-clear" disabled={pending} onClick={clear} aria-label="Clear search or link"><X size={16} /></button>}
        <button type="submit" disabled={!canSubmit}>{cta}<ArrowRight aria-hidden="true" size={18} /></button>
      </form>
      <div className="watch-cue-sources" role="group" aria-label="Video sources">
        <button type="button" aria-pressed={kind === 'youtube'} disabled={pending} onClick={() => selectSource('youtube')}>{access.phone && !expandedResults ? 'YouTube' : 'YouTube search'}</button>
        <button hidden={access.queueOnly} type="button" aria-pressed={kind === 'link'} disabled={pending} onClick={() => selectSource('link')}>{access.phone && !expandedResults ? 'Paste URL' : 'Paste any URL'}</button>
        <button hidden={access.queueOnly} type="button" aria-pressed={kind === 'upload'} disabled={pending} onClick={() => selectSource('upload')}><Upload size={15} />{access.phone ? 'Upload file' : 'Upload MP4 / WebM'} <span>(up to 2 GiB · live or encrypted)</span></button>
      </div>
      {access.phone && !expandedResults && <small>MP4, WebM up to 2 GB · Frame-accurate room sync</small>}
      <input ref={files} type="file" hidden accept="video/*,.mp4,.webm,.mkv,.mov" aria-label="Choose video to share"
        onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ''; if (file) pick(file) }} />
      {file && <div className="watch-file" role="group" aria-label="Video sharing method">
        <small>{(file.size / 1024 ** 2).toLocaleString(undefined, {maximumFractionDigits: 1})} MiB</small>
        <button type="button" disabled={pending} aria-pressed={!encrypted} onClick={() => setEncrypted(false)}>Live stream</button>
        <button type="button" disabled={pending || !supportsEncrypted(file)}
          aria-pressed={encrypted} onClick={() => setEncrypted(true)}>Encrypted original</button>
        <button type="button" disabled={pending} aria-label="Remove file" onClick={() => { access.pick(null); reset() }}><X size={15} /></button>
      </div>}
      <p className="watch-cue-status" role="status" aria-live="polite">{status}</p>
    </div>
    {expandedResults && results}
    {dragging && <div className="watch-drop" role="status"><FileUp /><strong>Drop video file to cue</strong><span>Up to 2 GiB · live or encrypted</span></div>}
  </section>
}
