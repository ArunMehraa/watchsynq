import { useSurfacePresence } from '../useSurfacePresence'
import { LoadingStatus } from '../LoadingView'
import { dismissDialogBackdrop } from './popupDismissal'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Inbox, X } from 'lucide-react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase, type JoinRequest } from '../lib/supabase'

const requestKey = (request: JoinRequest) => `${request.room_id}:${request.requester_id}`

export function JoinRequests({ roomId }: { roomId: string }) {
  const [requests, setRequests] = useState<JoinRequest[]>([])
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const present = useSurfacePresence(open ? true : null, dialog)
  const [loaded, setLoaded] = useState(false)
  const previous = useRef<Set<string> | null>(null)
  const read = useRef(0)

  const reload = useCallback(async () => {
    if (!supabase) return
    const version = ++read.current
    try {
      const { data, error } = await supabase.rpc('read_room_join_requests', { room: roomId })
      if (version !== read.current) return
      if (error) throw error
      const arrived = data.find(item => previous.current && !previous.current.has(requestKey(item)))
      if (arrived) setNotice(`${arrived.requester_name} requested to join ${arrived.room_name}.`)
      previous.current = new Set(data.map(requestKey))
      setLoaded(true)
      setRequests(data)
      setError('')
    } catch {
      if (version === read.current) setError('Could not load join requests. Check your connection and the room admission migration.')
    }
  }, [roomId])

  useEffect(() => {
    const client = supabase
    if (!client) return
    let active = true
    let channel: RealtimeChannel | undefined
    const refresh = () => { if (!document.hidden) void reload() }
    void reload()
    void client.realtime.setAuth().then(() => {
      if (!active) return
      channel = client.channel(`synq:room-requests:${roomId}`, { config: { private: true } })
        .on('broadcast', { event: 'join-requests' }, () => { if (active) void reload() })
        .subscribe(status => { if (active && status === 'SUBSCRIBED') void reload() })
    }).catch(() => undefined)
    const timer = window.setInterval(refresh, 25000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      active = false
      read.current += 1
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      if (channel) void client.removeChannel(channel)
    }
  }, [roomId, reload])

  useEffect(() => {
    if (!open) return
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [open])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 7000)
    return () => window.clearTimeout(timer)
  }, [notice])

  function review() {
    setNotice('')
    setOpen(true)
    void reload()
  }

  async function decide(request: JoinRequest, admit: boolean) {
    if (!supabase || busy) return
    const key = requestKey(request)
    setBusy(key)
    setError('')
    try {
      const { error } = await supabase.rpc('decide_room_join_request', {
        room: request.room_id, requester: request.requester_id, admit,
      })
      if (error) throw error
      setRequests(current => current.filter(item => requestKey(item) !== key))
      await reload()
    } catch {
      setError('Could not save your decision. Try again.')
    } finally {
      setBusy('')
    }
  }

  return <div className="room-admission">
    <button type="button" className="button button-outline admission-button" data-pending={requests.length > 0}
      onClick={review} title={`${requests.length} pending join requests`} aria-label={`Join requests, ${requests.length} pending`}>
      <Inbox size={17} aria-hidden="true" />
      {requests.length > 0 && <span className="admission-count" aria-hidden="true">{requests.length > 99 ? '99+' : requests.length}</span>}
    </button>
    {notice && <div className="admission-notice" role="status">
      <span>{notice}</span><button className="button button-primary" type="button" onClick={review}>Review</button>
      <button className="icon-button" type="button" onClick={() => setNotice('')} aria-label="Dismiss notification"><X size={15} /></button>
    </div>}
    {present && <dialog inert={!open} ref={dialog} className="invite-dialog admission-dialog" aria-labelledby="join-requests-title"
      onClick={dismissDialogBackdrop} onCancel={event => { event.preventDefault(); setOpen(false) }}>
      <button className="icon-button dialog-close" type="button" onClick={() => setOpen(false)} aria-label="Close join requests"><X size={19} /></button>
      <h2 id="join-requests-title">Join requests</h2>
      {requests.length > 0 && <p>{requests.length} pending</p>}
      {!loaded && !error && <LoadingStatus>Checking join requests…</LoadingStatus>}
      {loaded && requests.length === 0 && !error && <p>No pending requests for this room.</p>}
      {error && <p className="notice" role="alert">{error} <button type="button" onClick={() => void reload()}>Retry</button></p>}
      {requests.length > 0 && <ul className="admission-list">
        {requests.map(request => <li key={requestKey(request)}>
          <strong>{request.requester_name}</strong>
          <div className="admission-actions">
            <button className="button button-outline" type="button" disabled={Boolean(busy)}
              aria-label={`Deny ${request.requester_name}`} onClick={() => void decide(request, false)}>Deny</button>
            <button className="button button-primary" type="button" disabled={Boolean(busy)}
              aria-label={`Admit ${request.requester_name}`} onClick={() => void decide(request, true)}><Check size={15} /> Admit</button>
          </div>
        </li>)}
      </ul>}
    </dialog>}
  </div>
}
