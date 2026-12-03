import { artwork, chapterCopy, clamp, mix, phase, type Point } from './chapterArtwork'

function thread(row: number, u: number): Point {
  return { x: 213 + 78 * u, y: 102 + row * 21 + 8 * 4 * u * (1 - u) }
}

function makeDust() {
  let seed = 71031
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296)
  return Array.from({ length: 236 }, (_, i) => {
    const side = i % 4, along = random()
    // Each block of 88 visits every viewport cell, including on lower-density phones.
    const cell = (i * 37) % 88
    return {
      source: thread(i % 3, (.5 + i % 5 + .45*(random()-.5))/5),
      bezel: { x: side < 2 ? mix(144, 355, along) : side === 2 ? 144 : 355,
        y: side < 2 ? side === 0 ? 56 : 171 : mix(56, 171, along) },
      fieldX: (cell % 11 + random()) / 11,
      fieldY: (Math.floor(cell / 11) + random()) / 8,
      depth: random(),
      delay: random() * .16, warm: random() > .55,
    }
  })
}

// Bake the soft shoulder and pinpoint core once, then stamp them without per-spark blurs.
function sparkSprite(color: string) {
  const sprite = document.createElement('canvas')
  sprite.width = sprite.height = 32
  const ctx = sprite.getContext('2d')
  if (ctx) {
    const glow = ctx.createRadialGradient(16,16,0,16,16,16)
    glow.addColorStop(0, '#fff6dd')
    glow.addColorStop(.16, '#ffebc9')
    glow.addColorStop(.32, color + 'dd')
    glow.addColorStop(.58, color + '44')
    glow.addColorStop(1, color + '00')
    ctx.fillStyle = glow
    ctx.fillRect(0,0,32,32)
  }
  return sprite
}

export function goldenConnection(stage: HTMLElement, hero: HTMLElement, watch: HTMLElement, flow: boolean) {
  const layer = stage.querySelector<HTMLCanvasElement>('.cp-connection')!
  const ctx = layer.getContext('2d')
  const apartments = hero.querySelector('img')!, television = watch.querySelector('img')!
  const copy = hero.querySelector<HTMLElement>('.cp-copy')!
  const exitText = chapterCopy(hero,false), enterText = chapterCopy(watch,true)
  const room = watch.querySelector<HTMLElement>('.cp-plane')!
  const dust = makeDust()
  const amber = sparkSprite('#ffb170')
  const champagne = sparkSprite('#ffdaa4')
  let last = -1
  function reset() {
    delete stage.dataset.connection
    layer.hidden = true
    for (const el of [hero, watch, copy]) {
      el.style.removeProperty('translate')
      el.style.removeProperty('opacity')
      el.style.removeProperty('pointer-events')
    }
    room.style.removeProperty('mask-image')
    enterText.reset()
    exitText.reset()
    stage.style.removeProperty('--connection-edge')
  }
  function draw(progress: number, force = false, leadingScroll = 0) {
    const p = clamp(progress)
    if (!force && p === last) return
    last = p
    if (p === 0 || p === 1) {
      reset()
      // In pinned mode Watch is stacked above Together even at the first stop.
      if (!flow && p === 0) watch.style.opacity = '0'
      return
    }
    stage.dataset.connection = 'true'
    if (flow) {
      // Leave document positions and the native scroll range untouched.
      const header = stage.querySelector<HTMLElement>('.cp-header')!.offsetHeight
      const offset = header - stage.getBoundingClientRect().top
      hero.style.translate = '0 ' + (offset - hero.offsetTop - leadingScroll) + 'px'
      watch.style.translate = '0 ' + (offset - watch.offsetTop) + 'px'
    }
    layer.hidden = false
    const box = layer.getBoundingClientRect()
    if (!box.width || !box.height) return
    const from = artwork(apartments, box), to = artwork(television, box)
    const screen = to({ x: 250, y: 113 }), rect = room.getBoundingClientRect()
    const release = from(thread(1,.5))
    const travel = phase(p,.10,.68)
    const crest = Math.sin(travel*Math.PI)
    const focus = {x:mix(release.x,screen.x,travel), y:mix(release.y,screen.y,travel)-crest*box.height*.105}
    const cx = focus.x + box.left - rect.left, cy = focus.y + box.top - rect.top
    const reach = Math.hypot(Math.max(cx, rect.width - cx), Math.max(cy, rect.height - cy))
    const reveal = phase(p, .20, .92)
    const feather = Math.min(rect.width, rect.height) * .16
    const radius = mix(-feather, reach, reveal)
    watch.style.pointerEvents = p < .82 ? 'none' : ''
    hero.style.opacity = String(1-phase(p,.59,.84))
    copy.style.pointerEvents = p >= .4 ? 'none' : ''
    watch.style.opacity = '1'
    room.style.maskImage = reveal === 1 ? 'none' :
      `radial-gradient(circle at ${cx}px ${cy}px, black ${radius}px, transparent ${radius + feather}px)`
    stage.style.setProperty('--connection-edge', (phase(p,.25,.45) * (1-phase(p,.78,.98)) * 12) + '%')
    exitText.draw(p,.23,.49)
    enterText.draw(p,.37,.61)
    if (!ctx) return
    const small = box.width < 768 || navigator.hardwareConcurrency <= 4
    const dpr = Math.min(window.devicePixelRatio || 1, small ? 1.25 : 1.75, Math.sqrt(2400000 / (box.width * box.height)))
    const width = Math.round(box.width * dpr), height = Math.round(box.height * dpr)
    if (layer.width !== width || layer.height !== height) { layer.width = width; layer.height = height }
    ctx.setTransform(dpr,0,0,dpr,0,0)
    ctx.clearRect(0,0,box.width,box.height)
    const light = phase(p,0,.14) * (1-phase(p,.18,.44))
    ctx.strokeStyle = 'rgba(255,208,151,' + light*.8 + ')'
    ctx.lineWidth = .85
    for (let row=0; row<3; row++) {
      ctx.beginPath()
      for (let n=0; n<=16; n++) {
        const a = from(thread(row,n/16))
        if (n) ctx.lineTo(a.x,a.y); else ctx.moveTo(a.x,a.y)
      }
      ctx.stroke()
    }
    const count = small ? 110 : dust.length
    for (let i = 0; i < count; i++) {
      const d = dust[i]!
      const a = from(d.source), b = to(d.bezel)
      const spread = phase(p,.055+d.delay,.85+d.delay*.6)
      const gather = phase(p,.53+d.delay*.4,.91+d.delay*.4)
      // Bow each photo-to-TV trajectory through its own viewport landmark at
      // mid-flight. The envelope has zero slope at release and at the bezel.
      const lift = Math.sin(Math.PI*spread) ** 2
      const x = mix(a.x,b.x,spread) + lift*(box.width*d.fieldX - (a.x+b.x)/2)
      const y = mix(a.y,b.y,spread) + lift*(box.height*d.fieldY - (a.y+b.y)/2)
      const opacity = phase(p,d.delay*.6,.11+d.delay) * (1-phase(p,.81+d.delay*.6,.94+d.delay*.35))
      const size = .65 + d.depth*(.75+1.55*spread*(1-gather))
      const radius = size * 2.32
      const alpha = opacity * (.64 + .36*d.depth)
      ctx.globalAlpha = alpha
      ctx.drawImage(d.warm ? amber : champagne, x-radius, y-radius, 2*radius, 2*radius)
      if (d.warm && gather > 0) {
        ctx.globalAlpha = alpha * gather
        ctx.drawImage(champagne, x-radius, y-radius, 2*radius, 2*radius)
      }
    }
    ctx.globalAlpha = 1
  }
  return { draw, reset }
}
