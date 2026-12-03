import { artwork, chapterCopy, clamp, mix, phase } from './chapterArtwork'

// Ellipses on the Listen master, in the same artwork coordinates as the TV waveform.
const turntableRings = [
  { rx: 142, ry: 31, cy: 191 },
  { rx: 119, ry: 26, cy: 190 },
  { rx: 96, ry: 20, cy: 189 },
]

export function acousticRibbon(stage: HTMLElement, watch: HTMLElement, listen: HTMLElement, flow: boolean, reduced: boolean) {
  const layer = stage.querySelector<HTMLCanvasElement>('.cp-ribbon')!
  const ctx = reduced ? null : layer.getContext('2d')
  const tv = watch.querySelector('img')!
  const stereo = listen.querySelector('img')!
  const room = listen.querySelector<HTMLElement>('.cp-plane')!
  const exitText = chapterCopy(watch,false), enterText = chapterCopy(listen,true)
  let last = -1

  function reset() {
    delete stage.dataset.ribbon
    layer.hidden = true
    room.style.removeProperty('mask-image')
    exitText.reset()
    enterText.reset()
    for (const key of ['--ribbon-reveal', '--watch-offset', '--listen-offset']) {
      stage.style.removeProperty(key)
    }
  }
  function draw(value: number, refresh = false, leadingScroll = 0) {
    const p = clamp(value)
    if (!refresh && p === last) return
    last = p
    if (p === 0 || p === 1) {
      reset()
      if (!flow && !p) stage.style.setProperty('--ribbon-reveal', '0')
      return
    }
    stage.dataset.ribbon = 'true'
    if (flow) {
      const offset = stage.querySelector<HTMLElement>('.cp-header')!.offsetHeight - stage.getBoundingClientRect().top
      stage.style.setProperty('--watch-offset', (offset - watch.offsetTop - leadingScroll) + 'px')
      stage.style.setProperty('--listen-offset', (offset - listen.offsetTop) + 'px')
    }
    stage.style.setProperty('--ribbon-reveal', ctx ? '1' : String(phase(p,.34,.64)))
    exitText.draw(p,.24,.48,reduced)
    enterText.draw(p,.36,.61,reduced)
    if (!ctx) return
    layer.hidden = false
    const box = layer.getBoundingClientRect()
    if (!box.width || !box.height) return
    const from = artwork(tv, box), to = artwork(stereo, box)
    const origin = from({x:250,y:189}), record = to({x:305,y:190})
    const travel = phase(p,.14,.68)
    const center = {x:mix(origin.x,record.x,travel), y:mix(origin.y,record.y,travel)}
    const roomBox = room.getBoundingClientRect()
    const radius = Math.hypot(roomBox.width,roomBox.height)*phase(p,.22,.86)
    const feather = Math.min(roomBox.height,roomBox.width)*.15
    room.style.maskImage = `radial-gradient(circle at ${center.x+box.left-roomBox.left}px ${center.y+box.top-roomBox.top}px, black ${Math.max(0,radius-feather)}px, transparent ${Math.max(.01,radius)}px)`
    const small = box.width < 768 || navigator.hardwareConcurrency <= 4
    const ratio = Math.min(devicePixelRatio || 1, small ? 1.25 : 1.75, Math.sqrt(2400000 / (box.width * box.height)))
    const width = Math.round(box.width * ratio), height = Math.round(box.height * ratio)
    if (layer.width !== width || layer.height !== height) { layer.width = width; layer.height = height }
    ctx.setTransform(ratio,0,0,ratio,0,0)
    ctx.clearRect(0,0,box.width,box.height)

    // Each sample starts on the TV timeline, sweeps through an S curve,
    // then branches into the nested ellipses around the turntable.
    const escape = phase(p,.12,.52), wrap = phase(p,.31,.70)
    const amplitude = phase(p,0,.10) * (1-phase(p,.66,.92))
    const steps = small ? 72 : 144
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const paths = turntableRings.map(() => new Path2D())
    const split = phase(p,.35,.69)
    for (let i = 0; i <= steps; i++) {
      const u = i / steps, t = u * Math.PI * 2
      const envelope = Math.exp(-((u-.5)**2)/.002)
      const wave = Math.sin((u-.5)*144 + p*12) * envelope * (2.5 + 3*escape)
      const a = from({ x: 148+205*u, y: 189+wave })
      const angle = t - Math.PI*.92
      const cos = Math.cos(angle), sin = Math.sin(angle)
      const sweep = to({x:155+275*u, y:185-11*Math.sin(t*.8)+wave*.6})
      const ribbonX = mix(a.x,sweep.x,escape), ribbonY = mix(a.y,sweep.y,escape)
      const outer = turntableRings[0]!
      for (const [index, ring] of turntableRings.entries()) {
        if (index && split === 0) break
        const target = to({
          x: 305 + mix(outer.rx,ring.rx,split)*cos,
          y: mix(outer.cy,ring.cy,split) + mix(outer.ry,ring.ry,split)*sin,
        })
        const x = mix(ribbonX,target.x,wrap), y = mix(ribbonY,target.y,wrap)
        if (i) paths[index]!.lineTo(x,y)
        else paths[index]!.moveTo(x,y)
      }
    }
    // The inner paths gain light as they peel away from the original ribbon.
    for (const [index, path] of paths.entries()) {
      const light = amplitude * (index ? split * (.9 - .08*index) : 1)
      if (!light) continue
      for (const [weight, alpha, color] of [[26,.034,'#da904e'],[10,.09,'#ffa958'],[5,.17,'#ffc481'],[1.6,.94,'#ffe3ae']] as const) {
        ctx.globalAlpha = alpha * light
        ctx.strokeStyle = color
        ctx.lineWidth = weight * (small ? .8 : 1)
        ctx.stroke(path)
      }
    }
    ctx.globalAlpha = 1
  }
  return { draw, reset }
}
