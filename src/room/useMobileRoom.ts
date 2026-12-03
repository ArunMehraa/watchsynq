import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

const phoneLayout = '(max-width: 780px)'

const listeningLayout = '(max-width: 767px)'
const isPhone = () => window.matchMedia(listeningLayout).matches
function subscribePhone(change: () => void) {
  const phoneWidth = window.matchMedia(listeningLayout)
  phoneWidth.addEventListener('change', change)
  return () => phoneWidth.removeEventListener('change', change)
}

export function useMobileRoom(tvMode: boolean) {
  const [narrow, setNarrow] = useState(() => window.matchMedia(phoneLayout).matches)
  const frame = useRef<HTMLElement>(null)
  const mobile = narrow && !tvMode

  useEffect(() => {
    const query = window.matchMedia(phoneLayout)
    const sync = () => setNarrow(query.matches)
    query.addEventListener('change', sync)
    sync()
    return () => query.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    const room = frame.current
    const viewport = window.visualViewport
    if (!mobile || !room || !viewport) return
    let frameId = 0
    let restingHeight = viewport.height
    let restingWidth = viewport.width
    function update() {
      if (!room || !viewport || Math.abs(viewport.scale - 1) > 0.01) return
      const typing = document.activeElement?.matches('input:not([type="range"], [type="checkbox"], [type="file"], [type="radio"]), textarea, [contenteditable="true"]')
      if (Math.abs(restingWidth - viewport.width) > 1) {
        restingWidth = viewport.width
        restingHeight = viewport.height
      }
      const keyboardOpen = Boolean((typing || room.hasAttribute('data-room-keyboard')) &&
        Math.max(window.innerHeight, restingHeight) - viewport.height > 110)
      if (!typing && !keyboardOpen) restingHeight = viewport.height
      room.style.setProperty('--room-viewport-height', `${Math.round(viewport.height)}px`)
      room.style.setProperty('--room-viewport-top', `${Math.max(0, Math.round(viewport.offsetTop))}px`)
      room.toggleAttribute('data-room-keyboard', keyboardOpen)
    }
    const sync = () => {
      window.cancelAnimationFrame(frameId)
      frameId = window.requestAnimationFrame(update)
    }
    update()
    viewport.addEventListener('resize', sync)
    viewport.addEventListener('scroll', sync)
    window.addEventListener('resize', sync)
    document.addEventListener('focusin', sync)
    document.addEventListener('focusout', sync)
    return () => {
      viewport.removeEventListener('resize', sync)
      viewport.removeEventListener('scroll', sync)
      window.removeEventListener('resize', sync)
      document.removeEventListener('focusin', sync)
      document.removeEventListener('focusout', sync)
      window.cancelAnimationFrame(frameId)
      room.style.removeProperty('--room-viewport-height')
      room.style.removeProperty('--room-viewport-top')
      room.removeAttribute('data-room-keyboard')
    }
  }, [mobile])

  const phone = useSyncExternalStore(subscribePhone, isPhone)
  return { mobile, phone, frame }
}
