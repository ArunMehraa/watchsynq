// Landmarks measured on the uncropped 500 × 281 artwork previews.
export type Point = { x: number; y: number }
export const clamp = (v: number) => Math.max(0, Math.min(1, v))
export function phase(p: number, from: number, to: number) {
  const t = clamp((p - from) / (to - from))
  return t * t * (3 - 2 * t)
}
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
// Both chapter frames use object-fit: cover with a centered object position.
export function artwork(img: HTMLImageElement, canvas: DOMRect) {
  const box = img.getBoundingClientRect()
  const scale = Math.max(box.width / 500, box.height / 281)
  const x = box.left - canvas.left + (box.width - 500 * scale) / 2
  const y = box.top - canvas.top + (box.height - 281 * scale) / 2
  return (p: Point) => ({ x: x + p.x * scale, y: y + p.y * scale })
}


// The inner spans enter and their parent lines leave, so adjacent transitions
// can release their own styles independently when the scroll direction changes.
export function chapterCopy(section: HTMLElement, entering: boolean) {
  const lines = Array.from(section.querySelectorAll<HTMLElement>(entering ? '.cp-enter' : '.cp-line'))
  return {
    draw(p: number, start: number, end: number, reduced = false) {
      lines.forEach((line, i) => {
        const t = phase(p, start + i * .018, end + i * .018)
        const opacity = entering ? t : 1 - t
        line.style.opacity = String(opacity)
        if (!reduced) line.style.translate = '0 ' + ((entering ? 5 : -4) * (1 - opacity)) + 'px'
      })
    },
    reset() {
      for (const line of lines) {
        line.style.removeProperty('opacity')
        line.style.removeProperty('translate')
      }
    },
  }
}
