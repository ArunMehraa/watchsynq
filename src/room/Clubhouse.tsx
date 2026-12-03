import { useModalSurface } from './useModalSurface'
import { LoadingStatus } from '../LoadingView'
import { dismissDialogBackdrop } from './popupDismissal'
import { useEffect, useState, type FormEvent } from 'react'
import { ExternalLink, History, Link2, X } from 'lucide-react'
import { clubhouseSlug } from '../lib/roomAddress'
import { supabase, type WatchHistoryEntry, type WatchRoom } from '../lib/supabase'
import { readMedia, sourceLink, type MediaSource } from './mediaSource'

export function historyTitle(source: MediaSource) {
  if (source.kind === 'local') return source.name
  if ('url' in source) {
    const name = new URL(source.url).pathname.split('/').filter(Boolean).at(-1)
    try { return name ? decodeURIComponent(name).slice(0, 250) : 'Stream' } catch { return name ?? 'Stream' }
  }
  const provider = source.kind === 'youtube' ? 'YouTube' : source.kind === 'vimeo' ? 'Vimeo' : 'Twitch'
  return `${provider} · ${source.id}`
}

export function ClubhouseDialog({ room, host, close, assignSlug, revision }: {
  room: WatchRoom
  host: boolean
  close: () => void
  assignSlug: (slug: string) => void
  revision: number
}) {
  const dialog = useModalSurface()
  const [entries, setEntries] = useState<WatchHistoryEntry[]>([])
  const [slug, setSlug] = useState('')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [historyError, setHistoryError] = useState('')
  const [loading, setLoading] = useState(true)
  const [offset, setOffset] = useState(0)
  const [more, setMore] = useState(false)


  useEffect(() => {
    if (!supabase) return
    const controller = new AbortController()
    setHistoryError('')
    setLoading(true)
    void supabase.from('room_watch_history').select('*').eq('room_id', room.id)
      .order('started_at', { ascending: false }).order('id', { ascending: false })
      .range(offset, offset + 19).abortSignal(controller.signal).then(({ data, error }) => {
        if (controller.signal.aborted) return
        setLoading(false)
        if (error) {
          setHistoryError(error.code === '42P01' || error.code === 'PGRST205'
            ? 'Apply the clubhouse migration in Supabase to enable watch history.' : 'Could not load watch history.')
          return
        }
        setEntries(data)
        setMore(data.length === 20)
      })
    return () => controller.abort()
  }, [room.id, revision, offset])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!supabase || !host || room.slug || saving) return
    const handle = clubhouseSlug(slug)
    if (!handle) {
      setFormError('Use 3–48 characters with letters, numbers, and single hyphens.')
      return
    }
    setSaving(true)
    setFormError('')
    try {
      const { data, error } = await supabase.rpc('set_clubhouse_slug', { room: room.id, requested_slug: handle }).single()
      if (error?.code === '23505') {
        setFormError('That clubhouse address is taken.')
        return
      }
      if (error?.code === 'PGRST202') {
        setFormError('Apply the clubhouse migration in Supabase to set an address.')
        return
      }
      if (error || !data.slug) throw error
      assignSlug(data.slug)
    } catch {
      setFormError('Could not save the clubhouse address.')
    } finally {
      setSaving(false)
    }
  }

  return <dialog ref={dialog} className="invite-dialog clubhouse-dialog" aria-labelledby="clubhouse-title"
    onClick={dismissDialogBackdrop} onCancel={event => { event.preventDefault(); close() }}>
    <button className="icon-button dialog-close" onClick={close} aria-label="Close watch history"><X size={19} /></button>
    <span className="step-icon"><History size={20} /></span>
    <h2 id="clubhouse-title">Watch history</h2>
    <p>{room.name}{room.slug && <> · <code>/room/{room.slug}</code></>}</p>
    {host && !room.slug && <form className="clubhouse-form" onSubmit={save}>
      <label htmlFor="permanent-slug">Give this room a permanent address</label>
      <div className="social-input-row">
        <input id="permanent-slug" value={slug} onChange={event => setSlug(event.target.value)} maxLength={48}
          placeholder="the-boys" autoCapitalize="none" spellCheck={false} required />
        <button className="button button-primary" disabled={saving}><Link2 size={15} /> Set address</button>
      </div>
      {formError && <p className="notice" role="alert">{formError}</p>}
    </form>}
    {loading && <LoadingStatus>Loading watch history…</LoadingStatus>}
    {historyError && <p className="notice" role="alert">{historyError}</p>}
    {!loading && !historyError && !entries.length && <p>No playback recorded yet.</p>}
    {!historyError && <ol className="clubhouse-history">
      {entries.map(item => {
        const source = readMedia(item.media_source)
        if (!source) return null
        const date = new Date(item.started_at)
        const link = sourceLink(source)
        return <li key={item.id}><div>
          <strong>{item.title || historyTitle(source)}</strong>
          <time dateTime={item.started_at}>{date.toLocaleString()}</time>
        </div>
        {link && <a className="icon-button" href={link} target="_blank" rel="noreferrer" aria-label={`Open ${item.title || historyTitle(source)}`}><ExternalLink size={15} /></a>}</li>
      })}
    </ol>}
    {(offset > 0 || more) && <div className="tools-actions">
      <button className="button button-outline" disabled={!offset || loading} onClick={() => setOffset(value => value - 20)}>Newer</button>
      <button className="button button-outline" disabled={!more || loading} onClick={() => setOffset(value => value + 20)}>Older</button>
    </div>}
  </dialog>
}
