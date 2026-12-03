import { ProgressiveImage } from '../ProgressiveImage'
import { dismissDialogBackdrop } from './popupDismissal'
import { useRef } from 'react'
import { X } from 'lucide-react'

export function RoomPicture({ picture, previewName }: { picture?: string | null; previewName?: string }) {
  const dialog = useRef<HTMLDialogElement>(null)
  if (!picture) {
    if (!previewName) return null
    const [initial] = previewName.trim().normalize('NFC')
    return <span className="room-picture room-picture-initial" aria-hidden="true">
      {initial?.toLocaleUpperCase()}
    </span>
  }
  if (!previewName) return <ProgressiveImage className="room-picture" sizes="64px" src={picture} alt="" />
  return <>
    <button type="button" className="room-picture-preview" aria-label={`Enlarge ${previewName} room picture`}
      onClick={() => dialog.current?.showModal()}>
      <ProgressiveImage className="room-picture" sizes="64px" src={picture} alt="" />
    </button>
    <dialog ref={dialog} className="room-picture-dialog" aria-label={`${previewName} room picture`}
      onClick={dismissDialogBackdrop}>
      <header className="room-picture-dialog-heading">
        <h2>{previewName}</h2>
        <button type="button" className="icon-button" aria-label="Close room picture" onClick={() => dialog.current?.close()}>
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <ProgressiveImage src={picture} alt={`${previewName} room picture`} />
    </dialog>
  </>
}

const covers = [
  { src: '/transform/room-vinyl.webp', name: 'Listening lounge' },
  { src: '/transform/room-observatory.webp', name: 'Observatory' },
  { src: '/transform/room-library.webp', name: 'Midnight library' },
  { src: '/transform/room-conservatory.webp', name: 'Conservatory' },
  { src: '/transform/room-screening.webp', name: 'Screening room' },
  { src: '/transform/rooms-stage-master.png', name: 'After Hours stage' },
  { src: '/transform/micimage.png', name: 'Karaoke mic' },
]

export function randomRoomCover() {
  return covers[Math.floor(Math.random() * covers.length)]!.src
}

export function roomCover(picture?: string | null) {
  return (covers.find(cover => cover.src === picture) ?? covers[0]!).src
}

export function RoomCoverPicker({ value, change, disabled }: {
  value?: string | null; change: (src: string) => void; disabled?: boolean
}) {
  return <fieldset className="room-cover-picker" disabled={disabled}><legend>Room cover</legend>
    {covers.map(cover => <button type="button" key={cover.src} aria-pressed={value === cover.src}
      onClick={() => change(cover.src)}><ProgressiveImage sizes="120px" src={cover.src} alt="" /><span>{cover.name}</span></button>)}
  </fieldset>
}
