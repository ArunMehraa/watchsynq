import { useLayoutEffect, useState, type RefObject } from 'react'

export function afterSurfaceExit(element: HTMLElement | null, remove: () => void) {
  let active = true
  const frame = requestAnimationFrame(() => {
    const transitions = element?.getAnimations().filter(animation => 'transitionProperty' in animation) ?? []
    void Promise.allSettled(transitions.map(animation => animation.finished)).then(() => {
      if (active) remove()
    })
  })
  return () => { active = false; cancelAnimationFrame(frame) }
}

/** Retain the last surface content while its native top-layer exit is painting. */
export function useSurfacePresence<T>(value: T | null, surface: RefObject<HTMLElement | null>) {
  const [previous, setPrevious] = useState(value)
  useLayoutEffect(() => {
    if (value !== null) {
      setPrevious(value)
      return
    }
    return afterSurfaceExit(surface.current, () => setPrevious(null))
  }, [surface, value])
  return value ?? previous
}
