import { ProgressiveImage } from '../ProgressiveImage'
import { ArrowLeft, ChevronDown, Clapperboard, GalleryHorizontalEnd, Headphones, Mic2, MonitorUp, Plus, Video } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { RoomMenu } from './RoomMenu'
import type { Viewer } from './useRoomChannel'
import './room-navigation.css'

const activities = [
  { id: 'video', label: 'Watch Together', Icon: Clapperboard },
  { id: 'music', label: 'Listen Together', Icon: Headphones },
  { id: 'karaoke', label: 'Karaoke', Icon: Mic2 },
  { id: 'gallery', label: 'Photo Gallery', Icon: GalleryHorizontalEnd },
  { id: 'screen', label: 'Share screen', Icon: MonitorUp },
  { id: 'offline', label: 'Sync offline video', Icon: Video },
] as const
export type NavActivity = typeof activities[number]['id']

type Props = {
  phone?: boolean
  modeTarget?: HTMLElement | null
  listeningTools?: ReactNode; listeningStatus?: string
  mobileBack?: ReactNode; previewIndex?: number; communicationOpen?: boolean
  name: string; code?: string | null; hostName?: string; role: string; status: string
  viewers: Pick<Viewer, 'id' | 'name' | 'avatar'>[]; activity: NavActivity | null
  title?: string; online: boolean; disabled: (mode: NavActivity) => boolean
  choose: (mode: NavActivity) => void; stage?: () => void; canSwitch: boolean
  people: () => void; invite: () => void; requests: ReactNode; settings: ReactNode
}

export function RoomNavigation({ phone, name, code, hostName, role, status, viewers, activity, title, online, disabled,
  choose, stage, canSwitch, people, invite, requests, settings, mobileBack, previewIndex, communicationOpen, listeningTools, listeningStatus, modeTarget }: Props) {
  const [copyStatus, setCopyStatus] = useState('')
  const [compact, setCompact] = useState(() => matchMedia('(max-width:1199px)').matches)
  useEffect(() => {
    const media = matchMedia('(max-width:1199px)')
    const change = () => setCompact(media.matches)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])
  const limit = compact ? 2 : 3
  const label = title || activities.find(a => a.id === activity)?.label || 'Choose activity'
  const ModeIcon = activities.find(item => item.id === activity)?.Icon ?? GalleryHorizontalEnd
  const shortLabel = activity ? ({video:'Watch',music:'Listen',karaoke:'Karaoke',gallery:'Gallery',screen:'Screen',offline:'Offline'})[activity] : 'Modes'
  const heading = <>{mobileBack && <ModeIcon size={18} aria-hidden="true"/>}<em>{mobileBack && phone ? shortLabel : label}</em>{canSwitch && <ChevronDown size={12} />}</>
  const selector = canSwitch ? <RoomMenu label={'Switch activity: ' + label} className="rn-activity" content={close => <>
        <small>Switch activity</small>
        {activities.map(({ id, label: text, Icon }) => <button key={id} disabled={disabled(id)} aria-current={activity === id || undefined}
          onClick={() => { close(); if (activity !== id) choose(id) }}><Icon size={16}/>{text}</button>)}
        {stage && <button onClick={() => { close(); stage() }}><ArrowLeft size={16}/>All activities</button>}
      </>}>{heading}</RoomMenu> : <span className="rn-activity">{heading}</span>
  return <nav className={mobileBack ? "ah-room-nav mobile-room-header" : "ah-room-nav"} aria-label="Inside room">
    {mobileBack && modeTarget && createPortal(selector, modeTarget)}
    {mobileBack}
    {mobileBack && <span className="rn-mobile-wordmark">synq</span>}
    <div className="rn-context" hidden={communicationOpen || Boolean(mobileBack && !listeningTools && previewIndex === undefined)}>
      {stage && !mobileBack && <button className="rn-stage" aria-label="Back to stage" title="Back to stage" onClick={stage}><ArrowLeft size={16}/><span>Stage</span></button>}
      {!mobileBack && selector}
      {listeningStatus && <small className="phone-music-presence" title={listeningStatus}>{listeningStatus}</small>}
      {listeningTools}
      {previewIndex !== undefined && <em className="mobile-choose-title">Choose activity</em>}
      {previewIndex !== undefined && <span className="mobile-activity-counter">{String(previewIndex + 1).padStart(2, '0')} / 06</span>}
    </div>
    <div className="rn-medallion">
      <RoomMenu label={name} className="rn-info" onOpen={() => setCopyStatus('')} content={() => <>
        <strong className="rn-detail-title">{name}</strong>
        <dl className="rn-detail-list">
          {hostName && <><dt>Host</dt><dd>{hostName}</dd></>}
          <dt>Your role</dt><dd>{role}</dd>
          <dt>Room</dt><dd>Encrypted</dd>
          <dt>Connection</dt><dd>{status}</dd>
        </dl>
        {code && <button onClick={async () => { try { await navigator.clipboard.writeText(code); setCopyStatus('Copied') } catch { setCopyStatus(code) } }}>{copyStatus || 'Copy room code'}</button>}
      </>}><i className="rn-dot" data-online={online}/><span>{name}</span>{phone && mobileBack && viewers[0] && <i className="rn-phone-avatar" aria-hidden="true">{viewers[0].avatar ? <ProgressiveImage src={viewers[0].avatar} alt=""/> : viewers[0].name.slice(0,1)}</i>}</RoomMenu>
      <button hidden={Boolean(phone && mobileBack)} className="rn-people" aria-label={'Show people in room (' + viewers.length + ')'} title={viewers.map(v => v.name).join(', ')} onClick={people}>
        {viewers.slice(0,limit).map(v => <span key={v.id}>{v.avatar ? <ProgressiveImage src={v.avatar} alt="" referrerPolicy="no-referrer"/> : v.name.slice(0,1)}</span>)}
        {viewers.length > limit && <span>+{viewers.length - limit}</span>}
      </button>
      <div className="rn-invite-wrap">{requests}<button className="rn-invite" onClick={invite}><Plus size={16}/>Invite</button></div>
    </div>
    <div className="rn-settings">{settings}</div>
  </nav>
}
