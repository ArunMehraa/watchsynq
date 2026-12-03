import { usePresence } from 'framer-motion'
import { useLayoutEffect, useRef, type RefObject } from 'react'
import { afterSurfaceExit } from '../useSurfacePresence'

/** Release native focus and modality immediately; only retain the outgoing paint. */
export function useModalSurface(focus?: RefObject<HTMLElement | null>, enabled = true) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [present, remove] = usePresence()
  useLayoutEffect(() => {
    const element = dialog.current
    if (!present) {
      if (remove) return afterSurfaceExit(element, remove)
      return
    }
    if (!enabled || !element) return
    element.showModal()
    focus?.current?.focus({ preventScroll: true })
    return () => element.close()
  }, [enabled, focus, present, remove])
  return dialog
}
