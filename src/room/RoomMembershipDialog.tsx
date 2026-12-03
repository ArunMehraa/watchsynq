import { useModalSurface } from './useModalSurface'
import { dismissDialogBackdrop } from './popupDismissal'
import { useId, useRef, useState } from 'react'

export type RoomMembershipAction = 'leave' | 'delete'

export function RoomMembershipDialog({ action, name, onClose, confirm }: {
  action: RoomMembershipAction; name: string; onClose: () => void; confirm: () => Promise<void>
}) {
  const cancel = useRef<HTMLButtonElement>(null)
  const dialog = useModalSurface(cancel)
  const running = useRef(false)
  const title = useId()
  const description = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const deleting = action === 'delete'


  async function submit() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    try { await confirm() }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update the room. Try again.') }
    finally { running.current = false; setBusy(false) }
  }

  return <dialog ref={dialog} className="invite-dialog end-mode-dialog" role="alertdialog" aria-labelledby={title}
    aria-describedby={description} onClick={dismissDialogBackdrop} onCancel={event => { event.preventDefault(); if (!running.current) onClose() }}>
    <h2 id={title}>{deleting ? 'Delete this room?' : 'Leave this room?'}</h2>
    <p id={description}>{deleting
      ? `Deleting “${name}” permanently removes its chat, attachments, watch history, and queue for everyone.`
      : `You’ll need the host’s approval to rejoin “${name}”.`}</p>
    {error && <p className="notice mt-2" role="alert">{error}</p>}
    <div className="end-mode-actions">
      <button ref={cancel} type="button" className="button button-outline" disabled={busy} onClick={onClose}>Cancel</button>
      <button type="button" className="button end-mode-confirm" disabled={busy} onClick={() => void submit()}>
        {deleting ? busy ? 'Deleting…' : 'Delete room' : busy ? 'Leaving…' : 'Leave room'}
      </button>
    </div>
  </dialog>
}
