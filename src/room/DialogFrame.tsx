import { useModalSurface } from './useModalSurface'
import { useRef, type ReactNode } from 'react'
import { dismissDialogBackdrop, usePopupDismissal } from './popupDismissal'

/** Mount around an open form. Use the native top layer for desktop forms and mobile sheets. */
export function DialogFrame({ label, close, children, mobileSheet = false }: { mobileSheet?: boolean; label: string; close: () => void; children: ReactNode }) {
  const formArea = useRef<HTMLFormElement>(null)
  const native = mobileSheet || window.matchMedia('(min-width: 781px)').matches && !document.querySelector('.app-shell[data-tv]')
  usePopupDismissal(formArea, !native, close)
  const dialog = useModalSurface(undefined, native)
  if (!native) return <div className="modal-backdrop" ref={node => { formArea.current = node?.querySelector('form') ?? null }}>{children}</div>
  return <dialog ref={dialog} className="ah-form-dialog" aria-label={label} onClick={dismissDialogBackdrop}
    onCancel={event => { event.preventDefault(); close() }}>{children}</dialog>
}
