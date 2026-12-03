import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react'
import { ChevronLeft, Download, MoreHorizontal, Pause, Play } from 'lucide-react'

type Point = { x: number; y: number }
type View = Point & { scale: number }
const fit: View = { scale: 1, x: 0, y: 0 }
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const middle = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

type Props = {
  src: string; author?: string; position: number; total: number; filename: string
  close: () => void; previous?: () => void; next?: () => void; remove?: () => void; end?: () => void
  playing: boolean; toggle?: () => void; status: string
}

export function GalleryImmersive({ src, author, position, total, filename, close, previous, next, remove, end, playing, toggle, status }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const image = useRef<HTMLImageElement>(null)
  const surface = useRef<HTMLDivElement>(null)
  const [chrome, setChrome] = useState(true)
  const [menu, setMenu] = useState(false)
  const [activity, setActivity] = useState(0)
  const [pose, setPose] = useState<View>(fit)
  const [failed, setFailed] = useState('')
  const view = useRef(fit)
  const points = useRef(new Map<number, Point>())
  const start = useRef<Point | null>(null)
  const multi = useRef(false)
  const lastTap = useRef<{ point: Point; time: number } | null>(null)
  const timer = useRef<number>(undefined)
  const tokenRef = useRef('')
  const closeRef = useRef(close)
  closeRef.current = close
  useLayoutEffect(() => {
    const node = dialog.current!
    const trigger = document.activeElement as HTMLElement | null
    node.showModal()
    const token = tokenRef.current ||= crypto.randomUUID()
    if (history.state?.galleryViewer !== token) history.pushState({ ...history.state, galleryViewer: token }, '')
    const back = () => { if (history.state?.galleryViewer !== token) closeRef.current() }
    window.addEventListener('popstate', back)
    return () => {
      window.removeEventListener('popstate', back)
      node.close()
      queueMicrotask(() => {
        if (!node.open && history.state?.galleryViewer === token) history.back()
      })
      trigger?.focus({ preventScroll: true })
    }
  }, [])
  useLayoutEffect(() => {
    view.current = fit
    setPose(fit)
    points.current.clear()
    start.current = null
    lastTap.current = null
    window.clearTimeout(timer.current)
  }, [src])
  useEffect(() => () => window.clearTimeout(timer.current), [])
  useEffect(() => {
    if (menu || !chrome) return
    const timer = window.setTimeout(() => setChrome(false), 3000)
    return () => window.clearTimeout(timer)
  }, [menu, chrome, activity])

  function apply(value: View) {
    const area = surface.current!, photo = image.current
    if (!photo) return
    const x = Math.max(0, (photo.offsetWidth * value.scale - area.clientWidth) / 2)
    const y = Math.max(0, (photo.offsetHeight * value.scale - area.clientHeight) / 2)
    view.current = { scale: value.scale, x: Math.min(x, Math.max(-x, value.x)), y: Math.min(y, Math.max(-y, value.y)) }
    setPose(view.current)
  }
  function zoom(scale: number, from: Point, to: Point) {
    const rect = surface.current!.getBoundingClientRect()
    const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2
    const v = view.current, ratio = scale / v.scale
    apply({ scale, x: to.x - cx - (from.x - cx - v.x) * ratio, y: to.y - cy - (from.y - cy - v.y) * ratio })
  }
  function point(e: PointerEvent): Point { return { x: e.clientX, y: e.clientY } }
  function down(e: PointerEvent<HTMLDivElement>) {
    e.currentTarget.setPointerCapture(e.pointerId)
    if (!points.current.size) { multi.current = false; start.current = point(e) }
    else { multi.current = true; window.clearTimeout(timer.current); lastTap.current = null }
    points.current.set(e.pointerId, point(e))
  }
  function move(e: PointerEvent) {
    const old = points.current.get(e.pointerId)
    if (!old) return
    const other = [...points.current].find(([id]) => id !== e.pointerId)?.[1]
    const p = point(e), v = view.current
    if (other) zoom(Math.min(4, Math.max(1, v.scale * distance(p, other) / Math.max(1, distance(old, other)))), middle(old, other), middle(p, other))
    else if (v.scale > 1) apply({ scale: v.scale, x: v.x + p.x - old.x, y: v.y + p.y - old.y })
    points.current.set(e.pointerId, p)
  }
  function up(e: PointerEvent) {
    if (!points.current.delete(e.pointerId) || multi.current || !start.current) return
    const p = point(e), dx = p.x - start.current.x, dy = p.y - start.current.y
    if (Math.hypot(dx, dy) < 10) {
      const last = lastTap.current
      window.clearTimeout(timer.current)
      if (last && performance.now() - last.time < 300 && distance(p, last.point) < 32) {
        lastTap.current = null
        zoom(view.current.scale > 1 ? 1 : 2.2, p, p)
      } else {
        lastTap.current = { point: p, time: performance.now() }
        timer.current = window.setTimeout(() => { setMenu(false); setChrome(v => !v) }, 300)
      }
    } else if (view.current.scale === 1) {
      if (dy > 70 && dy > Math.abs(dx) * 1.4) close()
      else if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.4) (dx < 0 ? next : previous)?.()
    }
  }
  return <dialog ref={dialog} className="gallery-immersive" aria-label="Fullscreen photo viewer" data-chrome={chrome || menu}
    onPointerDown={() => setActivity(a => a + 1)} onKeyDown={e => {
      setChrome(true); setActivity(a => a + 1)
      if (e.key === 'ArrowLeft') previous?.()
      if (e.key === 'ArrowRight') next?.()
      if (e.key.startsWith('Arrow')) { e.preventDefault(); e.stopPropagation() }
    }} onCancel={e => { e.preventDefault(); if (menu) setMenu(false); else close() }}>
    <div className="gallery-gesture-area" ref={surface} onPointerDown={down} onPointerMove={move} onPointerUp={up}
      onPointerCancel={e => { points.current.delete(e.pointerId); multi.current = true }}>
      {src && failed !== src ? <img ref={image} src={src} alt={author ? 'Photo added by ' + author : 'Shared photo'} draggable={false}
        onError={() => setFailed(src)} style={{ transform: `translate(${pose.x}px,${pose.y}px) scale(${pose.scale})` }} /> : <p>{failed && failed === src ? 'Photo unavailable' : status}</p>}
    </div>
    <header className="gallery-chrome"><button onClick={close}><ChevronLeft/> Gallery</button>
      <output>{String(position).padStart(2,'0')} / {total}</output><div>
      {src && <a href={src} download={filename} aria-label="Download photo"><Download/></a>}
      {(remove || end) && <button aria-label="Photo options" aria-expanded={menu} onClick={() => setMenu(!menu)}><MoreHorizontal/></button>}</div>
      {menu && <aside>{remove && <button onClick={() => { setMenu(false); remove() }}>Delete photo</button>}
        {end && <button onClick={() => { close(); end() }}>End gallery</button>}</aside>}
    </header>
    <footer className="gallery-chrome"><span>{author ? 'Added by ' + author : 'Shared memory roll'}</span>
      <button aria-label="Reset photo zoom" onClick={() => apply(fit)}>{pose.scale.toFixed(1)}×</button>
      {toggle && <button onClick={toggle} aria-label={playing ? 'Pause slideshow' : 'Play slideshow'}>{playing ? <Pause/> : <Play/>}</button>}
      <div className="gallery-ticks" aria-hidden="true"><i style={{ left: (position - 1) / Math.max(1, total - 1) * 100 + '%' }}/></div>
    </footer>
  </dialog>
}
