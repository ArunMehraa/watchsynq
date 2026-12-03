import { useLayoutEffect, useRef, useState } from 'react'
import type { ChatMessage } from '../lib/supabase'
import { dismissDialogBackdrop } from './popupDismissal'
import { emojis } from './useWatchTools'

export function MobileMessageActions({ message, close, reply, react, ready }: {
  message: ChatMessage; close: () => void; reply: () => void; react: (emoji: string) => Promise<void>; ready: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useLayoutEffect(() => {
    const sheet = dialog.current
    sheet?.showModal()
    return () => sheet?.close()
  }, [])
  async function perform(action: () => Promise<void>, failure: string) {
    setBusy(true)
    try { await action(); close() }
    catch { setError(failure); setBusy(false) }
  }
  return <dialog ref={dialog} className="invite-dialog mobile-message-actions" aria-label="Message actions"
    onClick={dismissDialogBackdrop} onCancel={event => { event.preventDefault(); if (!busy) close() }}>
    <strong>{message.author}</strong><p>{message.body || (message.has_image ? 'Photo' : 'Video timestamp')}</p>
    <div aria-label="Reply with an emoji" role="group">{emojis.map(emoji =>
      <button key={emoji} disabled={busy || !ready} aria-label={'Reply with ' + emoji}
        onClick={() => void perform(() => react(emoji), 'Could not send this reply.')}>{emoji}</button>)}</div>
    <button disabled={busy} onClick={reply}>Reply</button>
    {message.body && <button disabled={busy} onClick={() => void perform(() => navigator.clipboard.writeText(message.body), 'Select the message text to copy it on this device.')}>Copy text</button>}
    <button disabled={busy} onClick={close}>Close</button>
    {error && <p role="alert">{error}</p>}
  </dialog>
}
