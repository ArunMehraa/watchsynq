import { ProgressiveImage } from '../ProgressiveImage'
import { useId, useRef, type KeyboardEvent, type RefObject } from 'react'
import { motion, useIsPresent, useReducedMotion } from 'framer-motion'
import { ArrowRight } from 'lucide-react'
import './activity-portals.css'

import { activityLaunchStatus, portals } from './activityCatalog'

export type ActivityPortalProps = {
  selected: number
  preview: (index: number) => void
  launch: (activity: typeof portals[number]['id']) => void
  canLaunch: boolean
  busy: boolean
  ready: boolean
  screenUnavailable: string
  error: string
  screenTrigger: RefObject<HTMLButtonElement | null>
}

export function ActivityPortals({ selected, preview, launch, canLaunch, busy, ready, screenUnavailable, error, screenTrigger }: ActivityPortalProps) {
  const track = useRef<HTMLElement>(null)
  const group = useId()
  const present = useIsPresent()
  const reduced = useReducedMotion()

  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    let next: number
    if (event.key === 'ArrowRight') next = (selected + 1) % portals.length
    else if (event.key === 'ArrowLeft') next = (selected + portals.length - 1) % portals.length
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = portals.length - 1
    else if (/^[1-6]$/.test(event.key)) next = Number(event.key) - 1
    else return
    event.preventDefault()
    event.stopPropagation()
    preview(next)
    track.current?.querySelectorAll<HTMLButtonElement>('.portal-preview')[next]?.focus({ preventScroll: true })
  }

  return <motion.section className="activity-portals" inert={!present} data-leaving={!present || undefined}
    exit={{ opacity: 0 }} transition={{ duration: reduced ? 0 : .32, ease: [.42, 0, .75, 1] }} aria-label="Choose an activity" ref={track} onKeyDown={navigate}>
    {portals.map((portal, index) => {
      const active = index === selected
      const number = String(index + 1).padStart(2, '0')
      const reason = activityLaunchStatus(portal.id, canLaunch, ready, screenUnavailable)
      const panelId = group + portal.id
      return <article key={portal.id} className="activity-portal" data-activity={portal.id} data-expanded={active}>
        <ProgressiveImage className="portal-scene" sizes={active ? "65vw" : "10vw"} loading="eager" fetchPriority={active ? "high" : "low"} src={portal.art} decoding="async" alt="" />
        <button type="button" className="portal-preview" aria-label={number + ', ' + portal.label + ' preview'}
          aria-expanded={active} aria-controls={panelId} tabIndex={active ? 0 : -1} onClick={() => preview(index)}>
          <span className="portal-index" aria-hidden="true">{number}</span>
          <span className="portal-spine" aria-hidden="true"><span>{number} · </span>{portal.label}</span>
        </button>
        <div className="portal-copy" id={panelId} inert={!active} aria-hidden={!active}>
          <p className="portal-eyebrow">{number} · {portal.eyebrow}</p>
          <h2>{portal.title} <em>{portal.italic}</em></h2>
          <p className="portal-description">{portal.detail}</p>
          <button type="button" className="portal-launch" disabled={Boolean(reason) || busy}
            ref={portal.id === 'screen' ? screenTrigger : undefined}
            onClick={() => launch(portal.id)}>{portal.cta}<ArrowRight size={17} aria-hidden="true" /></button>
          {active && (reason || error) && <p className="portal-status" role="status">{error || reason}</p>}
        </div>
      </article>
    })}
  </motion.section>
}
