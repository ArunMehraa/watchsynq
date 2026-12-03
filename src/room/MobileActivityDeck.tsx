import { ProgressiveImage } from '../ProgressiveImage'
import { useLayoutEffect, useRef } from 'react'
import { ArrowRight } from 'lucide-react'
import { activityLaunchStatus, portals } from './activityCatalog'
import type { ActivityPortalProps } from './ActivityPortals'

export function MobileActivityDeck({ selected, preview, launch, canLaunch, ready, busy, error, screenUnavailable, screenTrigger }: ActivityPortalProps) {
  const track = useRef<HTMLDivElement>(null)
  const position = useRef(selected)
  position.current = selected

  function scrollToCard(index: number, smooth = false) {
    const row = track.current
    const card = row?.children[index] as HTMLElement | undefined
    const first = row?.firstElementChild as HTMLElement | null
    if (row && card && first) row.scrollTo({ left: card.offsetLeft - first.offsetLeft,
      behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant' })
  }

  useLayoutEffect(() => {
    const row = track.current
    if (!row) return
    const observer = new ResizeObserver(() => scrollToCard(position.current))
    observer.observe(row)
    return () => observer.disconnect()
  }, [])

  return <section className="mobile-activity-deck" aria-label="Choose an activity">
    <div className="mobile-activity-track" ref={track} onScroll={event => {
      const row = event.currentTarget
      const first = row.children[0] as HTMLElement
      const second = row.children[1] as HTMLElement
      const stride = second.offsetLeft - first.offsetLeft
      if (stride > 0) preview(Math.max(0, Math.min(portals.length - 1, Math.round(row.scrollLeft / stride))))
    }}>
      {portals.map((activity, index) => {
        const number = String(index + 1).padStart(2, '0')
        const reason = activityLaunchStatus(activity.id, canLaunch, ready, screenUnavailable)
        return <article key={activity.id} className="mobile-activity-card" data-selected={selected === index} aria-label={activity.label}>
          <ProgressiveImage sizes="90vw" previewOnly={Math.abs(index - selected) > 1} fetchPriority={index === selected ? "high" : "low"} src={activity.art} alt="" decoding="async"/>
          <span className="mobile-card-index">{number}</span>
          {selected !== index && <span className="mobile-card-spine" aria-hidden="true">{number} · {activity.label}</span>}
          <div className="mobile-card-copy" inert={selected !== index}>
            <small>{number} · {activity.eyebrow}</small>
            <h2>{activity.title} <em>{activity.italic}</em></h2>
            <p>{activity.detail}</p>
            <button type="button" ref={activity.id === 'screen' ? screenTrigger : undefined}
              onFocus={() => scrollToCard(index)} disabled={busy || Boolean(reason)} onClick={() => launch(activity.id)}>
              {activity.cta}<ArrowRight size={17}/>
            </button>
            {(error || reason) && <p className="mobile-card-status">{error || reason}</p>}
          </div>
        </article>
      })}
    </div>
    <nav className="mobile-activity-thumbs" aria-label="Preview activity">
      {portals.map((activity, index) => <button type="button" key={activity.id} aria-label={activity.label}
        aria-pressed={selected === index} onClick={() => scrollToCard(index, true)}>
        <ProgressiveImage sizes="60px" src={activity.art} alt=""/><span><small>{String(index + 1).padStart(2,'0')}</small>{activity.short}</span>
      </button>)}
    </nav>
  </section>
}
