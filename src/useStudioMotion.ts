import { useLayoutEffect, type RefObject } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'

gsap.registerPlugin(ScrollTrigger)

export function useStudioMotion(root: RefObject<HTMLElement | null>, reducedMotion: boolean) {
  useLayoutEffect(() => {
    const page = root.current
    if (!page || reducedMotion) return
    const media = gsap.matchMedia()
    media.add('(prefers-reduced-motion: no-preference)', () => {
      const lenis = new Lenis({
        lerp: 0.13,
        anchors: true,
        prevent: element => Boolean(element.closest('dialog, [data-lenis-prevent]')),
      })
      lenis.on('scroll', ScrollTrigger.update)
      const tick = (seconds: number) => lenis.raf(seconds * 1000)
      gsap.ticker.add(tick)
      page.querySelectorAll<HTMLElement>('[data-reveal]').forEach(block => {
        gsap.from(block.children, {
          y: 14, opacity: 0.2, duration: .65, stagger: .075, ease: 'power2.out',
          scrollTrigger: { trigger: block, start: 'top 96%', once: true },
          clearProps: 'transform,opacity',
        })
      })
      const frame = requestAnimationFrame(() => ScrollTrigger.refresh())
      return () => {
        cancelAnimationFrame(frame)
        gsap.ticker.remove(tick)
        lenis.destroy()
      }
    }, page)
    media.add('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)', () => {
      const cleanups = Array.from(page.querySelectorAll<HTMLElement>('.google-button, .feature-card')).map(el => {
        const tilt = el.classList.contains('feature-card')
        const x = gsap.quickTo(el, tilt ? 'rotationY' : 'x', { duration: .35 })
        const y = gsap.quickTo(el, tilt ? 'rotationX' : 'y', { duration: .35 })
        const move = (event: PointerEvent) => {
          const box = el.getBoundingClientRect()
          x(((event.clientX - box.left) / box.width - .5) * 7)
          y(((event.clientY - box.top) / box.height - .5) * (tilt ? -6 : 6))
        }
        const reset = () => { x(0); y(0) }
        el.addEventListener('pointermove', move)
        el.addEventListener('pointerleave', reset)
        return () => {
          el.removeEventListener('pointermove', move)
          el.removeEventListener('pointerleave', reset)
        }
      })
      return () => cleanups.forEach(cleanup => cleanup())
    }, page)
    return () => media.revert()
  }, [root, reducedMotion])
}
