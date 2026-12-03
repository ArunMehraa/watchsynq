import { ProgressiveImage } from '../../ProgressiveImage'
import { Mic2 } from 'lucide-react'
import type { RefObject } from 'react'
import type { Viewer } from '../../room/useRoomChannel'
import { StageLevelMeter, VocalMeter, type Readings } from './VocalMeter'
import type { Singer } from './stage'

type Props = {
  phone: boolean
  peer: string
  online: boolean
  readLevel: (peer?: string) => number
  micOn: boolean
  duet: boolean
  performing: boolean
  singers: Singer[]
  viewers: Viewer[]
  readings: RefObject<Readings>
  canJoin: boolean
  join: () => void
}

export function MicSeats({ phone, peer, online, readLevel, micOn, duet, performing, singers, viewers, readings, canJoin, join }: Props) {
  const audience = viewers.filter(viewer => !singers.some(singer => viewer.peers.includes(singer.peer)))
  return <div className="karaoke-floor">
    <div className="karaoke-seats" role="group" aria-label="Stage microphones" aria-live="polite">
      {((duet || (phone && !performing)) ? ['Lead', 'Duet'] : ['Lead']).map((role, index) => {
        const singer = singers[index]
        const avatar = singer && viewers.find(viewer => viewer.peers.includes(singer.peer))?.avatar
        return <div className="karaoke-seat" key={role} data-unavailable={index === 1 && !duet || undefined} data-occupied={Boolean(singer)}>
          <span className="karaoke-avatar">{avatar ? <ProgressiveImage src={avatar} alt="" /> : singer ? singer.name.slice(0, 1) : <Mic2 size={18} />}</span>
          {performing && singer && (phone && index === 0 && singer.peer !== peer ?
            <StageLevelMeter read={readLevel} peer={singer.peer} label={singer.name + ' · lead and backing audio level'} /> : <VocalMeter peer={singer.peer} name={singer.name} readings={readings} />)}
          <span>{performing && singer ? <>{singer.name} <small>· {role} mic</small></> :
            <>Mic 0{index + 1} · {role} <small>— {phone && singer?.peer === peer ? 'You' : singer?.name ?? (index === 1 && !duet ? 'Solo mode' : 'Open')}</small></>}</span>
          {phone && singer?.peer === peer && (performing ? <small>{micOn ? 'Mic on' : 'Mic off'}</small> :
            <button type="button" disabled={!online} onClick={join}>Leave stage</button>)}
          {phone && !performing && !singer && <button type="button" className={index === 0 ? 'karaoke-primary' : undefined}
            disabled={!canJoin || index !== singers.length || (index === 1 && !duet)} onClick={join}>{index ? '+ Join duet' : '+ Take stage'}</button>}
          {performing && !singer && canJoin && index === singers.length &&
            <button type="button" onClick={join}>{index === 1 ? 'Join duet' : 'Take the stage'}</button>}
        </div>
      })}
    </div>
    {performing && audience.length > 0 && <small className="karaoke-audience" title={audience.map(v => v.name).join(', ')}>● {audience.length} listening</small>}
  </div>
}
