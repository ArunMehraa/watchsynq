import { artwork, clamp, mix, phase, type Point } from './chapterArtwork'

// Coordinates on the same uncropped 500 × 281 masters as chapterArtwork.
const melody = [[116,151], [148,138], [178,146], [199,141], [224,130], [246,145], [270,157], [296,146], [324,138], [358,133], [383,138]] as const
const wire = [[0,41], [52,64], [118,84], [185,98.5], [254.5,104.8], [328,98], [393.5,83], [447,64], [500,41.5]] as const

// Interpolate the landmark tangents so the thread stays smooth through its troughs.
function heightAt(points: ReadonlyArray<readonly [number, number]>, x: number) {
  let i = 1
  while (i < points.length - 1 && points[i]![0] < x) i++
  const a = points[i - 1]!, b = points[i]!
  const left = points[Math.max(0, i - 2)]!, right = points[Math.min(points.length - 1, i + 1)]!
  const width = b[0] - a[0]
  const t = clamp((x - a[0]) / width)
  const entry = width * (b[1] - left[1]) / (b[0] - left[0])
  const exit = width * (right[1] - a[1]) / (right[0] - a[0])
  return mix(a[1], b[1], t*t*(3 - 2*t)) + t*(1-t)*((1-t)*entry - t*exit)
}

type Corner = readonly [number, number]
type Print = { pin: Corner; corners: readonly [Corner, Corner, Corner, Corner]; start: number }
const prints: Print[] = [
  { pin: [118,84], corners: [[96,84],[139,95.5],[123,151],[79.5,140]], start: .455 },
  { pin: [185,98.5], corners: [[164,100.5],[207.5,107.5],[198.5,165.5],[154,157.5]], start: .483 },
  { pin: [254.5,104.8], corners: [[229,109],[280.5,109],[281,179],[229,179]], start: .495 },
  { pin: [328,98], corners: [[305.5,107.5],[350.5,100],[360,157.5],[316,165]], start: .529 },
  { pin: [393.5,83], corners: [[373,94.5],[416,82.5],[432.5,138],[389.5,150]], start: .555 },
]

// Keep the actual paper edges, exposures and brass fasteners from the final plate.
function hangPrint(ctx: CanvasRenderingContext2D, image: HTMLImageElement, print: Print, p: number, opacity: number) {
  const clip = phase(p, print.start, print.start + .038)
  if (!clip) return
  const [px, py] = print.pin
  const [a,b,c,d] = print.corners
  const reveal = phase(p, print.start + .022, print.start + .145)
  const paint = (x: number, y: number, w: number, h: number) => {
    ctx.drawImage(image, x/500*image.naturalWidth, y/281*image.naturalHeight,
      w/500*image.naturalWidth, h/281*image.naturalHeight, x,y,w,h)
  }
  ctx.save()
  ctx.globalAlpha = clip * opacity
  paint(px-1.6,py-2,3.2,11)
  if (reveal) {
    ctx.globalAlpha = opacity * phase(reveal, 0, .64)
    ctx.translate(px,py)
    ctx.rotate((px-254)/150 * .023 * (1-reveal))
    ctx.translate(-px,-py - 1.8*(1-reveal))
    ctx.beginPath()
    ctx.moveTo(...a)
    ctx.lineTo(...b)
    ctx.lineTo(mix(b[0],c[0],reveal),mix(b[1],c[1],reveal))
    ctx.lineTo(mix(a[0],d[0],reveal),mix(a[1],d[1],reveal))
    ctx.closePath()
    ctx.clip()
    const left = Math.min(a[0],d[0]), right = Math.max(b[0],c[0])
    const top = Math.min(a[1],b[1]), bottom = Math.max(c[1],d[1])
    paint(left,top,right-left,bottom-top)
  }
  ctx.restore()
}

export function memoryThread(stage: HTMLElement, karaoke: HTMLElement, gallery: HTMLElement, flow: boolean, reduced: boolean) {
  const layer = gallery.querySelector('canvas')!
  const ctx = reduced ? null : layer.getContext('2d')
  const mic = karaoke.querySelector('img')!, album = gallery.querySelector('img')!
  const outgoing = karaoke.querySelectorAll<HTMLElement>('.cp-line')
  const incoming = gallery.querySelectorAll<HTMLElement>('.cp-line')
  const actions = gallery.querySelector<HTMLElement>('.cp-actions')!
  let last = -1
  let frameTop = 0
  let lead = 0
  let tail = 0

  function clear() {
    delete stage.dataset.memories
    layer.hidden = true
    gallery.style.removeProperty('opacity')
    for (const name of ['--stage-light','--room-light','--door-light','--print-band','--memory-caption','--caption-lift','--karaoke-offset','--gallery-offset']) {
      stage.style.removeProperty(name)
    }
    for (const line of [...outgoing,...incoming]) {
      line.style.removeProperty('opacity')
      line.style.removeProperty('translate')
    }
    mic.style.removeProperty('mask-image')
    actions.style.removeProperty('visibility')
  }

  function draw(value: number, refresh = false, offset = 0, leading = 0, trailing = 0) {
    const p = clamp(value)
    if (p === last && !refresh) return
    last = p
    frameTop = offset
    lead = leading
    tail = trailing
    if (reduced) return // In reduced motion the original chapters follow the document flow.
    if (!p || p === 1) {
      clear()
      if (!flow && !p) gallery.style.opacity = '0'
      return
    }

    stage.dataset.memories = 'true'
    const set = (key: string, val: string | number) => stage.style.setProperty(key,String(val))
    if (flow) {
      set('--karaoke-offset', (offset - karaoke.offsetTop - leading) + 'px')
      set('--gallery-offset', (offset - gallery.offsetTop + trailing*phase(p,.72,1)) + 'px')
    }
    gallery.style.opacity = '1'
    set('--stage-light', 1 - phase(p,.17,.68))
    set('--print-band',phase(p,.50,.74))
    set('--door-light', phase(p,.20,.79))
    set('--room-light', phase(p,.19,.82))
    const caption = phase(p,.9,.99)
    set('--memory-caption', caption)
    set('--caption-lift', (1-caption)*5 + 'px')
    actions.style.visibility = p <= .90 ? 'hidden' : 'visible'
    outgoing.forEach((line,i) => {
      const leave = phase(p,.20+i*.016,.47+i*.016)
      line.style.opacity = String(1-leave)
      line.style.translate = '0 ' + (-4*leave) + 'px'
    })
    incoming.forEach((line,i) => {
      const enter = actions.contains(line) ? phase(p,.90,1) : phase(p,.36+i*.02,.63+i*.02)
      line.style.opacity = String(enter)
      line.style.translate = '0 ' + (1-enter)*6 + 'px'
    })
    if (!ctx) return
    layer.hidden = false
    const box = layer.getBoundingClientRect()
    if (!box.width || !box.height) return
    const density = Math.min(window.devicePixelRatio || 1, 1.5, 1800/box.width)
    const width = Math.max(1, Math.round(box.width*density)), height = Math.max(1, Math.round(box.height*density))
    if (layer.width !== width || layer.height !== height) { layer.width = width; layer.height = height }
    ctx.setTransform(width/box.width,0,0,height/box.height,0,0)
    ctx.clearRect(0,0,box.width,box.height)
    const from = artwork(mic,box), to = artwork(album,box)
    // Retire the baked waveform under the tracing before their curves separate.
    const micBox = mic.getBoundingClientRect()
    const middle = from({x:250,y:144})
    const radius = middle.x - from({x:77,y:144}).x
    const keep = 1 - .32*phase(p,.085,.205)
    mic.style.maskImage = `radial-gradient(ellipse ${radius}px ${radius*.16}px at ${middle.x+box.left-micBox.left}px ${middle.y+box.top-micBox.top}px, rgba(0,0,0,${keep}) 65%, black)`

    const origin = to({x:0,y:0}), scale = to({x:1,y:0}).x - origin.x
    const stretch = phase(p,.185,.44), settle = phase(p,.20,.46)
    const flatten = phase(p,.18,.385)
    const handoff = 1 - phase(p,.19,.82)
    const path = new Path2D()
    const start = from({x:116,y:151}), end = from({x:383,y:138})
    const left = Math.max(0,-origin.x/scale), right = Math.min(500,(box.width-origin.x)/scale)
    const sample = (t: number): Point => {
      const sourceX = mix(116,383,t)
      const pitch = heightAt(melody,sourceX)
      const sourceY = mix(pitch, mix(151,138,t), flatten)
      const source = from({x:sourceX,y:sourceY})
      const targetX = mix(left,right,t)
      const target = to({x:targetX,y:heightAt(wire,targetX)})
      return {x:mix(source.x,target.x,stretch), y:mix(source.y,target.y,settle)}
    }
    for (let i = 0; i <= 128; i++) {
      const pt = sample(i/128)
      if (i) path.lineTo(pt.x,pt.y)
      else path.moveTo(pt.x,pt.y)
    }
    ctx.save()
    ctx.globalAlpha = phase(p,0,.13)*handoff
    ctx.lineWidth = Math.max(.85,scale*.68)
    ctx.lineCap = 'round'
    const tint = ctx.createLinearGradient(sample(0).x,0,sample(1).x,0)
    tint.addColorStop(0, 'rgba(222,180,123,0)')
    tint.addColorStop(.14, '#deb47b')
    tint.addColorStop(.50, '#edd1a1')
    tint.addColorStop(.88, '#deb47b')
    tint.addColorStop(1, 'rgba(222,180,123,0)')
    ctx.strokeStyle = tint
    ctx.shadowColor = '#eabb7c'
    ctx.shadowBlur = 3
    ctx.stroke(path)
    if (p < .36) {
      const pulse = ctx.createLinearGradient(start.x,0,end.x,0)
      for (let i = 0; i <= 32; i++) {
        const crest = (.5+.5*Math.cos((i/32*2.3 - p*7)*Math.PI*2))**8
        pulse.addColorStop(i/32,'rgba(255,233,192,' + crest*.83 + ')')
      }
      ctx.globalAlpha *= 1-phase(p,.18,.36)
      ctx.strokeStyle = pulse
      ctx.stroke(path)
    }
    ctx.restore()

    if (album.complete && album.naturalWidth && p > .45 && p < .95) {
      ctx.save()
      ctx.translate(origin.x,origin.y)
      ctx.scale(scale,scale)
      // As the same pixels emerge in the room plate, release the temporary cutouts.
      const printOpacity = 1 - phase(p,.88,.95)
      for (const print of prints) hangPrint(ctx,album,print,p,printOpacity)
      ctx.restore()
    }
  }

  const repaint = () => { if (last > 0 && last < 1) draw(last,true,frameTop,lead,tail) }
  album.addEventListener('load',repaint)
  return {draw, reset() { album.removeEventListener('load',repaint); clear() }}
}
