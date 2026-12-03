import { ProgressiveImage } from '../ProgressiveImage'
import { useEffect, useEffectEvent, useRef, useState, type DragEvent } from 'react'
import { ChevronLeft, ChevronRight, Download, Grid3X3, Play, Pause, Trash2, Image as Photo, Maximize, Minimize, Plus } from 'lucide-react'
import type { useExhibition } from './useExhibition'
import { GalleryWire } from './GalleryWire'
import { GalleryImmersive } from './GalleryImmersive'
import { useConfirmation } from './useConfirmation'
import './gallery-stage.css'
import './mobile-gallery.css'

type Gallery = ReturnType<typeof useExhibition>
type Print = Gallery['prints'][number]

function ContactPrint({ print, index, current, select, grid, transfer }: {
  grid?: boolean; transfer?: Gallery['transferStatus']; print: Print; index: number; current: boolean; select?: () => void
}) {
  const tile = useRef<HTMLButtonElement>(null)
  const [thumb, setThumb] = useState('')
  // Keep a small local contact print after the viewer releases the full-size peer image.
  useEffect(() => {
    if (!print.blob || thumb) return
    const source = URL.createObjectURL(print.blob)
    const image = new Image()
    image.decoding = 'async'
    image.onload = () => {
      const scale = Math.min(1, 260 / Math.max(image.naturalWidth, image.naturalHeight))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
      const ctx = canvas.getContext('2d')
      if (ctx) { ctx.drawImage(image, 0, 0, canvas.width, canvas.height); setThumb(canvas.toDataURL('image/webp', .78)) }
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); image.src = source }
    }, {root: tile.current?.parentElement, rootMargin: '180px'})
    if (tile.current) observer.observe(tile.current)
    return () => { observer.disconnect(); image.onload = null; URL.revokeObjectURL(source) }
  }, [print.blob, thumb])
  useEffect(() => {
    if (!current || !tile.current) return
    const el = tile.current, strip = el.parentElement
    if (grid && strip) {
      const offset = el.getBoundingClientRect().top - strip.getBoundingClientRect().top
      if (offset < 0 || offset + el.offsetHeight > strip.clientHeight) strip.scrollTop += offset - (strip.clientHeight - el.offsetHeight) / 2
      return
    }
    if (!strip || strip.scrollWidth <= strip.clientWidth) return
    const offset = el.getBoundingClientRect().left - strip.getBoundingClientRect().left
    if (offset < 0 || offset + el.offsetWidth > strip.clientWidth)
      strip.scrollBy({ left: offset - (strip.clientWidth - el.offsetWidth) / 2,
        behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }, [current, grid])
  return <button ref={tile} type="button" className="gallery-contact" aria-label={`Photo ${index + 1}`}
    aria-current={current ? 'true' : undefined} disabled={!select} onClick={select}>
    {thumb ? <ProgressiveImage loading="lazy" src={thumb} alt="" decoding="async"/> : <span>{String(index + 1).padStart(2, '0')}</span>}
    {transfer && <TransferMeter transfer={transfer}/>}
    <small className="gallery-frame-number" hidden>{String(index + 1).padStart(2, '0')}</small>
  </button>
}

function TransferMeter({transfer}: {transfer: NonNullable<Gallery['transferStatus']>}) {
  const text = transfer.purpose === 'upload' ? 'Sending photo' : 'Receiving photo'
  return <span className="gallery-meter" role="progressbar" aria-valuenow={transfer.percent} aria-valuemin={0} aria-valuemax={100} aria-label={text}>
    <svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="17" pathLength="100"/>
      <circle cx="20" cy="20" r="17" pathLength="100" strokeDasharray={`${transfer.percent} 100`}/></svg>
    <span>{text} · {transfer.percent}%</span>
  </span>
}

type Props = { phone?: boolean; online: boolean; gallery: Gallery; host: boolean; canAdd: boolean; connectionText: string; contributor: (peer: string) => string | undefined;
  end: () => void; fullscreen: boolean; toggleFullscreen?: () => void }

export function GalleryStage({phone = false, online, gallery, host, canAdd, connectionText, contributor, end, fullscreen, toggleFullscreen}: Props) {
  const state = gallery.state!
  const input = useRef<HTMLInputElement>(null)
  const depth = useRef(0)
  const [dragging, setDragging] = useState(false)
  const [warning, setWarning] = useState('')
  const [loaded, setLoaded] = useState('')
  const [broken, setBroken] = useState('')
  const { prints, url, transferStatus } = gallery
  const locked = !gallery.unlocked
  const firstQueued = host && !state.current ? prints[0] : undefined
  const [preview, setPreview] = useState<{blob: Blob; url: string} | null>(null)
  const queuedBlob = firstQueued?.blob
  useEffect(() => {
    if (!queuedBlob) { setPreview(null); return }
    const url = URL.createObjectURL(queuedBlob)
    setPreview({blob: queuedBlob, url})
    return () => URL.revokeObjectURL(url)
  }, [queuedBlob])
  const projection = url || (preview && preview.blob === queuedBlob ? preview.url : '')
  const current = prints.findIndex(print => print.id === state.current)
  const total = (state.shown?.length ?? (state.current ? 1 : 0)) + state.count
  const empty = !locked && !total
  const author = state.addedBy ?? firstQueued?.addedBy
  const by = author && contributor(author)
  const [grid, setGrid] = useState(false)
  const [immersive, setImmersive] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [pending, setPending] = useState<File[]>([])
  const [failure, setFailure] = useState('')
  const sending = useRef<File | null>(null)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const { ask, confirmation } = useConfirmation()
  const advance = useEffectEvent(() => {
    if (gallery.canGoNext) gallery.next()
    else if (prints[0]) gallery.selectPrint(prints[0].id)
  })
  useEffect(() => {
    if (!phone || !host || !online || !playing || total < 2) return
    const timer = window.setTimeout(() => advance(), 5000)
    return () => window.clearTimeout(timer)
  }, [phone, host, online, playing, total, state.current])
  useEffect(() => {
    if (!total) { setGrid(false); setImmersive(false); setPlaying(false) }
  }, [total])
  const showFirst = useEffectEvent(() => gallery.next())
  useEffect(() => {
    if (phone && host && online && !state.current && state.count) showFirst()
  }, [phone, host, online, state.current, state.count])
  const sendFile = useEffectEvent((file: File) => {
    sending.current = file
    function finish(message?: string) {
      if (message) { sending.current = null; setFailure(message) }
      else setPending(files => files.filter((_, i) => i !== 0))
    }
    gallery.clearError()
    const message = gallery.submit(file, finish)
    if (message) finish(message)
  })
  useEffect(() => {
    if (!pending.length) sending.current = null
    if (!pending[0] || failure || sending.current === pending[0] || !online || locked || gallery.busy) return
    if (!canAdd) { setFailure('The photo queue is full.'); return }
    sendFile(pending[0])
  }, [pending, failure, online, locked, gallery.busy, canAdd])
  async function remove() {
    const id = state.current
    if (id && host && online && await ask({ title: 'Delete photo?', message: 'Remove this photo from the shared roll?', action: 'Delete photo', destructive: true })) gallery.removePrint(id)
  }
  const position = Math.max(1, current + 1)
  const filename = 'Synq-photo-' + String(position).padStart(2, '0') + '.' + (prints[current]?.blob?.type.split('/')[1] || 'jpg')
  const toggle = host && online && total > 1 ? () => setPlaying(v => !v) : undefined
  const choose = () => input.current?.click()
  function add(files: FileList | null) {
    if (!canAdd || !files?.length) return
    if (phone) { const batch = Array.from(files); setPending(queue => [...queue, ...batch]); return }
    if (files.length !== 1) { setWarning('Add one photo at a time.'); return }
    setWarning('')
    gallery.submit(files[0])
  }
  function fileDrag(event: DragEvent) { return event.dataTransfer.types.includes('Files') }
  const error = warning || gallery.error
  let projectionStatus = state.current ? 'Receiving photo…' : 'Ready to show'
  if ((projection && projection === broken) || (state.current && gallery.error)) projectionStatus = 'Photo unavailable'
  return <section className="gallery-cinema" aria-label="Photo gallery" tabIndex={0} onKeyDown={event => {
      if (!host || locked || (phone && !online) || event.altKey || event.metaKey || event.ctrlKey) return
      if (event.key === 'ArrowLeft' && gallery.canGoBack) { event.preventDefault(); gallery.previous() }
      if (event.key === 'ArrowRight' && gallery.canGoNext) { event.preventDefault(); gallery.next() }
    }} data-phone={phone || undefined} data-grid={phone && grid || undefined} data-empty={empty || undefined}
    onDragEnter={event => { if (fileDrag(event)) { event.preventDefault(); depth.current++; setDragging(canAdd) } }}
    onDragOver={event => { if (fileDrag(event)) { event.preventDefault(); event.dataTransfer.dropEffect = canAdd ? 'copy' : 'none' } }}
    onDragLeave={() => { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragging(false) }}
    onDrop={event => { if (fileDrag(event)) { event.preventDefault(); depth.current = 0; setDragging(false); add(event.dataTransfer.files) } }}>
    <input hidden multiple={phone} type="file" ref={input} aria-label="Choose gallery photo" accept="image/jpeg,image/png,image/webp,image/gif,image/avif"
      onChange={event => { add(event.currentTarget.files); event.currentTarget.value = '' }}/>
    {phone && empty && <header className="gallery-phone-head"><h2>Photo Gallery</h2>{host && <button onClick={end}>End gallery</button>}</header>}
    {empty ? <div className="gallery-vacancy"><GalleryWire phone={phone}/>
      <div className="gallery-invitation"><p className="gallery-eyebrow">Shared memory roll</p>
        <h2>Hang the <em>first print.</em></h2>
        <p>A shared room album — anyone in the room can drop photos anytime.</p>
        <button className="gallery-add" disabled={!canAdd} onClick={choose}><Plus/> Add photos</button>
        <small>{phone && online ? total + ' photos in roll' : canAdd || gallery.busy ? 'Drag & drop anywhere or click to upload' : 'Waiting for the room connection…'}</small>
      </div></div> : locked ? <div className="gallery-wait" role="status"><Photo/><h3>Connecting to photo gallery</h3><p>{connectionText}</p></div> : <>
      <header className="gallery-tools">
        {phone && grid ? <div className="gallery-grid-heading"><h2>Memory Roll</h2><small>{total} {total === 1 ? 'print' : 'prints'} · shared album</small></div> : <div className="gallery-meta" aria-live="polite">{by ? <>Added by <strong>{by}</strong></> : 'Shared memory roll'}
          <span> · </span>{current >= 0 ? <><b>{String(current + 1).padStart(2,'0')}</b> / {String(total).padStart(2,'0')}</> : `${state.count} queued`}</div>}
        {!phone && toggleFullscreen && <button className="gallery-full" aria-label={fullscreen ? 'Exit fullscreen' : 'Fullscreen gallery'} title={fullscreen ? 'Exit fullscreen' : 'Fullscreen gallery'} onClick={toggleFullscreen}>{fullscreen ? <Minimize/> : <Maximize/>}</button>}
        {(!phone || grid) && <button className="gallery-add" disabled={!canAdd} onClick={choose}><Plus/> Add</button>}
        {phone && (grid ? <button aria-label="Return to photo" onClick={() => setGrid(false)}><ChevronLeft/></button> :
          host && <button onClick={end}>End</button>)}
      </header>
      <div className="gallery-projection" onTouchStart={e => {
        const t = e.touches[0]
        swipe.current = phone && e.touches.length === 1 && t ? { x: t.clientX, y: t.clientY } : null
      }} onTouchCancel={() => { swipe.current = null }} onTouchEnd={e => {
        const t = e.changedTouches[0], start = swipe.current
        swipe.current = null
        if (!start || !t || !host || !online) return
        const dx = t.clientX - start.x
        if (Math.abs(dx) < 42 || Math.abs(dx) < Math.abs(t.clientY - start.y) * 1.4) return
        if (dx < 0 && gallery.canGoNext) gallery.next()
        if (dx > 0 && gallery.canGoBack) gallery.previous()
      }}>
        {host && total > 1 && <button className="gallery-arrow prev" disabled={(phone && !online) || !gallery.canGoBack} aria-label="Previous photo" onClick={gallery.previous}><ChevronLeft/></button>}
        <div className="gallery-mat" aria-busy={Boolean(projection && loaded !== projection && broken !== projection)}>{projection && broken !== projection ? <img key={projection} src={projection} alt={`Shared photo${by ? ' added by '+by : ''}`}
          decoding="async" data-ready={loaded === projection} onLoad={() => setLoaded(projection)} onError={() => setBroken(projection)}/> : <div className="gallery-wait" role="status"><Photo/>
          <h3>{projectionStatus}</h3>
          {!state.current && !projection && (host ? <button className="gallery-add" onClick={gallery.next}>Show first photo</button> : <p>The room controller will show the next photo.</p>)}
          {projection && broken === projection && <p>This browser could not display the image.</p>}
        </div>}
          {projection && projection !== loaded && projection !== broken && <span className="gallery-decode" role="status">Opening photo…</span>}
          {firstQueued && projection && <button className="gallery-add gallery-present" onClick={gallery.next}>Show first photo</button>}
        </div>
        {host && total > 1 && <button className="gallery-arrow next" disabled={(phone && !online) || !gallery.canGoNext} aria-label="Next photo" onClick={gallery.next}><ChevronRight/></button>}
      </div>
      {phone && !grid && <nav className="gallery-actions" aria-label="Photo controls">
        {host && <button disabled={!toggle} aria-label={playing ? 'Pause slideshow' : 'Play slideshow'} aria-pressed={playing} onClick={toggle}>{playing ? <Pause/> : <Play/>}</button>}
        <button aria-label="Open Memory Roll" onClick={() => setGrid(true)}><Grid3X3/></button>
        {projection ? <a href={projection} download={filename} aria-label="Download photo"><Download/></a> : <button disabled aria-label="Download photo"><Download/></button>}
        {host && <button disabled={!online || !state.current} aria-label="Delete photo" onClick={() => void remove()}><Trash2/></button>}
        <button aria-label="Fullscreen photo" onClick={() => setImmersive(true)}><Maximize/></button>
        <button className="gallery-add" disabled={!canAdd} onClick={choose}><Plus/> Add</button>
      </nav>}
      {phone && grid && <p className="gallery-roll-label">Roll 01</p>}
      <div className="gallery-filmstrip" role="group" tabIndex={0} aria-label="Photos in roll">
        <button className="gallery-contact gallery-insert" disabled={!canAdd} onClick={choose} aria-label="Add photo"><Plus/></button>
        {transferStatus?.purpose === 'upload' && <TransferMeter transfer={transferStatus}/>}
        {prints.map((print, index) => <ContactPrint key={print.id} print={print} index={index} grid={phone && grid} transfer={phone && print.id === state.current && transferStatus?.purpose === 'download' ? transferStatus : null} current={print.id === state.current}
          select={host && (!phone || online) ? () => { gallery.selectPrint(print.id); setGrid(false) } :
            phone && grid && print.id === state.current ? () => setGrid(false) : undefined}/>)}
        {!host && state.count > 0 && <span className="gallery-pending">{state.count} queued</span>}
      </div></>}
    {transferStatus && (empty || locked || (!phone && transferStatus.purpose !== 'upload')) && <TransferMeter transfer={transferStatus}/>}
    {phone && pending.length > 0 && <div className="gallery-batch" role="status">
      <span>{pending[0]?.name} · {failure || (pending.length + ' remaining')}</span>
      {failure && <><button disabled={!canAdd} onClick={() => { gallery.clearError(); setFailure('') }}>Retry</button>
        <button onClick={() => { gallery.clearError(); setFailure(''); setPending(files => files.slice(1)) }}>Dismiss</button></>}
    </div>}
    {phone && immersive && total > 0 && <GalleryImmersive src={projection} author={by || undefined} position={position} total={total} filename={filename}
      status={projectionStatus} close={() => setImmersive(false)} previous={host && online && gallery.canGoBack ? gallery.previous : undefined}
      next={host && online && gallery.canGoNext ? gallery.next : undefined} remove={host && online && state.current ? remove : undefined}
      end={host ? end : undefined} playing={playing} toggle={toggle}/>}
    {confirmation}
    {error && !failure && <div className="gallery-warning" role="alert">{error}
      {!host && !locked && gallery.error && state.current && <button disabled={gallery.busy} onClick={gallery.retry}>Retry image</button>}
    </div>}
    <footer className="gallery-foot"><span>{!locked && `${total} ${total === 1 ? 'photo' : 'photos'} in roll`}</span>
      {host && <button onClick={end}>End gallery</button>}</footer>
    {dragging && canAdd && <div className="gallery-drop" role="status"><Plus/><strong>Drop to add to the roll</strong></div>}
  </section>
}
