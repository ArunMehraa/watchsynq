import { useRef, useState, type FormEvent } from 'react'
import { deviceJoinError, inviteDevice, normalizeDeviceCode } from '../lib/deviceJoin'

export function DeviceInviteForm({ roomId }: { roomId: string }) {
  const [code, setCode] = useState('')
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    setStatus('')
    setError('')
    const normalized = normalizeDeviceCode(code)
    if (!normalized) {
      setError('Enter the eight-character code shown on the guest’s device.')
      return
    }
    submitting.current = true
    setBusy(true)
    try {
      if (await inviteDevice(roomId, normalized)) {
        setCode('')
        setStatus('Invitation sent. The guest can accept it on their device.')
      } else {
        setError('This code is unavailable. Ask the guest for their current code.')
      }
    } catch (cause) {
      setError(deviceJoinError(cause, 'Could not send the invitation. Try again.'))
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  return (
    <form className="invite-copy-options device-invite" onSubmit={invite}>
      <p>Ask the guest to select <strong>Show my device code</strong> on Synq.</p>
      <label htmlFor="device-invite-code">Guest’s device code</label>
      <input id="device-invite-code" value={code} onChange={event => setCode(event.target.value)}
        placeholder="ABCD-2345" maxLength={14} autoComplete="off" autoCapitalize="characters" spellCheck={false} required disabled={busy} />
      <button type="submit" className="button button-primary" disabled={busy}>{busy ? 'Sending…' : 'Send invitation'}</button>
      {status && <p role="status">{status}</p>}
      {error && <p className="notice" role="alert">{error}</p>}
    </form>
  )
}
