import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useSurfacePresence } from '../useSurfacePresence'
import { dismissDialogBackdrop } from './popupDismissal'

type Question = { title: string; message: string; action: string; destructive?: boolean }

export function useConfirmation() {
  const [question, setQuestion] = useState<Question | null>(null)
  const answer = useRef<((confirmed: boolean) => void) | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const shown = useSurfacePresence(question, dialog)
  const id = useId()

  const ask = useCallback((next: Question) => {
    if (!window.matchMedia('(min-width: 781px)').matches || document.querySelector('.app-shell[data-tv]')) {
      return Promise.resolve(window.confirm(next.message))
    }
    if (answer.current) return Promise.resolve(false)
    return new Promise<boolean>(resolve => {
      answer.current = resolve
      setQuestion(next)
    })
  }, [])

  useLayoutEffect(() => {
    const el = dialog.current
    if (!question || !el) return
    el.showModal()
    el.querySelector<HTMLButtonElement>('button')?.focus()
    return () => el.close()
  }, [question])
  useEffect(() => () => { answer.current?.(false); answer.current = null }, [])

  function respond(confirmed: boolean) {
    dialog.current?.close()
    answer.current?.(confirmed)
    answer.current = null
    setQuestion(null)
  }

  const confirmation = shown && <dialog inert={!question} className="invite-dialog end-mode-dialog" ref={dialog}
    role="alertdialog" aria-labelledby={id} aria-describedby={id + '-message'} onClick={dismissDialogBackdrop}
    onCancel={event => { event.preventDefault(); respond(false) }}>
    <h2 id={id}>{shown.title}</h2>
    <p id={id + '-message'}>{shown.message}</p>
    <div className="end-mode-actions">
      <button type="button" className="button button-outline" onClick={() => respond(false)}>Cancel</button>
      <button type="button" className={shown.destructive ? 'button end-mode-confirm' : 'button button-primary'}
        onClick={() => respond(true)}>{shown.action}</button>
    </div>
  </dialog>
  return { ask, confirmation }
}
