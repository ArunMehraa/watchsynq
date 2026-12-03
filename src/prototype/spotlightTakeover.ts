import { chapterCopy, clamp, mix, phase, type Point } from './chapterArtwork'

// Coordinates on the uncropped 640 × 360 masters. Both images use centered cover.
function frameSpace(image: HTMLImageElement, canvas: DOMRect) {
  const box = image.getBoundingClientRect()
  const unit = Math.max(box.width / 640, box.height / 360)
  const left = box.left - canvas.left
  const top = box.top - canvas.top
  const point = (x: number, y: number): Point => ({
    x: left + (box.width - 640 * unit) / 2 + x * unit,
    y: top + (box.height - 360 * unit) / 2 + y * unit,
  })
  return { left, top, width: box.width, height: box.height, unit, point }
}

function cubic(a: Point, b: Point, c: Point, d: Point, t: number): Point {
  const u = 1 - t
  return {
    x: u**3*a.x + 3*u*u*t*b.x + 3*u*t*t*c.x + t**3*d.x,
    y: u**3*a.y + 3*u*u*t*b.y + 3*u*t*t*c.y + t**3*d.y,
  }
}

function halo(ctx: CanvasRenderingContext2D, point: Point, radius: number, strength: number) {
  if (strength <= 0) return
  const gradient = ctx.createRadialGradient(point.x, point.y, 0, point.x, point.y, radius)
  gradient.addColorStop(0, 'rgba(255,231,186,.92)')
  gradient.addColorStop(.16, 'rgba(255,218,154,.58)')
  gradient.addColorStop(.46, 'rgba(246,183,109,.19)')
  gradient.addColorStop(1, 'rgba(233,159,85,0)')
  ctx.globalAlpha = strength
  ctx.fillStyle = gradient
  ctx.fillRect(point.x-radius, point.y-radius, radius*2, radius*2)
}

export function spotlightTakeover(stage: HTMLElement, listen: HTMLElement, karaoke: HTMLElement, flow: boolean, reduced: boolean) {
  const layer = stage.querySelector<HTMLCanvasElement>('.cp-spotlights')!
  const ctx = reduced ? null : layer.getContext('2d')
  const record = listen.querySelector('img')!
  const stageArt = karaoke.querySelector('img')!
  const listeningRoom = listen.querySelector<HTMLElement>('.cp-plane')!
  const room = karaoke.querySelector<HTMLElement>('.cp-plane')!
  const lyric = karaoke.querySelector<HTMLElement>('.cp-lyric')!
  const header = stage.querySelector<HTMLElement>('.cp-header')!
  const exitText = chapterCopy(listen, false), enterText = chapterCopy(karaoke, true)
  const economical = navigator.hardwareConcurrency <= 4
  let last = -1

  function measure() {
    const box = layer.getBoundingClientRect()
    if (!box.width || !box.height) return
    const from = frameSpace(record, box), to = frameSpace(stageArt, box)
    const ratio = Math.min(devicePixelRatio || 1, economical ? 1 : 1.5, Math.sqrt(1500000 / (box.width * box.height)))
    layer.width = Math.max(1, Math.round(box.width * ratio))
    layer.height = Math.max(1, Math.round(box.height * ratio))
    ctx?.setTransform(ratio, 0, 0, ratio, 0, 0)

    // In wide crops the beam continues above the frame. Meet it where it first
    // becomes visible below the header and the existing feathered top edge.
    const ceiling = Math.max(to.top + to.height * .065, header.getBoundingClientRect().bottom - box.top + 5)
    const beams = ([[208,243], [430,397]] as const).map(([x, micX]) => {
      const top = to.point(x, 0), mic = to.point(micX, 139)
      const t = clamp((ceiling - top.y) / Math.max(1, mic.y - top.y))
      return { origin: { x: mix(top.x, mic.x, t), y: mix(top.y, mic.y, t) }, mic }
    })
    const junction = { x: (beams[0]!.origin.x + beams[1]!.origin.x) / 2, y: beams[0]!.origin.y + 6*to.unit }
    const arc = [from.point(288,201), from.point(324,121), from.point(449,118), from.point(490,208)] as const
    const tip = arc[3]
    const bend = Math.min(from.left + from.width - 4, tip.x + 48*from.unit)
    const flight = [tip, { x: bend, y: tip.y + 72*from.unit },
      { x: junction.x + 55*to.unit, y: junction.y + 20*to.unit }, junction] as const
    return { box, from, to, beams, junction, arc, flight }
  }
  let geometry: ReturnType<typeof measure>

  function reset() {
    geometry = undefined
    layer.hidden = true
    delete stage.dataset.spotlights
    for (const el of [listen, karaoke]) el.style.removeProperty('translate')
    for (const el of [karaoke, listeningRoom, room, lyric]) el.style.removeProperty('opacity')
    listen.style.removeProperty('--arrow-extracted')
    room.style.removeProperty('--spotlight-mask')
    exitText.reset()
    enterText.reset()
  }

  function draw(value: number, refresh = false, listenOffset = 0, karaokeOffset = 0) {
    const p = clamp(value)
    if (p === last && !refresh) return
    last = p
    if (!p || p === 1) {
      reset()
      if (!flow && !p) karaoke.style.opacity = '0'
      return
    }

    stage.dataset.spotlights = 'true'
    if (flow) {
      listen.style.translate = '0 ' + listenOffset + 'px'
      karaoke.style.translate = '0 ' + karaokeOffset + 'px'
    }
    karaoke.style.opacity = '1'
    room.style.opacity = String(phase(p,.27,.55))
    listeningRoom.style.opacity = String(1-phase(p,.29,.57))
    listen.style.setProperty('--arrow-extracted', String(phase(p,.17,.35)))
    lyric.style.opacity = String(phase(p,.845,.935))
    exitText.draw(p,.23,.41,reduced)
    enterText.draw(p,.49,.70,reduced)
    const ambient = phase(p,.775,.905)
    const base = 'linear-gradient(rgb(0 0 0 / ' + ambient + ') 0 100%)'
    if (!ctx) {
      room.style.setProperty('--spotlight-mask', base)
      return
    }
    layer.hidden = false
    if (refresh || !geometry) geometry = measure()
    if (!geometry) return
    const { box, from, to, beams, arc, flight, junction } = geometry
    ctx.clearRect(0, 0, box.width, box.height)
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'

    // Light catches the front-facing grooves only, leaving the record and its
    // furniture visible through the incomplete, offset arcs.
    const charge = phase(p,0,.12) * (1-phase(p,.23,.41))
    if (charge > 0) {
      ctx.save()
      ctx.beginPath()
      ctx.rect(from.left, from.top, from.width, from.height)
      ctx.clip()
      for (const [i, rx] of [182,151,122].entries()) {
        const center = from.point(390,245-i*1.2)
        const angle = .25 + i*.28 + phase(p,0,.38)*1.35
        const ry = (39-i*6)*from.unit
        ctx.beginPath()
        ctx.ellipse(center.x,center.y,rx*from.unit,ry,0,angle,angle+1.25)
        const edge = ctx.createLinearGradient(center.x+Math.cos(angle)*rx*from.unit, 0,
          center.x+Math.cos(angle+1.25)*rx*from.unit, 0)
        edge.addColorStop(0,'transparent')
        edge.addColorStop(.5,'#ffdeb1')
        edge.addColorStop(1,'transparent')
        ctx.globalAlpha = charge*.68
        ctx.strokeStyle = edge
        ctx.lineWidth = 1.25*from.unit
        ctx.stroke()
      }
      ctx.restore()
    }

    // A single continuous spine goes along the baked arrow, then curls up
    // towards the stage. Sampling earlier scroll positions gives it a tail
    // that retraces exactly the same path during reverse scrubbing.
    const spine = (time: number) => time <= .33
      ? cubic(...arc, phase(time,.045,.33))
      : cubic(...flight, phase(time,.33,.665))
    const light = phase(p,.045,.16)*(1-phase(p,.655,.719))
    if (light > 0) {
      const head = spine(p)
      const steps = economical ? 24 : 44
      const width = Math.min(from.unit,to.unit)
      for (const lane of (economical ? [-1,0,1] : [-1,-.5,0,.5,1])) {
        const path = new Path2D()
        const tail = spine(p-.145)
        for (let i = 0; i <= steps; i++) {
          const u = i/steps, time = p - .145*(1-u)
          const at = spine(time)
          const spread = lane * Math.sin(Math.PI*u) * phase(time,.17,.36) * width
          const x = at.x + spread * (5+4*Math.cos(7*u+10*p))
          const y = at.y + spread * (6+6*Math.sin(6*u+8*p))
          if (i === 0) path.moveTo(x,y)
          else path.lineTo(x,y)
        }
        const ink = ctx.createLinearGradient(tail.x,tail.y,head.x+.001,head.y)
        ink.addColorStop(0,'rgba(231,163,91,0)')
        ink.addColorStop(.48,'rgba(249,193,125,.72)')
        ink.addColorStop(1,'#ffe5ba')
        ctx.strokeStyle = ink
        ctx.globalAlpha = light*(lane === 0 ? .2 : .09)
        ctx.lineWidth = 4.6*width
        ctx.stroke(path)
        ctx.globalAlpha = light*(lane === 0 ? .91 : .63)
        ctx.lineWidth = Math.max(.65,(lane === 0 ? 1.4 : .8)*width)
        ctx.stroke(path)
      }
      if (!economical) {
        const dust = light*phase(p,.25,.38)
        for (let i = 1; i <= 6; i++) {
          const mote = spine(p-.017*i)
          mote.x += Math.sin(i*8.1+p*9)*width*i
          mote.y += Math.cos(i*4.7+p*8)*width*i*.7
          halo(ctx,mote,width*1.8,dust*(1-i/8)*.55)
        }
      }
      halo(ctx,head,width*9,light)
    }

    // After contact the two branches feed the fixtures. Local apertures
    // reveal the real photographed beams and brass in the original image.
    const split = phase(p,.665,.722)
    const ignition = phase(p,.722,.745)
    const descent = phase(p,.725,.801)
    const masks: string[] = []
    for (const { origin, mic } of beams) {
      if (split > 0 && p < .77) {
        const tail = phase(p,.686,.748)
        const branch = (t: number) => ({
          x: mix(junction.x, origin.x, t),
          y: mix(junction.y, origin.y, t) + Math.sin(Math.PI*t)*6*to.unit,
        })
        const end = branch(split)
        ctx.beginPath()
        for (let i = 0; i <= 12; i++) {
          const point = branch(mix(tail, split, i/12))
          if (i === 0) ctx.moveTo(point.x, point.y)
          else ctx.lineTo(point.x, point.y)
        }
        ctx.strokeStyle = '#ffd5a0'
        ctx.lineWidth = 1.35*to.unit
        ctx.globalAlpha = (1-phase(p,.719,.753))*.8
        ctx.stroke()
        halo(ctx,end,to.unit*(7+5*ignition),phase(p,.665,.687)*(1-phase(p,.733,.77)))
      }
      if (ignition > 0 && ambient < 1) {
        const x = mix(origin.x,mic.x,descent*.57)-to.left
        const y = mix(origin.y,mic.y,descent*.57)-to.top
        const rx = (19+42*descent)*to.unit
        const ry = 13*to.unit + (mic.y-origin.y)*descent*.88
        masks.push('radial-gradient(ellipse '+rx+'px '+ry+'px at '+x+'px '+y+'px, rgb(0 0 0 / '+ignition+') 27%, transparent)')
        halo(ctx,origin,to.unit*24,ignition*(1-phase(p,.746,.805))*.62)
      }
    }
    masks.push(base)
    room.style.setProperty('--spotlight-mask', masks.join(','))
    ctx.globalAlpha = 1
  }
  return { draw, reset }
}
