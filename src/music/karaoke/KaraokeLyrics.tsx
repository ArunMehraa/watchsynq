import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { parseLrc } from '../Lyrics'
import { fitsKaraokeLyrics, karaokeLyrics, type LyricsQuery } from './lyrics'

type Props = {
  id: string
  position: number
  credits: LyricsQuery
  duration: number
  host: boolean
  visible: boolean
  onSeek?: (position: number) => void
  embedded: string | null | undefined
  text?: string
  share: (text: string, automatic: boolean) => void
}

export function KaraokeLyrics({ id, position, credits, duration, host, visible, onSeek, embedded, text, share }: Props) {
  const [open, setOpen] = useState(true)
  const [offset, setOffset] = useState(0)
  const [active, setActive] = useState(-1)
  const [status, setStatus] = useState('')
  const [query, setQuery] = useState<LyricsQuery>()
  const [lastQuery, setLastQuery] = useState<LyricsQuery>()
  const [editing, setEditing] = useState(false)
  const [manual, setManual] = useState(false)
  const resumeTimer = useRef<number>(undefined)
  function inspectLines() {
    setManual(true)
    window.clearTimeout(resumeTimer.current)
    resumeTimer.current = window.setTimeout(() => setManual(false), 4500)
  }
  useEffect(() => () => window.clearTimeout(resumeTimer.current), [])
  const formId = useId()
  const searchButton = useRef<HTMLButtonElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const viewport = useRef<HTMLUListElement>(null)
  const shareRef = useRef(share)
  shareRef.current = share

  const hasLyrics = Boolean(text)
  const seconds = Math.round(duration)
  const { title, artist } = credits
  useEffect(() => {
    if (!host || (!query && (hasLyrics || lastQuery || embedded === undefined || !seconds))) return
    if (!query && embedded) {
      shareRef.current(embedded, true)
      setStatus('')
      return
    }

    const search = query ?? { title, artist }
    if (!search.title) return
    const controller = new AbortController()
    const timeout = window.setTimeout(() => {
      controller.abort()
      setStatus('Lyrics lookup timed out. Try searching again.')
    }, 12000)
    setStatus('Finding lyrics…')
    void karaokeLyrics(search, seconds, controller.signal).then(result => {
      if (controller.signal.aborted) return
      if (result) {
        shareRef.current(result, !query)
        if (query) {
          setQuery(undefined)
          setEditing(false)
          setOpen(true)
          searchButton.current?.focus({ preventScroll: true })
        }
      }
      setStatus(result ? '' : 'No matching lyrics found. Try the original song title and artist, or add a timed .lrc file.')
    }).catch(() => { if (!controller.signal.aborted) setStatus('Lyrics lookup is unavailable.') }).finally(() => window.clearTimeout(timeout))
    return () => { window.clearTimeout(timeout); controller.abort() }
  }, [host, query, lastQuery, title, artist, seconds, hasLyrics, embedded])

  useEffect(() => {
    if (editing) titleInput.current?.focus()
  }, [editing])

  const positionRef = useRef(position)
  positionRef.current = position
  const lines = useMemo(() => parseLrc(text ?? ''), [text])
  useEffect(() => {
    if (!visible || !open || !lines.length) return
    let frame = 0
    let previous = -2
    function tick() {
      const ms = positionRef.current * 1000 + offset
      let lo = 0
      let hi = lines.length
      while (lo < hi) {
        const mid = (lo + hi) >>> 1
        if (lines[mid]!.timeMs <= ms) lo = mid + 1
        else hi = mid
      }
      if (lo - 1 !== previous) {
        previous = lo - 1
        setActive(previous)
      }
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [lines, id, open, offset, visible])

  useEffect(() => {
    const list = viewport.current
    if (!visible || !open || !list || manual) return
    function center() {
      if (!list) return
      const line = list.children[Math.max(0, active)] as HTMLElement | undefined
      if (!line) return
      const top = line.offsetTop + (line.offsetHeight - list.clientHeight) / 2
      const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches && Math.abs(list.scrollTop - top) < list.clientHeight
      list.scrollTo({ top, behavior: smooth ? 'smooth' : 'instant' })
    }
    const observer = new ResizeObserver(center)
    observer.observe(list)
    center()
    return () => observer.disconnect()
  }, [active, lines, open, visible, manual])

  const draft = lastQuery ?? credits
  return <section className="karaoke-lyrics" aria-label="Karaoke lyrics">
    <details className="karaoke-lyric-tools"><summary>Lyric options</summary><div className="karaoke-actions">
      <button type="button" aria-pressed={open} onClick={() => setOpen(!open)}>Lyrics</button>
      {open && lines.length > 0 && <>
        <button type="button" aria-label="Show lyrics half a second later" onClick={() => setOffset(value => value - 500)}>−0.5 s</button>
        <output>{(offset / 1000).toFixed(1)} s</output>
        <button type="button" aria-label="Show lyrics half a second earlier" onClick={() => setOffset(value => value + 500)}>+0.5 s</button>
      </>}
      {host && <>
        <button ref={searchButton} type="button" aria-expanded={editing} aria-controls={formId}
          onClick={() => setEditing(value => !value)}><Search size={16} aria-hidden="true" /> Search lyrics</button>
        <label className="karaoke-lrc">Timed lyrics file<input type="file" accept=".lrc" onChange={async event => {
          const input = event.currentTarget
          const file = input.files?.[0]
          input.value = ''
          if (!file) return
          try {
            const value = file.size <= 12000 ? await file.text() : ''
            if (!parseLrc(value).length || !fitsKaraokeLyrics(value)) {
              setStatus('Choose a timed .lrc file under 12 KB.')
              return
            }
            setQuery(undefined)
            shareRef.current(value, false)
            setEditing(false)
            setOpen(true)
            setStatus('')
          } catch { setStatus('Could not read the lyrics file.') }
        }} /></label>
      </>}
    </div>
    {editing && <form id={formId} className="karaoke-lyrics-search" aria-label="Search lyrics" onSubmit={event => {
      event.preventDefault()
      const data = new FormData(event.currentTarget)
      const search = { title: String(data.get('title')).trim(), artist: String(data.get('artist')).trim() }
      if (!search.title) return
      setLastQuery(search)
      setQuery(search)
    }}>
      <label>Song title<input ref={titleInput} name="title" required defaultValue={draft.title} /></label>
      <label>Artist<input name="artist" placeholder="Optional" defaultValue={draft.artist} /></label>
      <div className="karaoke-actions">
        <button type="submit" className="karaoke-primary">Find lyrics</button>
        <button type="button" onClick={() => {
          setEditing(false)
          if (query) setStatus('')
          setQuery(undefined)
          searchButton.current?.focus({ preventScroll: true })
        }}>Cancel</button>
      </div>
    </form>}
    </details>
    {status && <p className="karaoke-lyrics-status" role="status">{status}</p>}
    {open && (lines.length ? <div className="karaoke-lyric-window">{active < 0 && lines[0]!.timeMs > 0 && <small className="karaoke-intro-count">
      First line in {Math.max(1, Math.ceil((lines[0]!.timeMs - offset) / 1000 - position))}s</small>}<ul className="karaoke-lines" ref={viewport} aria-label="Timed lyrics" tabIndex={0}
      onWheel={inspectLines} onTouchMove={inspectLines} onKeyDown={event => {
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) inspectLines()
      }}>
      {lines.map((line, index) => <li key={index} data-distance={Math.min(3, Math.abs(index - active))}
        aria-current={index === active ? 'step' : undefined}>
        {onSeek ? <button type="button" tabIndex={index === Math.max(0, active) ? 0 : -1}
          onClick={() => { setManual(false); onSeek(Math.min(duration, Math.max(0, (line.timeMs - offset) / 1000))) }}>{line.text || '♪'}</button> :
          <span>{line.text || '♪'}</span>}
      </li>)}
    </ul>{manual && <button className="karaoke-resync" onClick={() => setManual(false)}>Sync to current line</button>}</div> : text ? <>
      <p className="karaoke-lyrics-status">These lyrics have no timing. {host && 'Add a timed .lrc file to follow the backing track.'}</p>
      <div className="karaoke-plain" tabIndex={0}>{text}</div>
    </> : !status && <p>Lyrics will appear here when available.</p>)}
  </section>
}
