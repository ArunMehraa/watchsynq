import { useEffect, useRef } from 'react'

import { observeCanvas } from '../../visibleCanvas'

export const visualModes = ['spectrum', 'orbit', 'waveform', 'mirror', 'pulse', 'waterfall'] as const
export type VisualMode = typeof visualModes[number]

type Props = {
  analyser: AnalyserNode | null
  playing: boolean
  mode: VisualMode
  className?: string
  cinematic?: boolean
  reducedMotion?: boolean
}

export function AudioVisualizer({ analyser, playing, mode, className = '', reducedMotion = false, cinematic = false }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const context = canvas.getContext('2d')
    if (!context) return
    const frequency = analyser ? new Uint8Array(analyser.frequencyBinCount) : null
    const waveform = analyser ? new Uint8Array(analyser.fftSize) : null

    const history: Uint8Array[] = []
    const live = Boolean(analyser && playing)
    let lastRow = 0

    const render = (now: number, bounds: DOMRectReadOnly) => {
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
      const width = Math.max(1, Math.round(bounds.width * pixelRatio))
      const height = Math.max(1, Math.round(bounds.height * pixelRatio))
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
      context.clearRect(0, 0, width, height)
      const active = !!(analyser && playing && frequency && waveform)
      if (active) {
        analyser.getByteFrequencyData(frequency)
        analyser.getByteTimeDomainData(waveform)
      }
      const gradient = context.createLinearGradient(0, height, width, 0)
      gradient.addColorStop(0, cinematic ? '#6c7389' : '#6164ed')
      gradient.addColorStop(0.48, cinematic ? '#d9a576' : '#a377ff')
      gradient.addColorStop(1, cinematic ? '#ffdeb3' : '#4bd8ef')

      if (cinematic && active) {
        let energy = 0
        const bins = Math.min(32, frequency.length)
        for (let i = 0; i < bins; i++) energy += frequency[i]! / 255
        const glow = context.createRadialGradient(width / 2, height * .55, 0, width / 2, height * .55, Math.max(width, height) * .57)
        glow.addColorStop(0, `rgba(201, 139, 82, ${.16 * energy / bins})`)
        glow.addColorStop(1, 'transparent')
        context.fillStyle = glow
        context.fillRect(0, 0, width, height)
      }

      if (mode === 'waveform') {
        const center = height / 2
        context.beginPath()
        context.lineWidth = Math.max(2, 2.4 * pixelRatio)
        context.strokeStyle = gradient
        context.shadowColor = cinematic ? '#d79d62' : '#9b77ff'
        context.shadowBlur = active ? (cinematic ? 4 : 19) * pixelRatio : 0
        const count = waveform?.length || 1024
        for (let i = 0; i < count; i++) {
          const x = i / (count - 1) * width
          const sample = active ? (waveform![i]! - 128) / 128 : 0
          const y = center + sample * height * 0.39
          if (i === 0) context.moveTo(x, y)
          else context.lineTo(x, y)
        }
        context.stroke()
        context.shadowBlur = 0
        context.strokeStyle = 'rgba(156, 158, 188, .11)'
        context.lineWidth = pixelRatio
        context.beginPath()
        context.moveTo(0, center)
        context.lineTo(width, center)
        context.stroke()
      } else if (mode === 'mirror') {
        const count = 48
        const spacing = width / count
        context.fillStyle = gradient
        for (let index = 0; index < count; index++) {
          const magnitude = active ? (frequency?.[Math.floor((index / count) ** 2 * 650)] ?? 0) / 255 : 0
          const size = Math.max(pixelRatio, magnitude * height * .42)
          context.globalAlpha = .3 + magnitude * .7
          context.fillRect(index * spacing, height / 2 - size, Math.max(1, spacing * .66), size * 2)
        }
        context.globalAlpha = 1
      } else if (mode === 'pulse') {
        const radius = Math.min(width, height) * .44
        context.strokeStyle = gradient
        context.lineWidth = 2 * pixelRatio
        for (let ring = 1; ring <= 10; ring++) {
          const magnitude = active ? (frequency?.[ring * 6] ?? 0) / 255 : 0
          context.globalAlpha = .12 + magnitude * .75
          context.beginPath()
          context.arc(width / 2, height / 2, radius * (ring + magnitude * .7) / 11, 0, Math.PI * 2)
          context.stroke()
        }
        context.globalAlpha = 1
      } else if (mode === 'waterfall') {
        const columns = 64
        const rows = 36
        if (active && now - lastRow >= 60) {
          history.unshift(Uint8Array.from({ length: columns }, (_, index) =>
            frequency?.[Math.floor((index / columns) ** 2 * 700)] ?? 0))
          if (history.length > rows) history.pop()
          lastRow = now
        }
        context.fillStyle = gradient
        history.forEach((row, level) => row.forEach((value, column) => {
          context.globalAlpha = value / 255 * (1 - level / rows * .7)
          context.fillRect(column * width / columns, height - (level + 1) * height / rows, width / columns, height / rows)
        }))
        context.globalAlpha = 1
      } else if (mode === 'orbit') {
        const cx = width / 2
        const cy = height / 2
        const radius = Math.min(width, height) * 0.245
        context.strokeStyle = cinematic ? '#d9b28a36' : 'rgba(190, 177, 255, .15)'
        context.lineWidth = pixelRatio
        for (let ring = 1; ring <= 3; ring++) {
          context.beginPath()
          context.arc(cx, cy, radius * ring / 3, 0, Math.PI * 2)
          context.stroke()
        }
        const bars = 96
        for (let i = 0; i < bars; i++) {
          const angle = i / bars * Math.PI * 2 - Math.PI / 2
          const bin = Math.min((frequency?.length ?? 1) - 1, Math.floor(Math.pow(i / bars, 1.65) * 650))
          const magnitude = active ? frequency![bin]! / 255 : 0
          const length = 4 * pixelRatio + magnitude * Math.min(width, height) * 0.21
          const inner = radius + 9 * pixelRatio
          context.beginPath()
          context.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner)
          context.lineTo(cx + Math.cos(angle) * (inner + length), cy + Math.sin(angle) * (inner + length))
          context.strokeStyle = gradient
          context.globalAlpha = active ? 0.45 + magnitude * 0.55 : 0.35
          context.lineWidth = Math.max(1.5, 2.4 * pixelRatio)
          context.lineCap = 'round'
          context.stroke()
        }
        context.globalAlpha = 1
        context.fillStyle = 'rgba(163, 119, 255, .07)'
        context.beginPath()
        context.arc(cx, cy, radius * .83, 0, Math.PI * 2)
        context.fill()
        context.fillStyle = 'rgba(235, 228, 255, .8)'
        context.font = `${Math.round(10 * pixelRatio)}px Inter, sans-serif`
        context.textAlign = 'center'
        context.letterSpacing = `${2 * pixelRatio}px`
        if (!cinematic) context.fillText('Synq Music', cx, cy + 4 * pixelRatio)
      } else {
        const count = Math.max(34, Math.min(92, Math.floor(width / (9 * pixelRatio))))
        const gap = 3 * pixelRatio
        const barWidth = (width - gap * (count - 1)) / count
        for (let i = 0; i < count; i++) {
          const normalized = i / count
          const bin = Math.min((frequency?.length ?? 1) - 1, Math.floor(Math.pow(normalized, 1.8) * 760))
          const value = active ? frequency![bin]! / 255 : 0
          const barHeight = Math.max(3 * pixelRatio, value * height * .88)
          const x = i * (barWidth + gap)
          const y = height - barHeight
          context.fillStyle = gradient
          context.globalAlpha = active ? .42 + value * .58 : .23
          context.beginPath()
          context.roundRect(x, y, barWidth, barHeight, barWidth / 2)
          context.fill()
        }
        context.globalAlpha = 1
      }
    }
    return observeCanvas(canvas, render, live, reducedMotion ? 100 : 30)
  }, [analyser, playing, mode, reducedMotion, cinematic])

  return <canvas ref={canvasRef} className={`audio-canvas ${className}`} role="img" aria-label={`${mode} audio visualization${playing && analyser ? ' reacting to playback' : ' at rest'}`} />
}
