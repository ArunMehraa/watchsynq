/** Schedule visual sampling only while the canvas can contribute a frame. */
export function observeCanvas(canvas: HTMLCanvasElement, paint: (time: number, size: DOMRectReadOnly) => void, continuous: boolean | (() => boolean), interval: number) {
  const doc = canvas.ownerDocument
  const reduced = doc.defaultView!.matchMedia('(prefers-reduced-motion: reduce)')
  let size: DOMRectReadOnly | undefined
  let visible = false
  let frame = 0
  let last = -Infinity
  function tick(time: number) {
    frame = 0
    if (!visible || doc.hidden || !size?.width || !size.height) return
    if (time - last >= (reduced.matches ? Math.max(interval, 120) : interval)) { paint(time, size); last = time }
    if (typeof continuous === 'function' ? continuous() : continuous) frame = requestAnimationFrame(tick)
  }
  function refresh() {
    cancelAnimationFrame(frame)
    last = -Infinity
    if (visible && !doc.hidden) frame = requestAnimationFrame(tick)
  }
  const intersection = new IntersectionObserver(([entry]) => { visible = !!entry?.isIntersecting; refresh() })
  const resize = new ResizeObserver(([entry]) => { size = entry?.contentRect; refresh() })
  intersection.observe(canvas)
  resize.observe(canvas)
  doc.addEventListener('visibilitychange', refresh)
  return () => {
    cancelAnimationFrame(frame)
    resize.disconnect()
    intersection.disconnect()
    doc.removeEventListener('visibilitychange', refresh)
  }
}
