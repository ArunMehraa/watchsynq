import { useEffect, useRef } from 'react'
import { observeCanvas } from '../../visibleCanvas'
import type { VisualMode } from './AudioVisualizer'

export function PhoneVisualizer({ analyser, playing, mode, reduced }: {
  analyser: AnalyserNode | null; playing: boolean; mode: VisualMode; reduced: boolean
}) {
  const surface = useRef<HTMLCanvasElement>(null)
  const waterfall = useRef<HTMLCanvasElement | null>(null)
  const levels = useRef(new Float32Array(80))
  const samples = useRef(new Float32Array(128))
  useEffect(() => {
    const canvas = surface.current!
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const freq = new Uint8Array(analyser?.frequencyBinCount ?? 256)
    const wave = new Uint8Array(analyser?.fftSize ?? 512)
    const pausedAt = performance.now()
    const quiet = reduced || matchMedia('(prefers-reduced-motion: reduce)').matches
    const peaks = new Float32Array(48)
    const history = waterfall.current ?? document.createElement('canvas')
    if (!waterfall.current || mode !== 'waterfall') { history.width = 80; history.height = 128 }
    waterfall.current = history
    const buffer = history.getContext('2d')!
    let bass = 0
    let lastBeat = -Infinity
    let beats: number[] = []
    const restingLevels = levels.current.slice()
    const restingWave = samples.current.slice()
    return observeCanvas(canvas, (now, box) => {
      const w = box.width, h = box.height
      const ratio = Math.min(devicePixelRatio, 3)
      if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
        canvas.width = Math.round(w * ratio)
        canvas.height = Math.round(h * ratio)
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.clearRect(0, 0, w, h)
      const live = playing && analyser
      const settle = Math.max(0, 1 - (now - pausedAt) / 450)
      if (live) { analyser.getByteFrequencyData(freq); analyser.getByteTimeDomainData(wave) }
      const bands = levels.current
      for (let i = 0; i < bands.length; i++) {
        const bin = Math.round(Math.pow(freq.length - 1, i / (bands.length - 1)))
        bands[i] = live ? freq[bin]! / 255 : restingLevels[i]! * settle
      }
      for (let i = 0; i < samples.current.length; i++) {
        samples.current[i] = live ? (wave[Math.floor(i * wave.length / samples.current.length)]! - 128) / 128 : restingWave[i]! * settle
      }
      const cx = w / 2, cy = h / 2
      const horizon = mode === 'mirror' ? cy : h * .56
      ctx.lineCap = 'round'
      function circle(radius: number, color: string) {
        ctx!.beginPath(); ctx!.arc(cx, cy, radius, 0, Math.PI * 2)
        ctx!.strokeStyle = color; ctx!.lineWidth = 1; ctx!.stroke()
      }
      if (playing && !analyser) {
        ctx.strokeStyle = '#e5b48677'
        ctx.lineWidth = 1
        ctx.beginPath()
        for (let x = 0; x <= w; x += 2) {
          const y = horizon + Math.sin(x/w*Math.PI*4) * (2 + Math.sin(now*.001)) * Math.sin(x/w*Math.PI)
          if (x === 0) ctx.moveTo(x,y)
          else ctx.lineTo(x,y)
        }
        ctx.stroke()
        return
      }
      if (mode === 'orbit' || mode === 'pulse') {
        const outer = Math.min(w, h) * .44, core = Math.min(69, outer * .43)
        const disc = ctx.createLinearGradient(cx-core, cy+core, cx+core, cy-core)
        disc.addColorStop(0, '#251e19'); disc.addColorStop(.55, '#111216'); disc.addColorStop(1, '#23354a')
        circle(core, '#e5b48655'); ctx.fillStyle = disc; ctx.fill()
        circle(outer, '#e5b48652'); circle(outer * .95, '#3b5b8a66')
        for (let i = 0; i < 80; i++) {
          const angle = Math.PI * i / 40, value = bands[Math.abs(40-i)* 2 % 80]!
          const start = core + 5, end = start + 2 + value * (outer-start) * .82
          ctx.beginPath(); ctx.moveTo(cx+Math.cos(angle)*start, cy+Math.sin(angle)*start)
          const length = mode === 'orbit' ? end : start + 2
          ctx.lineTo(cx+Math.cos(angle)*length, cy+Math.sin(angle)*length)
          ctx.strokeStyle = value > .5 ? '#f0c394' : '#b58c68'; ctx.lineWidth = 2; ctx.stroke()
        }
        if (mode === 'orbit') {
          for (let i = 0; i < 8; i++) {
            const angle = i * Math.PI / 4 + (playing ? now : pausedAt) * (quiet ? .00002 : .00012) * (i % 2 ? -1 : 1)
            const r = i % 2 ? outer : outer * .95
            ctx.beginPath(); ctx.arc(cx+Math.cos(angle)*r,cy+Math.sin(angle)*r,1.4,0,Math.PI*2)
            ctx.fillStyle = '#e5b486'; ctx.fill()
          }
        } else {
          const low = bands.subarray(0,18).reduce((sum,n) => sum+n,0)/18
          if (live && low > bass + .045 && now-lastBeat > (quiet ? 550 : 220)) { beats.push(now); lastBeat = now }
          bass += (low-bass)*.15
          beats = beats.filter(t => now-t < 1200)
          for (const beat of beats) {
            const age = (now-beat)/1200
            circle(core+(outer-core)*age, 'rgba(229,180,134,' + (1-age)*.6 + ')')
          }
        }
        return
      }
      ctx.fillStyle = '#e5b48655'; ctx.fillRect(0,horizon,w,1)
      if (mode === 'waveform' && (playing || settle > 0)) {
        for (const [layer,color] of ['#2b4a7840','#b8743b66','#f8e5cd'].entries()) {
          ctx.beginPath(); ctx.moveTo(0,horizon)
          samples.current.forEach((v,i) => {
            const x = i*w/127, y = horizon + v*h*(.48-layer*.07)
            const next = samples.current[Math.min(127,i+1)]!
            ctx.quadraticCurveTo(x,y,x+w/254,horizon+(v+next)*.5*h*(.48-layer*.07))
          })
          ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke()
        }
        return
      }
      if (mode === 'waterfall' && !live && settle > 0) {
        ctx.globalAlpha = settle; ctx.drawImage(history,0,0,w,h); ctx.globalAlpha = 1
      }
      if (mode === 'waterfall' && live) {
        buffer.drawImage(history,0,0,80,127,0,1,80,127)
        bands.forEach((v,i) => {
          const colors = [[9,9,10],[24,45,77],[110,66,34],[240,195,148]]
          const step = Math.min(2,Math.floor(v*3)), t = v*3-step
          buffer.fillStyle = 'rgb('+colors[step]!.map((c,j) => Math.round(c+(colors[step+1]![j]!-c)*t)).join(',')+')'
          buffer.fillRect(i,0,1,1)
        })
        ctx.drawImage(history,0,0,w,h); return
      }
      for (let i = 0; i < 48; i++) {
        const x = (i+.5)*w/48
        const value = bands[Math.round(i*79/47)]!
        const height = 2 + value * h * .42 + (playing && !analyser ? 1+Math.sin(now*.001) : 0)
        const fill = ctx.createLinearGradient(0,horizon,0,horizon-height)
        fill.addColorStop(0,'#1e3458'); fill.addColorStop(.45,'#d99b62'); fill.addColorStop(1,'#f8efe2')
        ctx.fillStyle = value > .01 ? fill : '#976d4e'
        ctx.beginPath(); ctx.roundRect(x-1.5,horizon-height,3,height,1.5); ctx.fill()
        peaks[i] = Math.max(height,peaks[i]! - 1.8)
        if (playing && value > .02) { ctx.fillStyle = '#e5b486'; ctx.fillRect(x-1,horizon-peaks[i]!-4,2,2) }
        const depth = height * (mode === 'mirror' ? 1 : .55)
        const reflection = ctx.createLinearGradient(0,horizon,0,horizon+depth)
        reflection.addColorStop(0,mode === 'mirror' ? '#e5b486aa' : '#e5b48638'); reflection.addColorStop(1,'transparent')
        ctx.fillStyle = reflection; ctx.fillRect(x-1.5,horizon+1,3,depth)
      }
    }, () => playing || performance.now()-pausedAt < 480, quiet ? 100 : 24)
  }, [analyser,playing,mode,reduced])
  return <canvas ref={surface} className="phone-acoustic-canvas" aria-hidden="true"/>
}
