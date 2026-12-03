import { ProgressiveImage } from './ProgressiveImage'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Settings, X } from 'lucide-react'
import { useSurfacePresence } from './useSurfacePresence'
import { createPortal } from 'react-dom'
import { roomIdFromInput, supabase, watchRoomUrl, type Room } from './lib/supabase'
import { dismissDialogBackdrop } from './room/popupDismissal'
import { roomCover, RoomCoverPicker } from './room/RoomPicture'
import { saveTvMode } from './lib/tvRemote'
import './desktop-rooms.css'

type Props = {
  rooms: Room[]; userId: string; selectedId: string | null
  select: (id: string) => void; openRoom: (id: string) => void; invite: (room: Room) => void
  create: () => void; join: () => void; refresh: () => void; loading: boolean; resolved: boolean; error: string
  onPicture: (room: Room, picture: string | null) => void
}
const art = '/transform/rooms-stage-master.png'

const moods: Record<string, [string, string]> = {
  music: ['Listening together', art], video: ['Watching', '/transform/watch-master.png'],
  movie: ['Watching', '/transform/watch-master.png'], 'watch-party': ['Watch party', '/transform/watch-master.png'],
  screen: ['Share screen', '/cinema/screen-share.webp'], exhibition: ['Gallery', '/cinema/gallery-table.webp'],
  karaoke: ['Karaoke', '/cinema/karaoke-mic.webp'],
}
type Summary = { mode: string; present: number; delegated: boolean; avatars: string[] }

export function DesktopRooms({ rooms, userId, selectedId, select, openRoom, invite, create, join, refresh, loading, resolved, error, onPicture }: Props) {
  const room = rooms.find(r => r.id === selectedId) ?? rooms[0]
  const waiting = !resolved && !room
  const membership = rooms.map(item => item.id).join(',')
  const [summaries, setSummaries] = useState<Record<string, Summary>>({})
  useEffect(() => {
    const client = supabase
    if (!client || !membership) return
    const controller = new AbortController()
    let fetching = false
    async function update() {
      if (!client || fetching || document.hidden || !navigator.onLine) return
      fetching = true
      try {
        const { data, error } = await client.rpc('desktop_room_summaries').abortSignal(AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]))
        if (!controller.signal.aborted && data) setSummaries(Object.fromEntries(data.map(s => [s.room_id, s])))
        if (error?.code === 'PGRST202') clearInterval(timer)
      } finally { fetching = false }
    }
    const timer = window.setInterval(update, 15000)
    void update()
    document.addEventListener('visibilitychange', update)
    window.addEventListener('online', update)
    return () => { controller.abort(); clearInterval(timer); window.removeEventListener('online', update); document.removeEventListener('visibilitychange', update) }
  }, [membership, userId])
  const scene = (r: Room) => roomCover(r.picture)
  const summary = room && summaries[room.id]
  const featuredArt = room ? scene(room) : art
  const [header, setHeader] = useState<Element | null>(null)
  const [panel, setPanel] = useState<'switch' | 'settings' | null>(null)
  const [query, setQuery] = useState('')
  const [code, setCode] = useState('')
  const [copiedRoom, setCopiedRoom] = useState<string>()
  useEffect(() => {
    if (!copiedRoom) return
    const timer = window.setTimeout(() => setCopiedRoom(undefined), 2200)
    return () => window.clearTimeout(timer)
  }, [copiedRoom])
  async function shareInvite(selected: Room) {
    if (!matchMedia('(max-width: 980px)').matches) { invite(selected); return }
    try {
      await navigator.clipboard.writeText(watchRoomUrl(selected.slug || selected.id))
      setCopiedRoom(selected.id)
    } catch { invite(selected) }
  }
  const [working, setWorking] = useState(false)
  const [pictureError, setPictureError] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const shownPanel = useSurfacePresence(panel, dialog)
  const strip = useRef<HTMLDivElement>(null)
  const [filter, setFilter] = useState<'All' | 'Live' | 'Hosted'>('All')
  const matches = rooms.filter(r => rooms.length < 7 || filter === 'All' || (filter === 'Live' ? summaries[r.id]?.present : r.host_id === userId)).filter(r => r.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  useLayoutEffect(() => { setHeader(document.querySelector('.site-header .header-inner')) }, [])
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !document.querySelector('dialog[open]')) {
        e.preventDefault(); setQuery(''); setFilter('All'); setPanel('switch')
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  useLayoutEffect(() => {
    const el = dialog.current
    if (el && panel) {
      el.showModal()
      if (panel === 'switch') el.querySelector<HTMLInputElement>('input[type=search]')?.focus()
      return () => el.close()
    }
  }, [panel])
  useEffect(() => {
    strip.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [selectedId])
  async function changePicture(next: string) {
    if (!room || room.host_id !== userId || !supabase || working) return
    setWorking(true); setPictureError('')
    try {
      const result = await supabase.rpc('set_room_picture', { room: room.id, new_picture: next })
      if (result.error) throw result.error
      onPicture(room, next)
    } catch { setPictureError('Could not update the room picture. Please try again.') }
    finally { setWorking(false) }
  }
  const swipeStart = useRef<{ x: number; y: number } | null>(null)
  function swipeRoom(x: number, y: number) {
    const start = swipeStart.current
    swipeStart.current = null
    if (!start || !room || Math.abs(x - start.x) < 48 || Math.abs(y - start.y) > Math.abs(x - start.x) / 2) return
    const next = rooms[rooms.indexOf(room) + (x < start.x ? 1 : -1)]
    if (next) select(next.id)
  }
  const host = room?.host_id === userId
  const role = (r: Room) => r.host_id === userId ? 'Hosted by you' : 'Member room'
  return <>
    {header && createPortal(<>
      <nav className="ah-nav" aria-label="Room navigation"><a href="/" aria-current="page">Rooms</a>
        <button onClick={() => { saveTvMode(true); window.location.reload() }}>TV Mode</button></nav>
      <div className="ah-tools"><button className="ah-phone ah-join" onClick={join}>Join code</button><form onSubmit={e => { e.preventDefault(); const id = roomIdFromInput(code); if (id) openRoom(id) }}>
        <input aria-label="Join with room code or invite link" placeholder="Join with code…" value={code} onChange={e => { setCode(e.target.value); e.target.setCustomValidity('') }}
          onInvalid={e => e.currentTarget.setCustomValidity('Enter a room code or invite link.')} required
          onKeyDown={e => { if (e.key === 'Enter' && !roomIdFromInput(code)) { e.currentTarget.setCustomValidity('Enter a valid room code or invite link.'); e.currentTarget.reportValidity() } }} /></form>
        <button className="ah-pill" onClick={create}>+ Create<span className="ah-wide"> room</span></button></div>
    </>, header)}
    <section className="ah-stage" aria-label={waiting ? "Rooms" : undefined} aria-labelledby={waiting ? undefined : "ah-title"} data-waiting={waiting || undefined} data-empty={resolved && !room || undefined}
      onTouchStart={event => {
        const point = event.touches[0]
        swipeStart.current = point && event.touches.length === 1 && matchMedia('(max-width: 980px)').matches ? { x: point.clientX, y: point.clientY } : null
      }}
      onTouchCancel={() => { swipeStart.current = null }}
      onTouchEnd={event => { const point = event.changedTouches[0]; if (point) swipeRoom(point.clientX, point.clientY) }}>
      <ProgressiveImage className="ah-image" src={featuredArt} data-ambient={featuredArt === art || undefined}
        alt="" sizes="100vw" loading="eager" fetchPriority="high" />
      <div className="ah-preparing" data-visible={waiting || undefined} aria-hidden={!waiting} inert={!waiting}>
        {error && waiting ? <div role="alert">{error} <button onClick={refresh}>Retry</button></div> :
          <span role="status"><i aria-hidden="true" />Preparing your rooms…</span>}
      </div>
      {!waiting && <div className="ah-copy">
        <p className="ah-label" data-live={Boolean(summary?.present)}>{summary ? [summary.present ? 'Live now' : 'Quiet', moods[summary.mode]?.[0], summary.present ? summary.present + ' in room' : 'Reusable room'].filter(Boolean).join(' · ') : room ? 'Private room' : 'Private rooms for friends & family'}</p>
        <h1 id="ah-title">{room?.name ?? (<><span className="ah-wide">Your first room.</span><span className="ah-phone">Your private lounge awaits.</span></>)}</h1>
        <p className="ah-detail">{room ? [role(room), summary?.delegated && 'Delegated control', room.slug && '/room/' + room.slug].filter(Boolean).join(' · ') : <><span className="ah-wide">Watch films, listen to music, sing karaoke, and share photos together.</span><span className="ah-phone">Create a room for friends and family or join with an invite code.</span></>}{summary?.avatars.map((avatar,i) => <ProgressiveImage key={i} alt="" src={avatar} referrerPolicy="no-referrer" />)}</p>
        <div className="ah-actions">{room ? <>
          <a className="ah-pill" href={watchRoomUrl(room.slug || room.id)} onClick={e => { if (!(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey)) { e.preventDefault(); openRoom(room.slug || room.id) } }}>Open room →</a>
          <button aria-live="polite" onClick={() => void shareInvite(room)}>{copiedRoom === room.id ? 'Copied ✓' : 'Invite link'}</button>
          {host && <button className="ah-link" aria-label="Room settings" onClick={() => { setPictureError(''); setPanel('settings') }}><Settings className="ah-phone" size={19}/><span className="ah-wide">Room settings</span></button>}
        </> : <><button className="ah-pill" onClick={create}>+ Create room</button><button onClick={join}>Join with code</button></>}</div>
      </div>}
    </section>
    <div className="ah-strip" aria-label="Your rooms" aria-busy={loading} ref={strip} data-count={Math.min(rooms.length, 7)}>
      {rooms.map((r,i) => <button key={r.id} className="ah-bay" aria-pressed={r.id === room?.id} onClick={() => select(r.id)}>
        <ProgressiveImage alt="" sizes="180px" src={scene(r)} decoding="async" loading={i < 3 ? 'eager' : 'lazy'} style={{objectPosition: (i % 2 ? '85%' : '20%') + ' center'}} />
        <span>{String(i+1).padStart(2,'0')} /</span><strong>{r.name}</strong><small>{moods[summaries[r.id]?.mode ?? '']?.[0] || role(r)}{summaries[r.id]?.delegated && ' · Delegated'}{summaries[r.id]?.present ? ' · ' + summaries[r.id]!.present + ' here' : r.slug && ' · Reusable link'}</small>
      </button>)}
      {resolved && rooms.length < 5 && <button className={rooms.length >= 3 ? "ah-add ah-phone" : "ah-add"} data-empty={!rooms.length || undefined} onClick={create}>{rooms.length ? '+ Create another room' : '+ Create your first room'}</button>}
    </div>
    <footer className="ah-footer"><span>Encrypted rooms</span>
      <button className="ah-phone" onClick={() => { saveTvMode(true); window.location.reload() }}>TV Mode</button><div hidden={waiting}>{error && <span role="alert">{error} </span>}<button disabled={loading} onClick={refresh}>{loading ? 'Refreshing…' : error ? 'Retry' : 'Refresh'}</button>
      <button onClick={() => { setQuery(''); setFilter('All'); setPanel('switch') }}><span className="ah-wide">Cmd+K Quick switch</span><span className="ah-phone">Find room</span></button></div></footer>
    {shownPanel && <dialog inert={!panel} className="invite-dialog ah-dialog" ref={dialog} aria-label={shownPanel === 'switch' ? 'Quick switch' : 'Room settings'}
      onClick={dismissDialogBackdrop} onCancel={e => { e.preventDefault(); if (!working) setPanel(null) }}>
      <button className="dialog-close" aria-label="Close" disabled={working} onClick={() => setPanel(null)}><X size={18} aria-hidden="true"/></button>
      {shownPanel === 'switch' ? <><h2>Quick switch</h2><input autoFocus type="search" aria-label="Find a room" placeholder="Find a room…" value={query} onChange={e => setQuery(e.target.value)} />
        {rooms.length >= 7 && <div className="ah-filters">{(['All','Live','Hosted'] as const).map(f => <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}>{f}</button>)}</div>}
        {matches.map(r => <button className="ah-result" key={r.id} onClick={() => { select(r.id); setPanel(null) }}>{r.name}</button>)}
        {!matches.length && <p>No matching rooms.</p>}<button className="ah-result" onClick={() => { setPanel(null); join() }}>Join with a link or device code →</button>
      </> : room && host && <><h2>Room settings</h2><p>{room.name}</p>
        <RoomCoverPicker value={room.picture} disabled={working} change={changePicture} />
        {pictureError && <p role="alert">{pictureError}</p>}</>}
    </dialog>}
  </>
}
