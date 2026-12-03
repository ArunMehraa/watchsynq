import { useEffect, useRef, type RefObject } from 'react'

/** A visual copy of an icon button's accessible name, independent of its menu. */
export function ActionHint({ trigger, label, expanded }: {
  trigger: RefObject<HTMLButtonElement | null>; label: string; expanded: boolean
}) {
  const hint = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = hint.current
    const button = trigger.current
    const win = button?.ownerDocument.defaultView
    if (!el || !button || !win || !el.showPopover || expanded || !button.closest('.app-shell:not([data-tv])')) return
    const media = win.matchMedia('(min-width: 781px) and (hover: hover)')
    let timer = 0
    let replacedTitle = false
    const hide = () => {
      win.clearTimeout(timer)
      if (el.matches(':popover-open')) el.hidePopover()
      if (replacedTitle && !button.hasAttribute('title')) button.title = label
      replacedTitle = false
    }
    const schedule = () => {
      if (!media.matches || button.textContent?.trim() === label || button.disabled) return
      hide()
      if (button.title === label) { button.removeAttribute('title'); replacedTitle = true }
      timer = win.setTimeout(() => {
        if (!button.isConnected) return
        el.showPopover()
        const rect = button.getBoundingClientRect()
        const gap = 7
        el.style.left = Math.max(gap, Math.min(win.innerWidth - el.offsetWidth - gap,
          rect.left + (rect.width - el.offsetWidth) / 2)) + 'px'
        el.style.top = (rect.bottom + gap + el.offsetHeight < win.innerHeight
          ? rect.bottom + gap : Math.max(gap, rect.top - el.offsetHeight - gap)) + 'px'
      }, 500)
    }
    const focus = () => { if (button.matches(':focus-visible')) schedule() }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') hide() }
    button.addEventListener('pointerenter', schedule)
    button.addEventListener('focus', focus)
    button.addEventListener('pointerleave', hide)
    button.addEventListener('blur', hide)
    button.addEventListener('pointerdown', hide)
    win.addEventListener('keydown', escape)
    win.addEventListener('scroll', hide, true)
    win.addEventListener('resize', hide)
    return () => {
      hide()
      button.removeEventListener('pointerenter', schedule)
      button.removeEventListener('focus', focus)
      button.removeEventListener('pointerleave', hide)
      button.removeEventListener('blur', hide)
      button.removeEventListener('pointerdown', hide)
      win.removeEventListener('keydown', escape)
      win.removeEventListener('scroll', hide, true)
      win.removeEventListener('resize', hide)
    }
  }, [trigger, label, expanded])
  return <span ref={hint} className="ah-action-hint" popover="manual" aria-hidden="true">{label}</span>
}
