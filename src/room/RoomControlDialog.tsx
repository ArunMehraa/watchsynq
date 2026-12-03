import { useModalSurface } from './useModalSurface'
import { dismissDialogBackdrop } from './popupDismissal'
import { useEffect, useId, useState } from 'react'
import { X } from 'lucide-react'
import { supabase, type RoomControls } from '../lib/supabase'

type Props = {
  roomId: string
  ownerId: string
  controls: RoomControls | null
  refresh: () => void
  onMemberRemoved: (member: string) => void
  close: () => void
}

export function RoomControlDialog({ roomId, ownerId, controls, refresh, onMemberRemoved, close }: Props) {
  const heading = useId()
  const dialog = useModalSurface()
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [removing, setRemoving] = useState<string | null>(null)

  useEffect(() => { refresh() }, [refresh])

  async function changeAccess(member: string, allowed: boolean) {
    if (!supabase || pending) return
    setPending(member)
    setError('')
    try {
      const { error } = await supabase.rpc('set_room_control_access', { room: roomId, member, allowed })
      if (error) throw error
      refresh()
    } catch {
      setError('Could not update playback access. Try again.')
    } finally {
      setPending(null)
    }
  }

  async function removeMember(member: string) {
    if (!supabase || pending) return
    setPending(member)
    setError('')
    try {
      const { data, error } = await supabase.rpc('remove_room_member', { room: roomId, member })
      if (error) throw error
      if (data) onMemberRemoved(member)
      setRemoving(null)
      refresh()
    } catch {
      setError('Could not remove this member. Try again.')
    } finally {
      setPending(null)
    }
  }

  return <dialog className="invite-dialog" ref={dialog} aria-labelledby={heading}
    onClick={dismissDialogBackdrop} onCancel={event => { event.preventDefault(); close() }}>
    <button type="button" className="icon-button dialog-close" onClick={close} aria-label="Close room control"><X size={19} /></button>
    <h2 id={heading}>Room control</h2>
    <p>Grant members access to playback and queue controls. You keep control, and multiple members can have access at once.</p>
    {!controls && <p role="status">Room control data is unavailable. Check that the room-control migration is applied.</p>}
    {controls?.members.length === 0 && <p>Invite someone to the room to grant access.</p>}
    {controls && controls.members.length > 0 && <ul className="control-member-list">
      {controls.members.map(member => <li key={member.id}>
        <div><strong>{member.name}</strong>{controls.controller_id === member.id && member.id !== ownerId && <p>Controlling playback</p>}</div>
        <div className="control-member-actions">
          {removing === member.id ? <>
            <button type="button" className="button button-outline" disabled={Boolean(pending)}
              onClick={() => setRemoving(null)}>Cancel</button>
            <button type="button" className="button button-primary" disabled={Boolean(pending)}
              onClick={() => void removeMember(member.id)}>
              {pending === member.id ? 'Removing…' : 'Confirm removal'}
            </button>
          </> : <>
            <button type="button" className="button button-outline" disabled={Boolean(pending)}
              aria-label={`${member.can_control ? 'Revoke access from' : 'Grant access to'} ${member.name}`}
              onClick={() => void changeAccess(member.id, !member.can_control)}>
              {pending === member.id ? 'Saving…' : member.can_control ? 'Revoke access' : 'Grant access'}
            </button>
            <button type="button" className="button button-outline" disabled={Boolean(pending)}
              aria-label={`Remove ${member.name} from the room`} onClick={() => setRemoving(member.id)}>Remove</button>
          </>}
        </div>
      </li>)}
    </ul>}
    {error && <p role="alert" className="notice">{error}</p>}
  </dialog>
}
