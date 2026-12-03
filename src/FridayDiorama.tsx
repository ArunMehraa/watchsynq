import { useEffect, useRef, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import { makeApartments } from './fridayRooms'

const vertexSource = `
precision mediump float;
attribute vec3 position, normal, color;
attribute vec2 uv;
uniform vec3 target;
uniform vec2 angle;
uniform float aspect, span, assembly;
varying vec3 world, surface, paint;
varying vec2 film;
void main() {
  float yaw = angle.x, pitch = angle.y;
  vec3 right = vec3(cos(yaw), 0., -sin(yaw));
  vec3 forward = vec3(sin(yaw)*cos(pitch), sin(pitch), cos(yaw)*cos(pitch));
  vec3 placed = position;
  // The second apartment rises into the shared viewing plane as the lens widens.
  if (position.x > 0.) placed += vec3(.65,-2.1,-.45)*(1.-assembly);
  vec3 p = placed - target;
  float depth = dot(p, forward);
  float lens = 1. - depth / 34.;
  gl_Position = vec4(dot(p,right)/span, dot(p,cross(forward,right))*aspect/span, -depth/20., lens);
  world = position; surface = normalize(normal); paint = color; film = uv;
}`
const fragmentSource = `
precision mediump float;
varying vec3 world, surface, paint;
varying vec2 film;
uniform sampler2D footage;
uniform float time;
void main() {
  if (film.x >= 0.) {
    gl_FragColor = vec4(texture2D(footage, film).rgb * .94 + .045, 1.);
    return;
  }
  vec3 n = normalize(surface);
  bool cool = world.x > 0.;
  vec3 local = world - (cool ? vec3(2.75,.54,-.75) : vec3(-2.7,0.,.4));
  vec3 key = normalize(vec3(-.45,.92,.66));
  float light = .63 + .52 * max(dot(n,key),0.) + .08 * max(n.y,0.);
  vec3 lamp = vec3(1.94,1.99,-1.25) - local;
  float glow = 1. / (.65 + dot(lamp,lamp));
  vec3 tint = mix(vec3(1.05,.94,.87), vec3(.91,.96,1.08), float(cool));
  vec3 rgb = paint * light * tint + glow * vec3(.17,.086,.028);
  if (local.y < .125 && n.y > .7) {
    vec2 offset = (local.xz-vec2(.6,1.1))/vec2(1.35,.7);
    rgb *= .64 + .36*smoothstep(.4,1.25,length(offset));
  }
  float spill = exp(-1.2*length(local - vec3(.22,1.94,-1.68)));
  rgb += vec3(.03,.12,.15)*spill*(.92+.08*sin(time*2.));
  gl_FragColor = vec4(rgb,1.);
}`

function createProgram(gl: WebGLRenderingContext) {
  const program = gl.createProgram()
  if (!program) return null
  for (const [type, source] of [[gl.VERTEX_SHADER,vertexSource],[gl.FRAGMENT_SHADER,fragmentSource]] as const) {
    const shader = gl.createShader(type)
    if (!shader) { gl.deleteProgram(program); return null }
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if (gl.getProgramParameter(program, gl.LINK_STATUS)) return program
  gl.deleteProgram(program)
  return null
}

export function FridayDiorama() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const pauseRef = useRef<() => void>(() => {})
  const [ready, setReady] = useState(false)
  const [paused, setPaused] = useState(false)

  useEffect(() => {
    const canvas = canvasRef.current
    const hero = canvas?.closest<HTMLElement>('.friday-hero')
    if (!canvas || !hero) return
    const gl = canvas.getContext('webgl', { alpha: true, antialias: true, powerPreference: 'low-power' })
    if (!gl) return
    const program = createProgram(gl)
    if (!program) return
    const buffer = gl.createBuffer(), texture = gl.createTexture()
    gl.useProgram(program)
    gl.bindBuffer(gl.ARRAY_BUFFER,buffer)
    const geometry = makeApartments()
    gl.bufferData(gl.ARRAY_BUFFER, geometry, gl.STATIC_DRAW)
    for (const [name,size,offset] of [['position',3,0],['normal',3,3],['color',3,6],['uv',2,9]] as const) {
      const index = gl.getAttribLocation(program,name)
      gl.enableVertexAttribArray(index)
      gl.vertexAttribPointer(index,size,gl.FLOAT,false,44,offset*4)
    }
    gl.enable(gl.DEPTH_TEST)
    gl.bindTexture(gl.TEXTURE_2D,texture)
    for(const option of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D,option,gl.CLAMP_TO_EDGE)
    for(const option of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,option,gl.LINEAR)
    gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array([34,103,134]))
    const location = (name: string) => gl.getUniformLocation(program,name)
    const target = location('target'), angle = location('angle'), aspect = location('aspect'), span = location('span'), time = location('time')
    const assembly = location('assembly')
    const video = document.createElement('video')
    video.muted = true
    video.loop = true
    video.playsInline = true
    video.preload = 'none'
    video.src = '/friday/kalaloch.webm'
    const motion = matchMedia('(prefers-reduced-motion: reduce)')
    let stopped = motion.matches, visible = false, disposed = false, frame = 0
    let elapsed = stopped ? 5 : 0, previous = 0, lastVideoTime = -1
    let pointerX = 0, pointerY = 0, orbitX = 0, orbitY = 0
    let width = 1, height = 1, scroll = 0
    setPaused(stopped)
    function draw(ts: number) {
      if (!gl || !canvas || !hero || disposed) return
      frame = 0
      // Match film-like motion without redrawing at high-refresh display rates.
      if (!stopped && visible && previous && ts-previous < 1000/32) {
        frame = requestAnimationFrame(draw)
        return
      }
      if (!stopped && previous) elapsed += Math.min((ts-previous)/1000,.08)
      previous = ts
      const intro = stopped && motion.matches ? 1 : 1 - Math.pow(1 - Math.min(elapsed/3.7,1),3)
      orbitX += (pointerX-orbitX)*.07
      orbitY += (pointerY-orbitY)*.07
      const mobile = width < 520
      const travel = motion.matches ? 0 : scroll
      const yaw = .26 + intro*.13 + travel*.24 + orbitX*.13 + Math.sin(elapsed*.19)*.045
      gl.uniform2f(angle,yaw,.31+intro*.085+travel*.08+orbitY*.05)
      gl.uniform3f(target,-2.5*(1-intro),1.34,-.05)
      const ratio = width/height
      gl.uniform1f(aspect,ratio)
      gl.uniform1f(span,Math.max(3.7+2.66*intro,ratio*(mobile ? 2.65 : 2.72)) * (1-travel*.055))
      gl.uniform1f(time,elapsed)
      gl.uniform1f(assembly,intro)
      if (video.readyState >= 2 && lastVideoTime !== video.currentTime) {
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,video)
        lastVideoTime = video.currentTime
      }
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      gl.drawArrays(gl.TRIANGLES,0,geometry.length/11)
      hero.style.setProperty('--camera-title-x', (mobile ? 0 : (1-intro)*14-travel*10)+'px')
      hero.style.setProperty('--camera-title-y', (mobile ? (1-intro)*9-travel*6 : 0)+'px')
      if (!stopped && visible && !document.hidden) frame = requestAnimationFrame(draw)
    }
    function requestDraw() {
      if (!frame && !disposed && visible && !document.hidden) frame = requestAnimationFrame(draw)
    }
    function updatePlayback() {
      if (disposed) return
      cancelAnimationFrame(frame)
      frame = 0
      previous = 0
      if (visible && !document.hidden && !stopped) void video.play().catch(() => {})
      else video.pause()
      requestDraw()
    }
    function resize() {
      if (!canvas || !gl) return
      width = Math.max(1,canvas.clientWidth)
      height = Math.max(1,canvas.clientHeight)
      const density = Math.min(devicePixelRatio,1.75)
      canvas.width = Math.round(width*density)
      canvas.height = Math.round(height*density)
      gl.viewport(0,0,canvas.width,canvas.height)
      requestDraw()
    }
    function onScroll() {
      if (!hero || !visible) return
      scroll = Math.max(0,Math.min(1,-hero.getBoundingClientRect().top/hero.offsetHeight))
    }
    function pointer(e: PointerEvent) {
      if (!canvas || stopped || e.pointerType !== 'mouse') return
      const rect = canvas.getBoundingClientRect()
      pointerX = 2*(e.clientX-rect.left)/width-1
      pointerY = 1-2*(e.clientY-rect.top)/height
    }
    function leave() { pointerX = 0; pointerY = 0 }
    function setMotion(value: boolean) {
      stopped = value
      setPaused(value)
      if (motion.matches && stopped) elapsed = 5
      updatePlayback()
    }
    function preference() { setMotion(motion.matches) }
    pauseRef.current = () => setMotion(!stopped)
    const observer = new IntersectionObserver(([entry]) => {
      visible = !!entry?.isIntersecting
      onScroll()
      updatePlayback()
    })
    observer.observe(canvas)
    const sizing = new ResizeObserver(resize)
    sizing.observe(canvas)
    const poster = new Image()
    poster.onload = () => {
      if (!disposed && lastVideoTime < 0) {
        gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,poster)
        requestDraw()
      }
    }
    poster.src = '/screening-coast.webp'
    function lost() {
      disposed = true
      cancelAnimationFrame(frame)
      video.pause()
      setReady(false)
    }
    canvas.addEventListener('webglcontextlost', lost)
    canvas.addEventListener('pointermove',pointer)
    canvas.addEventListener('pointerleave',leave)
    window.addEventListener('scroll',onScroll,{passive:true})
    motion.addEventListener('change',preference)
    document.addEventListener('visibilitychange',updatePlayback)
    resize()
    setReady(true)
    return () => {
      disposed = true
      cancelAnimationFrame(frame)
      video.pause()
      video.removeAttribute('src')
      video.load()
      observer.disconnect()
      sizing.disconnect()
      canvas.removeEventListener('webglcontextlost',lost)
      canvas.removeEventListener('pointermove',pointer)
      canvas.removeEventListener('pointerleave',leave)
      window.removeEventListener('scroll',onScroll)
      motion.removeEventListener('change',preference)
      document.removeEventListener('visibilitychange',updatePlayback)
      gl.deleteTexture(texture)
      gl.deleteBuffer(buffer)
      gl.deleteProgram(program)
    }
  }, [])

  return <div className={'friday-theatre' + (ready ? ' is-rendered' : '')}>
    <div className="friday-stage-shadow" aria-hidden="true" />
    <canvas ref={canvasRef} role="img" aria-label="Two miniature apartments, one amber and one blue, with friends watching the same wave on their televisions." />
    {ready && <button type="button" className="friday-motion" onClick={() => pauseRef.current()}>
      {paused ? <Play size={13} /> : <Pause size={13} />} {paused ? 'Play scene' : 'Pause scene'}
    </button>}
  </div>
}
