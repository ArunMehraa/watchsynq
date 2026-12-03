import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useSurfacePresence } from '../useSurfacePresence'
import { ActionHint } from './ActionHint'
import { usePopupDismissal } from './popupDismissal'

export function RoomMenu({ label, children, className = '', triggerClassName = '', disabled, content, onOpen }: {
  label: string
  children: ReactNode
  className?: string
  triggerClassName?: string
  disabled?: boolean
  content: (close: () => void) => ReactNode
  onOpen?: () => void
}) {
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  usePopupDismissal(menu, open, restoreFocus => {
    setOpen(false)
    if (restoreFocus) trigger.current?.focus({ preventScroll: true })
  })

  const panel = useRef<HTMLDivElement>(null)
  const present = useSurfacePresence(open ? true : null, panel)
  const panelId = useId()
  const desktop = () => {
    const anchor = trigger.current
    return Boolean(anchor?.ownerDocument.defaultView?.matchMedia('(min-width: 781px)').matches && anchor.closest('.app-shell:not([data-tv])'))
  }
  useLayoutEffect(() => {
    const el = panel.current
    const anchor = trigger.current
    const win = anchor?.ownerDocument.defaultView
    if (!open || !el || !anchor || !win || !el.showPopover) return
    if (!desktop()) {
      if (!anchor.closest('.watch-room[data-mobile-room], .app-shell:has(.after-hours-rooms)') || !win.matchMedia('(max-width: 780px)').matches) return
      el.setAttribute('popover', 'manual')
      el.dataset.mobileSheet = 'true'
      el.showPopover()
      const breakpoint = win.matchMedia('(max-width: 780px)')
      const close = () => setOpen(false)
      breakpoint.addEventListener('change', close)
      return () => {
        breakpoint.removeEventListener('change', close)
        if (el.matches(':popover-open')) el.hidePopover()
      }
    }

    el.setAttribute('popover', 'manual')
    el.showPopover()
    const margin = 8
    function position() {
      if (!el || !anchor || !win) return
      const rect = anchor.getBoundingClientRect()
      const below = win.innerHeight - rect.bottom - 2 * margin
      const above = rect.top - 2 * margin
      const opensAbove = el.scrollHeight > below && above > below
      el.style.maxHeight = Math.max(40, opensAbove ? above : below) + 'px'
      const left = rect.left + rect.width / 2 < win.innerWidth / 2 ? rect.left : rect.right - el.offsetWidth
      const x = Math.max(margin, Math.min(left, win.innerWidth - el.offsetWidth - margin))
      el.style.left = x + 'px'
      el.style.transformOrigin = (rect.left + rect.width / 2 - x) + 'px ' + (opensAbove ? 'bottom' : 'top')
      el.dataset.above = String(opensAbove)
      el.style.top = Math.max(margin, opensAbove ? rect.top - el.offsetHeight - margin : rect.bottom + margin) + 'px'
    }
    position()
    const observer = new ResizeObserver(position)
    observer.observe(anchor)
    observer.observe(el)
    const breakpoint = win.matchMedia('(min-width: 781px)')
    const dismiss = () => setOpen(false)
    breakpoint.addEventListener('change', dismiss)
    win.addEventListener('resize', position)
    win.addEventListener('scroll', position, true)
    return () => {
      observer.disconnect()
      win.removeEventListener('resize', position)
      win.removeEventListener('scroll', position, true)
      breakpoint.removeEventListener('change', dismiss)
      if (el.matches(':popover-open')) el.hidePopover()
    }
  }, [open])
  return <div className={`room-menu ${className}`} ref={menu} onBlur={event => {
    if (open && desktop() && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
  }} onKeyDown={event => {
    if (!desktop() || !['ArrowDown','ArrowUp'].includes(event.key) ||
      (event.target instanceof Element && event.target.closest('input,textarea,select'))) return
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    if (!open) { onOpen?.(); setOpen(true) }
    requestAnimationFrame(() => {
      const items = Array.from(panel.current?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href]') ?? [])
      const current = items.indexOf(document.activeElement as HTMLElement)
      items[(current < 0 ? (step > 0 ? 0 : items.length - 1) : (current + step + items.length) % items.length)]?.focus()
    })
  }}>
    <button className={`room-menu-trigger ${triggerClassName}`} ref={trigger} type="button" aria-label={label} aria-expanded={open} disabled={disabled}
      aria-controls={open ? panelId : undefined} title={label} onClick={() => {
        if (!open) onOpen?.()
        setOpen(!open)
      }}>{children}</button>
    <ActionHint trigger={trigger} label={label} expanded={open} />
    {present && <div inert={!open} hidden={!open} className="room-menu-panel" ref={panel} id={panelId}>{content(() => {
      setOpen(false)
      trigger.current?.focus({ preventScroll: true })
    })}</div>}
  </div>
}
