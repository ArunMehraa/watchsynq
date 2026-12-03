import { useEffect, useRef } from 'react'

import { observeCanvas } from '../../visibleCanvas'

/** Draw the quiet trace once; sample the room's existing signal only during playback. */
export function ListeningWave({ analyser, playing, reducedMotion = false, bars }: {
  analyser: AnalyserNode | null; playing: boolean; reducedMotion?: boolean; bars?: number
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const samples = analyser && new Uint8Array(analyser.fftSize)
    function draw(_now: number, { width, height }: DOMRectReadOnly) {
      if (!canvas || !ctx) return
      const ratio = Math.min(devicePixelRatio || 1, 2)
      const w = Math.round(width * ratio), h = Math.round(height * ratio)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.clearRect(0, 0, width, height)
      const live = samples && analyser && playing
      if (live) analyser.getByteTimeDomainData(samples)
      const count = bars ?? Math.max(12, Math.floor(width / 4))
      const step = width / count
      ctx.lineWidth = Math.min(step * .54, 2.4)
      ctx.lineCap = 'round'
      ctx.shadowColor = '#efaa52'
      ctx.shadowBlur = 3
      for (let i = 0; i < count; i++) {
        const x = (i + .5) / count
        const envelope = bars ? Math.sin(x * Math.PI) : Math.exp(-((x - .27) ** 2) / .003) + .48 * Math.exp(-((x - .52) ** 2) / .009)
        let amplitude = .085
        if (live) {
          const start = Math.floor(i * samples.length / count)
          const end = Math.floor((i + 1) * samples.length / count)
          let peak = 0
          for (let j = start; j < end; j++) peak = Math.max(peak, Math.abs(samples[j]! - 128) / 128)
          amplitude += Math.min(.9, Math.sqrt(peak) * 1.5)
        }
        const contour = .76 + .24 * Math.cos(x * 95)
        const half = Math.max(.22, contour * envelope * amplitude * height * .47)
        ctx.strokeStyle = 'rgba(255,203,137,' + (.38 + .62 * Math.min(1, envelope + .16)) + ')'
        ctx.beginPath(); ctx.moveTo(x * width, height / 2 - half); ctx.lineTo(x * width, height / 2 + half); ctx.stroke()
      }
    }
    return observeCanvas(canvas, draw, Boolean(playing && analyser), reducedMotion ? 160 : 33)
  }, [analyser, playing, reducedMotion, bars])
  return <canvas className="listening-wave" ref={ref} aria-hidden="true" />
}
