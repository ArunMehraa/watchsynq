import { useEffect, useRef, type RefObject } from 'react'
import { observeCanvas } from '../../visibleCanvas'
import { roots, type Reading } from './vocals'

export type Readings = Map<string, Reading & { at: number }>
export function VocalMeter({ peer, name, readings }: { peer: string; name: string; readings: RefObject<Readings> }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const el = canvas.current, ctx = el?.getContext('2d')
    if (!el || !ctx) return
    let level = 0
    const paint = (now: number, { width }: DOMRectReadOnly) => {
      const sample = readings.current.get(peer)
      const live = sample && now - sample.at < 250
      level += ((live ? Math.min(1, Math.sqrt(sample.level) * 1.8) : 0) - level) * 0.24
      const height = 32, dpr = Math.min(window.devicePixelRatio || 1, 2)
      if (el.width !== Math.round(width * dpr) || el.height !== Math.round(height * dpr)) {
        el.width = Math.round(width * dpr)
        el.height = Math.round(height * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, width, height)
      const note = live && sample.frequency > 0 ? Math.round(69 + 12 * Math.log2(sample.frequency / 440)) : null
      const speaking = String(Boolean(live && level > .09))
      if (el.dataset.live !== speaking) el.dataset.live = speaking
      ctx.fillStyle = '#e7c5a4'
      ctx.font = 'bold 15px monospace'
      ctx.fillText(note === null ? '—' : roots[(note + 120) % 12] + String(Math.floor(note / 12) - 1), 2, 21)
      const step = (width - 32) / 10
      for (let i = 0; i < 10; i++) {
        ctx.fillStyle = i >= level * 10 ? '#59493f' : i > 8 ? '#d98e75' : '#f2bc80'
        const bar = 5 + i * 2
        ctx.fillRect(32 + step * i, (height - bar) / 2, Math.max(1, step - 2), bar)
      }
    }
    return observeCanvas(el, paint, true, 32)
  }, [peer, readings])
  return <canvas className="karaoke-meter" ref={canvas} role="img" aria-label={name + ' live vocal pitch and level'} />
}

export function StageLevelMeter({ read, peer, label }: { read: (peer?: string) => number; peer?: string; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context) return
    return observeCanvas(element, () => {
      const level = read(peer)
      element.dataset.live = String(level > .015)
      context.clearRect(0, 0, 64, 18)
      for (let i = 0; i < 16; i++) {
        const height = 4 + i * .8
        context.fillStyle = i < Math.sqrt(level) * 16 ? '#f4c496' : '#554941'
        context.fillRect(i * 4, (18 - height) / 2, 2, height)
      }
    }, true, 64)
  }, [peer, read])
  return <canvas ref={canvas} width={64} height={18} className="karaoke-output-meter" role="img" aria-label={label} />
}
