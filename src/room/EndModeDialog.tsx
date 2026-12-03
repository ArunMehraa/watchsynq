import { useModalSurface } from './useModalSurface'
import { dismissDialogBackdrop } from './popupDismissal'
import { useRef } from 'react'
import type { StageMode } from './StageModeChooser'

const details = {
  karaoke: ['End karaoke?', 'This closes the stage and song queue for everyone in the room.', 'End karaoke'],
  music: ['End listening together?', 'This closes the music studio for everyone in the room.', 'End music'],
  video: ['End the room video?', 'This stops playback for everyone in the room.', 'End video'],
  exhibition: ['End photo gallery?', 'This closes the photo gallery for everyone and clears its image queue.', 'End photo gallery'],
  screen: ['End screen sharing?', 'This stops the screen share for everyone in the room.', 'Stop sharing'],
  movie: ['End the shared movie?', 'This stops the movie stream for everyone in the room.', 'End shared movie'],
} satisfies Record<StageMode, [string, string, string]>

export function EndModeDialog({ mode, onCancel, onConfirm }: {
  mode: StageMode; onCancel: () => void; onConfirm: () => void
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  const dialog = useModalSurface(cancel)

  const [heading, description, action] = details[mode]
  return <dialog className="invite-dialog end-mode-dialog" ref={dialog} role="alertdialog"
    aria-labelledby="end-mode-title" aria-describedby="end-mode-description" onClick={dismissDialogBackdrop} onCancel={event => {
      event.preventDefault()
      onCancel()
    }}>
    <h2 id="end-mode-title">{heading}</h2>
    <p id="end-mode-description">{description}</p>
    <div className="end-mode-actions">
      <button ref={cancel} type="button" className="button button-outline" onClick={onCancel}>Keep going</button>
      <button type="button" className="button end-mode-confirm" onClick={onConfirm}>{action}</button>
    </div>
  </dialog>
}
