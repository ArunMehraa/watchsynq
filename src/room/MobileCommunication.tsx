import { ProgressiveImage } from '../ProgressiveImage'
import { useRef } from 'react'
import { Headphones, ListVideo, MessageCircle, Users } from 'lucide-react'
import type { MobileRoomView } from './RoomSidebar'
import { portals } from './activityCatalog'

type Tab = Exclude<MobileRoomView, 'stage'>

export function MobileCommunicationDock({ queueCount, queue, hidden, people, unread, voiceLive, open }: {
  queueCount?: number; queue: boolean; hidden: boolean; people: number; unread: boolean; voiceLive: boolean; open: (tab: Tab) => void
}) {
  return <nav className="mobile-comms-dock" hidden={hidden} aria-label="Room communication">
    <button onClick={() => open('Chat')} data-live={unread || undefined} aria-label={unread ? 'Chat, unread messages' : 'Chat'}><MessageCircle size={16}/>Chat</button>
    {queue && <button onClick={() => open('Queue')} data-live={Boolean(queueCount) || undefined} aria-label={'Queue, ' + (queueCount || 0) + ' items'}><ListVideo size={17}/></button>}
    <button onClick={() => open('Voice')} data-live={voiceLive || undefined} aria-label={voiceLive ? 'Voice, participants connected' : 'Voice'}><Headphones size={17}/></button>
    <button aria-label={'People ' + people} onClick={() => open('People')}><Users size={16} className="mobile-people-icon"/><span>People</span> {people}</button>
  </nav>
}

export function MobileStageContext({ activity, title, status, close }: {
  activity: typeof portals[number]; title?: string; status: string; close: () => void
}) {
  const touch = useRef(0)
  return <header className="mobile-stage-context"
    onTouchStart={event => { touch.current = event.touches[0]?.clientY ?? 0 }}
    onTouchEnd={event => { if ((event.changedTouches[0]?.clientY ?? 0) - touch.current > 55) close() }}>
    <ProgressiveImage sizes="80px" src={activity.art} alt=""/>
    <div><strong>{title || (String(portals.indexOf(activity) + 1).padStart(2, '0') + ' · ' + activity.label)}</strong><small>{status}</small></div>
    <button onClick={close} aria-label="Return to stage">Stage ↗</button>
  </header>
}
