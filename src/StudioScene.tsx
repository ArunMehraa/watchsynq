import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber'
import { RoundedBox } from '@react-three/drei/core/RoundedBox.js'
import { Component, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Group, MathUtils, PlaneGeometry, SRGBColorSpace, TextureLoader, VideoTexture, type Texture } from 'three'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

type Props = { page: HTMLElement; film: HTMLVideoElement; paused: boolean; onReady: (ready: boolean) => void }

// UV corners are sampled from the same studio film on both procedural cabinets.
const faceCorners = {
  ivory: [[591,448], [1110,440], [578,812], [1103,840]],
  clay: [[767,162], [1050,150], [763,390], [1060,400]],
}

function Receiver({ finish, face }: { finish: keyof typeof faceCorners; face: Texture }) {
  const small = finish === 'clay'
  const front = useMemo(() => {
    const geometry = new PlaneGeometry(2.78, 1.94)
    const uv = geometry.attributes.uv!
    faceCorners[finish].forEach(([x, y], i) => uv.setXY(i, x! / 1536, 1 - y! / 1024))
    return geometry
  }, [finish])
  useEffect(() => () => front.dispose(), [front])
  return <group>
    <RoundedBox args={[3, 2.16, 1.68]} radius={.18} smoothness={3} bevelSegments={2}>
      <meshStandardMaterial color={small ? '#bb602e' : '#e8cf9f'} roughness={.68} />
    </RoundedBox>
    <mesh geometry={front} position={[0,0,.846]}>
      <meshBasicMaterial map={face} toneMapped={false} />
    </mesh>
    {Array.from({ length: 9 }, (_, i) => <mesh key={i} position={[1.499, -.48 + i * .095, .03]}>
      <boxGeometry args={[.012,.031,.79]} /><meshStandardMaterial color={small ? '#703a22' : '#8b785d'} />
    </mesh>)}
    {[-1,1].map(x => <mesh key={x} position={[x,-1.12,.37]}>
      <cylinderGeometry args={[.12,.11,.125,12]} /><meshStandardMaterial color="#685c49" />
    </mesh>)}
  </group>
}

function Sets({ page, film, paused, onReady }: Props) {
  const still = useLoader(TextureLoader, '/cinema/twin-set.webp')
  const [screenFilm, setScreenFilm] = useState<VideoTexture | null>(null)
  useEffect(() => {
    still.colorSpace = SRGBColorSpace
    const texture = new VideoTexture(film)
    texture.colorSpace = SRGBColorSpace
    const sync = () => setScreenFilm(film.readyState >= 2 && !film.error ? texture : null)
    sync()
    film.addEventListener('loadeddata', sync)
    film.addEventListener('error', sync)
    return () => {
      film.removeEventListener('loadeddata', sync)
      film.removeEventListener('error', sync)
      texture.dispose()
    }
  }, [film, still])
  const model = useRef<Group>(null)
  const top = useRef<Group>(null)
  const invalidate = useThree(state => state.invalidate)
  const gl = useThree(state => state.gl)
  const motion = useRef({ scroll: 0, pointerX: 0, pointerY: 0, elapsed: 0 })
  const anchors = useMemo(() => Array.from(page.querySelectorAll<HTMLElement>('[data-scene-anchor]')), [page])
  const visible = useRef(true)
  const layout = useRef<{ x: number; y: number; width: number; height: number }[]>([])
  useLayoutEffect(() => {
    const measure = () => {
      layout.current = anchors.map(el => {
        const rect = el.getBoundingClientRect()
        return { x: rect.left + rect.width / 2, y: rect.top + window.scrollY + rect.height / 2, width: rect.width, height: rect.height }
      })
      invalidate()
    }
    measure()
    const onScreen = new Set<Element>()
    const intersection = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) onScreen.add(entry.target)
        else onScreen.delete(entry.target)
      }
      visible.current = onScreen.size > 0
      invalidate()
    }, { rootMargin: '100px 0px' })
    anchors.forEach(el => intersection.observe(el))
    const observer = new ResizeObserver(measure)
    observer.observe(page)
    anchors.forEach(el => observer.observe(el))
    const trigger = ScrollTrigger.create({
      trigger: page, start: 'top top', end: 'bottom bottom',
      onUpdate: self => { motion.current.scroll = self.progress; invalidate() },
      onRefresh: measure,
    })
    const pointer = (event: PointerEvent) => {
      motion.current.pointerX = event.clientX / window.innerWidth - .5
      motion.current.pointerY = event.clientY / window.innerHeight - .5
      invalidate()
    }
    const lost = () => onReady(false)
    const restored = () => { onReady(true); invalidate() }
    gl.domElement.addEventListener('webglcontextlost', lost)
    gl.domElement.addEventListener('webglcontextrestored', restored)
    window.addEventListener('pointermove', pointer, { passive: true })
    const scrolled = () => invalidate()
    window.addEventListener('scroll', scrolled, { passive: true })
    onReady(true)
    return () => {
      trigger.kill()
      observer.disconnect()
      intersection.disconnect()
      window.removeEventListener('pointermove', pointer)
      window.removeEventListener('scroll', scrolled)
      gl.domElement.removeEventListener('webglcontextlost', lost)
      gl.domElement.removeEventListener('webglcontextrestored', restored)
      onReady(false)
    }
  }, [anchors, gl, invalidate, onReady, page])
  useEffect(() => { invalidate() }, [paused, invalidate])
  useFrame(({ size }, delta) => {
    const [hero, closing] = layout.current
    if (!hero || !closing || !model.current || !top.current) return
    const state = motion.current
    const t = MathUtils.smoothstep(window.scrollY + size.height * .5, hero.y + hero.height * .4, closing.y - closing.height * .35)
    const x = MathUtils.lerp(hero.x, closing.x, t)
    const y = MathUtils.lerp(hero.y, closing.y, t) - window.scrollY
    const scale = MathUtils.lerp(Math.min(hero.width / 4.6, hero.height / 5.25), Math.min(closing.width / 5.2, closing.height / 5.6), t)
    model.current.visible = visible.current && y > -scale * 3 && y < size.height + scale * 3
    if (!model.current.visible) return
    if (!paused) state.elapsed += Math.min(delta, .06)
    const float = Math.sin(state.elapsed * .9) * .036
    model.current.position.set(x - size.width / 2, size.height / 2 - y + (float - .80) * scale, 0)
    model.current.scale.setScalar(scale)
    model.current.rotation.y = MathUtils.damp(model.current.rotation.y, -.40 - state.scroll * .54 + (paused ? 0 : state.pointerX * .23), 6, delta)
    model.current.rotation.x = .09 + (paused ? 0 : state.pointerY * .055)
    top.current.position.y = 1.84 + t * .23
    top.current.rotation.y = .12 + t * .22
    if (!paused && !document.hidden) invalidate()
  })
  return <group ref={model}>
    <Receiver finish="ivory" face={screenFilm ?? still} />
    <group ref={top} position={[.12,1.84,-.09]} scale={.65}>
      <Receiver finish="clay" face={screenFilm ?? still} />
      {[-1,1].map(side => <group key={side} position={[.1,1.06,-.23]} rotation={[0,0,side*.58]}>
        <mesh position={[0,.48,0]}><cylinderGeometry args={[.018,.031,.96,10]} /><meshStandardMaterial color="#837866" metalness={.35} /></mesh>
        <mesh position={[0,.96,0]}><sphereGeometry args={[.048,10,8]} /><meshStandardMaterial color="#b2a896" /></mesh>
      </group>)}
    </group>
  </group>
}

class SceneBoundary extends Component<{ children: ReactNode; onFail: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch() { this.props.onFail() }
  render() { return this.state.failed ? null : this.props.children }
}

gsap.registerPlugin(ScrollTrigger)

export default function StudioScene(props: Props) {
  return <div className="studio-canvas" aria-hidden="true">
    <SceneBoundary onFail={() => props.onReady(false)}>
      <Canvas orthographic camera={{ position: [0,0,1200], near: 1, far: 2700, zoom: 1 }}
        dpr={[1,2]} frameloop="demand" gl={{ alpha: true, antialias: true, powerPreference: 'low-power' }} fallback={null}>
        <hemisphereLight args={['#fff7df','#a4aaa0',2.0]} />
        <directionalLight position={[-3,5,4]} intensity={2.1} color="#fff2d7" />
        <Suspense fallback={null}><Sets {...props} /></Suspense>
      </Canvas>
    </SceneBoundary>
  </div>
}
