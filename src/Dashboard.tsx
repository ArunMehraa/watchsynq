import { ProgressiveImage } from './ProgressiveImage'
import { AnimatePresence } from 'framer-motion'
import { useModalSurface } from './room/useModalSurface'
import { LoadingStatus } from './LoadingView'
import { DesktopRooms } from './DesktopRooms'
import { dismissDialogBackdrop } from './room/popupDismissal'
import { useSurfacePresence } from './useSurfacePresence'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Play, ArrowRight, Copy, Hash, Link2, Plus, QrCode, RefreshCw, Search, Share2, X } from 'lucide-react'
import { clearRoomSession } from './room/clearRoomSession'
import { useRoomDirectoryChanges } from './room/useRoomDirectoryChanges'
import { DeviceInviteForm } from './room/DeviceInviteForm'
import { randomRoomCover, roomCover, RoomCoverPicker } from './room/RoomPicture'
import { readRoomDirectory, saveRoomDirectory, updateCachedRoom } from './lib/roomDirectoryCache'
import { clubhouseSlug } from './lib/roomAddress'
import { roomIdFromInput, supabase, watchRoomUrl, type Room } from './lib/supabase'

type DashboardProps = {
  openRoom: (id: string) => void
  userId: string
  incomingInvite: string | null
  showDeviceCode: () => void
  tvMode: boolean
}

export function InviteDialog({ room, close, host }: { room: Room; close: () => void; host: boolean }) {
  const dialog = useModalSurface()
  const linkInput = useRef<HTMLInputElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState('')
  const [addDevice, setAddDevice] = useState(false)
  const [qrImage, setQrImage] = useState('')
  const [qrError, setQrError] = useState(false)
  const link = watchRoomUrl(room.slug || room.id)
  const code = room.invite_code ? `#${room.invite_code.slice(0, 4)}-${room.invite_code.slice(4)}` : ''

  useEffect(() => {
    let cancelled = false
    void import('qrcode-generator').then(({ default: createQR }) => {
      if (cancelled) return
      const qr = createQR(0, 'M')
      qr.addData(link)
      qr.make()
      setQrImage(qr.createDataURL(4, 16))
    }).catch(() => { if (!cancelled) setQrError(true) })
    return () => { cancelled = true }
  }, [link])

  async function copy(kind: 'link' | 'code') {
    const isLink = kind === 'link'
    try {
      await navigator.clipboard.writeText(isLink ? link : code)
      setStatus(isLink ? 'Invite link copied.' : 'Room code copied.')
    } catch {
      const input = isLink ? linkInput.current : codeInput.current
      input?.focus()
      input?.select()
      setStatus('Use your device’s copy shortcut to copy the selection.')
    }
  }

  async function share() {
    try {
      await navigator.share({ title: `Join ${room.name} on Synq`, url: link, ...(code ? { text: `Room code ${code}` } : {}) })
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setStatus('Sharing is unavailable. Use Copy link instead.')
    }
  }

  return (
    <dialog ref={dialog} className="invite-dialog share-invite-dialog" aria-labelledby="invite-title" onClick={dismissDialogBackdrop} onCancel={event => { event.preventDefault(); close() }}>
      <button className="icon-button dialog-close" onClick={close} aria-label="Close invite"><X size={19} /></button>
      <span className="step-icon"><Link2 size={20} /></span>
      <h2 id="invite-title">Invite to {room.name}</h2>
      {host && <div className="device-join-actions" role="group" aria-label="Invite method">
        <button type="button" className="button button-outline" aria-pressed={!addDevice} onClick={() => setAddDevice(false)}>Share link or code</button>
        <button type="button" className="button button-outline" aria-pressed={addDevice} onClick={() => setAddDevice(true)}>Add via device code</button>
      </div>}
      {addDevice ? <DeviceInviteForm roomId={room.id} /> : <>
        <p>Guests using a room link or code sign in with Google and wait for host approval.</p>
        <div className="invite-methods">
          <div className="invite-copy-options">
            <label htmlFor="invite-link">Invite link</label>
            <input ref={linkInput} id="invite-link" readOnly value={link} onFocus={event => event.currentTarget.select()} />
            {code && <>
              <label htmlFor="invite-code">Room code</label>
              <div className="invite-field">
                <input ref={codeInput} id="invite-code" className="invite-code" readOnly value={code} onFocus={event => event.currentTarget.select()} />
                <button type="button" className="icon-button" onClick={() => void copy('code')} title="Copy code" aria-label="Copy code"><Copy size={16} /></button>
              </div>
              <p>On another device, open Synq and enter this code under <strong>Join a room</strong>.</p>
            </>}
          </div>
          <figure className="invite-qr">
            <div>{qrImage ? <ProgressiveImage src={qrImage} alt="QR code for this room invite" /> : <QrCode size={32} aria-hidden="true" />}</div>
            <figcaption>{qrError ? 'QR code unavailable' : 'Scan with your phone'}</figcaption>
          </figure>
        </div>
        <div className="invite-share-actions">
          <button type="button" className="button button-primary" onClick={() => void copy('link')}><Copy size={16} /> Copy link</button>
          {typeof navigator.share === 'function' && <button type="button" className="button button-outline" onClick={() => void share()}><Share2 size={16} /> Share invite</button>}
        </div>
        <p className="copy-status" role="status">{status}</p>
      </>}
    </dialog>
  )
}

export function Dashboard({ userId, incomingInvite, openRoom, showDeviceCode, tvMode }: DashboardProps) {
  const [initialDirectory] = useState(() => readRoomDirectory(userId))
  const [rooms, setRooms] = useState<Room[]>(initialDirectory?.rooms ?? [])
  const [resolved, setResolved] = useState(Boolean(initialDirectory?.rooms.length))
  const [roomName, setRoomName] = useState('')
  const [slug, setSlug] = useState('')
  const [picture, setPicture] = useState<string>()
  const [joinInput, setJoinInput] = useState(incomingInvite ?? '')
  const [loading, setLoading] = useState(true)
  const [refresh, setRefresh] = useState(0)
  const [listError, setListError] = useState('')
  const [createError, setCreateError] = useState('')
  const [joinError, setJoinError] = useState('')
  const [pending, setPending] = useState<'create' | null>(null)
  const [selectedRoom, setSelectedRoom] = useState<Room | null>(null)
  const [roomQuery, setRoomQuery] = useState('')
  const query = roomQuery.trim().toLocaleLowerCase()
  const visibleRooms = rooms.filter(room => room.name.toLocaleLowerCase().includes(query))
  const [spotlightId, setSpotlightId] = useState<string | null>(null)
  const featuredRoom = visibleRooms.find(room => room.id === spotlightId) ?? visibleRooms[0]
  const [setup, setSetup] = useState<'create' | 'join' | null>(() => {
    if (incomingInvite) return 'join'
    const intent = new URLSearchParams(window.location.search).get('setup')
    return intent === 'create' || intent === 'join' ? intent : null
  })
  useEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('setup')) return
    url.searchParams.delete('setup')
    window.history.replaceState(window.history.state, '', url)
  }, [])
  const setupDialog = useRef<HTMLDialogElement>(null)
  const shownSetup = useSurfacePresence(setup, setupDialog)
  const creationAttempt = useRef<{ name: string; slug: string | null; key: string; defaultCover: string } | null>(null)
  const roomNameInput = useRef<HTMLInputElement>(null)
  const joinAddressInput = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    const dialog = setupDialog.current
    if (!dialog || !setup) return
    dialog.showModal()
    const input = setup === 'create' ? roomNameInput.current : joinAddressInput.current
    if (!tvMode) input?.focus()
    return () => dialog.close()
  }, [setup, tvMode])

  const directoryVersion = useRef(0)
  function refreshDirectory() {
    directoryVersion.current++
    setRefresh(value => value + 1)
  }

  const subscribed = useRef(false)
  useRoomDirectoryChanges(userId, roomId => {
    clearRoomSession(userId, roomId)
    setRooms(current => current.filter(room => room.id !== roomId))
    setSelectedRoom(current => current?.id === roomId ? null : current)
    refreshDirectory()
  }, () => {
    if (subscribed.current) refreshDirectory()
    subscribed.current = true
  })

  useEffect(() => {
    const client = supabase
    if (!client) return
    const controller = new AbortController()
    const version = directoryVersion.current
    setLoading(true)
    setListError('')
    let disposed = false
    let timedOut = false
    const timeout = window.setTimeout(() => {
      timedOut = true
      controller.abort()
    }, 15_000)

    void (async () => {
      try {
        // Optional room fields depend on the database migration level.
        const { data, error } = await client.from('rooms')
          .select('*')
          .order('created_at', { ascending: false }).abortSignal(controller.signal)
        if (error) throw error
        if (!controller.signal.aborted && directoryVersion.current === version) {
          const directory = data.map(({ id, host_id, name, created_at, slug, invite_code, picture }) =>
            ({ id, host_id, name, created_at, slug, invite_code, picture }))
          saveRoomDirectory(userId, directory)
          setRooms(directory)
          setResolved(true)
        }
      } catch (cause) {
        if (!disposed && directoryVersion.current === version) {
          const detail = cause && typeof cause === 'object' && 'message' in cause && typeof cause.message === 'string' ? cause.message : ''
          setListError(timedOut ? 'The room request timed out.' : detail || 'Could not load your rooms.')
        }
      } finally {
        window.clearTimeout(timeout)
        if (!disposed && directoryVersion.current === version) setLoading(false)
      }
    })()

    return () => {
      disposed = true
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [refresh, userId])

  async function createRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!supabase || pending) return
    const name = roomName.trim()
    if (!name) {
      setCreateError('Enter a room name.')
      return
    }
    const handle = clubhouseSlug(slug)
    if (slug.trim() && !handle) {
      setCreateError('Use 3–48 characters with letters, numbers, and single hyphens.')
      return
    }
    setCreateError('')
    setPending('create')
    try {
      if (creationAttempt.current?.name !== name || creationAttempt.current.slug !== handle) {
        creationAttempt.current = { name, slug: handle, key: crypto.randomUUID(), defaultCover: randomRoomCover() }
      }
      const args = { room_name: name, request_id: creationAttempt.current.key }
      const { data, error } = await supabase.rpc('create_room_with_picture', {
        ...args, new_picture: picture ?? creationAttempt.current.defaultCover, requested_slug: handle,
      }).single()
      if (error?.code === 'PGRST202') {
        setCreateError('Apply the room picture creation migration in Supabase to create a room with a picture.')
        return
      }
      if (error?.code === '23505' && handle) {
        setCreateError('That clubhouse address is taken. Choose another.')
        return
      }
      if (error) throw error
      creationAttempt.current = null
      setPicture(undefined)
      updateCachedRoom(userId, data)
      openRoom(data.slug || data.id)
    } catch {
      setCreateError('Could not create your room. Please try again.')
    } finally {
      setPending(null)
    }
  }

  function joinRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const id = roomIdFromInput(joinInput)
    if (!id) {
      setJoinError('Enter a Synq invite link, room code, clubhouse name, or room ID.')
      return
    }
    setJoinError('')
    openRoom(id)
  }

  const entryActions = (
    <div className="lobby-entry-actions">
      {tvMode && <button className="button button-outline" type="button" data-tv-primary={!featuredRoom || undefined}
        aria-haspopup="dialog" onClick={showDeviceCode}><Hash size={16} /> Show my device code</button>}
      <button className="button button-outline" type="button" aria-haspopup="dialog" onClick={() => setSetup('join')}>
        <Link2 size={16} /> Join a room
      </button>
      <button className="button button-primary" type="button" aria-haspopup="dialog" onClick={() => setSetup('create')}>
        <Plus size={16} /> Create a room
      </button>
    </div>
  )

  return (
    <main className={!tvMode ? 'after-hours-rooms' : 'frame dashboard'}>
      {!tvMode ? <DesktopRooms rooms={rooms} userId={userId} selectedId={spotlightId} select={setSpotlightId}
        openRoom={openRoom} invite={setSelectedRoom} create={() => setSetup('create')} join={() => setSetup('join')}
        refresh={() => { setLoading(true); refreshDirectory() }} loading={loading} resolved={resolved} error={listError}
        onPicture={(room, next) => {
          const updated = { ...room, picture: next }
          updateCachedRoom(userId, updated)
          setRooms(current => current.map(item => item.id === room.id ? updated : item))
        }} /> : <>
      <section className="lobby-feature" aria-labelledby="lobby-title">
        <div className="booth-copy">
          <h1 className="studio-kicker" id="lobby-title"><span aria-hidden="true" />Watch lobby</h1>
          {featuredRoom ? <>
            <h2 key={featuredRoom.id}>{featuredRoom.name}</h2>
            <p className="booth-address">{featuredRoom.host_id === userId ? 'Hosted by you' : 'Member room'}
              {featuredRoom.slug && <span>/room/{featuredRoom.slug}</span>}
            </p>
            <div className="booth-actions">
              <a className="button button-primary booth-open" data-tv-primary href={watchRoomUrl(featuredRoom.slug || featuredRoom.id)}
                onClick={event => {
                  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
                  event.preventDefault()
                  openRoom(featuredRoom.slug || featuredRoom.id)
                }}><Play size={15} fill="currentColor" /> Open room</a>
              <button type="button" className="button button-outline booth-invite" onClick={() => setSelectedRoom(featuredRoom)}><Link2 size={16} /> Invite</button>
            </div>
          </> : <h2>{loading && !resolved ? 'Opening the lobby…' : query ? 'Find a room.' : <>Movie night<br /><em>starts here.</em></>}</h2>}
          {!featuredRoom && entryActions}
        </div>
        <div className="lobby-cover">
          <ProgressiveImage loading="eager" fetchPriority="high" key={featuredRoom?.picture || 'studio'} src={featuredRoom ? roomCover(featuredRoom.picture) : '/cinema/screening-seats.webp'}
            alt={featuredRoom ? `Cover for ${featuredRoom.name}` : 'Two velvet cinema seats in the studio'} />
        </div>
      </section>
      <section className="booth-directory" aria-labelledby="room-directory-title">
        <header className="library-heading">
          <h2 id="room-directory-title">Your rooms</h2>
          {featuredRoom && entryActions}
        </header>
        <div className="library-tools">
          <span>{rooms.length} {rooms.length === 1 ? 'room' : 'rooms'}</span>
          {(rooms.length > 3 || roomQuery) && <label className="booth-search"><Search size={14} />
            <input type="search" aria-label="Find a room by name" placeholder="Find a room" value={roomQuery} onChange={event => setRoomQuery(event.target.value)} />
          </label>}
          <button className="icon-button" type="button" disabled={loading} onClick={() => { setLoading(true); refreshDirectory() }} aria-label="Refresh rooms"><RefreshCw size={15} /></button>
        </div>
        {loading && !resolved && <LoadingStatus>Loading rooms…</LoadingStatus>}
        {listError && <p role="alert">{listError} <button className="booth-text-action" onClick={() => { setLoading(true); refreshDirectory() }}>Retry</button></p>}
        {!loading && !listError && !rooms.length && <p>Create a room or join a friend with an invite.</p>}
        {rooms.length > 0 && !visibleRooms.length && <p>No matching rooms. <button className="booth-text-action" onClick={() => setRoomQuery('')}>Clear search</button></p>}
        <ul className="room-library">{visibleRooms.map(room => <li key={room.id} data-selected={room.id === featuredRoom?.id || undefined}>
          <button type="button" aria-pressed={room.id === featuredRoom?.id} onClick={() => setSpotlightId(room.id)}>
            <ProgressiveImage sizes="200px" src={roomCover(room.picture)} alt="" loading="lazy" />
            <span className="library-room-copy"><strong>{room.name}</strong><small>{room.host_id === userId ? 'Hosted by you' : 'Member room'}</small></span>
          </button>
          <a title={`Open ${room.name}`} href={watchRoomUrl(room.slug || room.id)} aria-label={`Open ${room.name}`} onClick={event => {
            if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
            event.preventDefault()
            openRoom(room.slug || room.id)
          }}><ArrowRight size={17} /></a>
        </li>)}</ul>
      </section>
      </>}
      {shownSetup && <dialog className="invite-dialog lobby-setup" ref={setupDialog}
          inert={!setup} aria-labelledby={shownSetup === 'create' ? 'create-room-title' : 'join-room-title'}
          onClick={dismissDialogBackdrop} onCancel={event => { event.preventDefault(); if (!pending) setSetup(null) }}>
          <button className="icon-button dialog-close" disabled={!!pending} aria-label="Close room setup" type="button" onClick={() => setSetup(null)}><X size={18} /></button>
          {shownSetup === 'create' ?
          <form id="create-room-form" className="room-form" aria-labelledby="create-room-title" onSubmit={createRoom}>
            <div className="room-form-heading"><span className="step-icon"><Plus size={21} aria-hidden="true" /></span><h2 id="create-room-title">Create a room</h2></div>
            <div className="create-room-fields">
              <div className="room-field">
                <label htmlFor="room-name">Room name</label>
                <input id="room-name" ref={roomNameInput} value={roomName} onChange={event => setRoomName(event.target.value)}
                  placeholder="Friday Night Screening" maxLength={64} required disabled={pending === 'create'} />
              </div>
              <div className="room-field">
                <label htmlFor="clubhouse-slug">Permanent room address <span className="optional-field">(optional)</span></label>
                <input id="clubhouse-slug" value={slug} onChange={event => setSlug(event.target.value)}
                  placeholder="the-boys" maxLength={48} spellCheck={false} autoCapitalize="none" disabled={pending === 'create'} />
              </div>
            </div>
            <RoomCoverPicker value={picture} change={setPicture} disabled={Boolean(pending)} />
            <div className="room-form-submit">
              {createError && <p className="notice" role="alert">{createError}</p>}
              <button className="button button-primary" disabled={Boolean(pending)} type="submit">
                {pending === 'create' ? 'Creating…' : 'Create room'} <ArrowRight size={17} aria-hidden="true" />
              </button>
            </div>
          </form> :
          <form id="join-room-form" className="room-form" aria-labelledby="join-room-title" onSubmit={joinRoom}>
            <div className="room-form-heading"><span className="step-icon"><Link2 size={20} aria-hidden="true" /></span><h2 id="join-room-title">Join a room</h2></div>
            <div className="room-field">
              <label htmlFor="join-id">{incomingInvite ? 'Room address from your invite' : 'Invite link, room code, or clubhouse name'}</label>
              <input id="join-id" ref={joinAddressInput} value={joinInput} onChange={event => setJoinInput(event.target.value)}
                spellCheck={false} placeholder="e.g. #ABCD-1234" required />
            </div>
            <div className="room-form-option">
              <span className="room-option-icon" aria-hidden="true"><Hash size={19} /></span>
              <div className="room-option-copy">
                <strong>Device code</strong>
                <p>Give your code to the host so they can invite you.</p>
              </div>
              <button type="button" className="button button-outline" aria-haspopup="dialog" onClick={showDeviceCode}>Show my device code</button>
            </div>
            <div className="room-form-submit">
              {joinError && <p className="notice" role="alert">{joinError}</p>}
              <button className="button button-outline room-join-submit" disabled={Boolean(pending)} type="submit">
                Request access <ArrowRight size={17} aria-hidden="true" />
              </button>
            </div>
          </form>}
        </dialog>}
      <AnimatePresence>{selectedRoom && <InviteDialog key={selectedRoom.id} room={selectedRoom} host={selectedRoom.host_id === userId} close={() => setSelectedRoom(null)} />}</AnimatePresence>
    </main>
  )
}
