import { useModalSurface } from './useModalSurface'
import { LoadingStatus } from '../LoadingView'
import { dismissDialogBackdrop } from './popupDismissal'
import type { useDeviceJoin } from './useDeviceJoin'
import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'

export function DeviceJoin({ admission, signIn, signInBusy, authError, close, tvMode }: {
  admission: ReturnType<typeof useDeviceJoin>; signIn?: () => void; signInBusy: boolean; authError: string; close: () => void; tvMode: boolean
}) {
  const dialog = useModalSurface()
  const acceptButton = useRef<HTMLButtonElement>(null)
  const { join, busy, error, ended, retry, respond } = admission
  const code = join?.code


  const invited = join?.status === 'invited'
  useEffect(() => {
    if (tvMode && invited) acceptButton.current?.focus()
  }, [tvMode, invited])

  return (
    <dialog ref={dialog} className="invite-dialog device-join" aria-labelledby="device-join-title"
      onClick={dismissDialogBackdrop} onCancel={event => { event.preventDefault(); close() }}>
      <button type="button" className="icon-button dialog-close" aria-label="Close device code" onClick={close} disabled={busy}>
        <X size={19} aria-hidden="true" />
      </button>
      <h2 id="device-join-title">Your device code</h2>
      {ended && <p role="status">Your room session ended. Share your new code to rejoin.</p>}
      {error && <p className="notice" role="alert">{error}</p>}
      {authError && <p className="notice" role="alert">{authError}</p>}
      {code && <>
        <p>Give this code to the host. Keep this dialog open for their invitation.</p>
        <p className="device-code" aria-label={'Device code ' + code.split('').join(' ')}>{code.slice(0, 4)}-{code.slice(4)}</p>
      </>}
      {join?.status === 'invited' && <>
        <p role="status"><strong>{join.host_name}</strong> invited you to <strong>{join.room_name}</strong>.</p>
        <div className="device-join-actions">
          <button type="button" className="button button-primary" ref={acceptButton} data-tv-primary disabled={busy}
            onClick={() => void respond('accept')}>Accept and join</button>
          <button type="button" className="button button-outline" disabled={busy} onClick={() => void respond('leave')}>Decline</button>
        </div>
      </>}
      {!join && !error && !authError && <LoadingStatus>Getting your device code…</LoadingStatus>}
      {error && !join && <div className="device-join-actions">
        {signIn && <button type="button" className="button button-primary" onClick={signIn} disabled={signInBusy}>Sign in with Google</button>}
        <button type="button" className="button button-outline" onClick={retry}>Retry</button>
      </div>}
    </dialog>
  )
}
