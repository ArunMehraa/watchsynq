import type { Track } from '../types'
import type { HubRecent, HubSaved } from './hub/types'
import { supabase } from '../../lib/supabase'

export type MusicLibrary = 'music' | 'karaoke'

let account: { id: string } | null = null
export function cloudAccount() { return account }
export async function finishCloudSignIn() {
  const user = (await supabase?.auth.getSession())?.data.session?.user
  const previous = account?.id
  account = user ? { id: user.id } : null
  if (previous !== account?.id) window.dispatchEvent(new Event('auralis:cloud-auth'))
}
export async function beginCloudSignIn() { await finishCloudSignIn() }
async function cloudRequest(path: string, options: RequestInit = {}) {
  const session = (await supabase?.auth.getSession())?.data.session
  if (!session) throw new Error('A Synq session is required.')
  const response = await fetch(import.meta.env.VITE_SUPABASE_URL.replace(/\/$/, '') + path, {
    ...options, headers: { ...options.headers, apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY, Authorization: 'Bearer ' + session.access_token },
  })
  if (!response.ok) {
    const detail = await response.json().catch(() => null)
    throw new Error(typeof detail?.error === 'string' ? detail.error : `Music library request failed (${response.status}).`)
  }
  return response
}
async function storageAction(id: string, action: 'publish' | 'discard' | 'remove' | 'read' | 'write', library: MusicLibrary, kind?: string, signal?: AbortSignal, stream = false) {
  const response = await cloudRequest('/functions/v1/b2-grant', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action, kind, library, stream }), signal,
  })
  return response.json() as Promise<{ url?: string; library?: MusicLibrary }>
}

const audioGrants = new Map<string, { url: string; expiresAt: number }>()
const audioGrantRequests = new Map<string, Promise<string>>()

export function cloudAudioUrl(id: string, signal?: AbortSignal, library: MusicLibrary = 'music', refresh = false) {
  if (signal?.aborted) return Promise.reject(signal.reason)
  const owner = cloudAccount()?.id
  const key = owner ? `${owner}:${library}:${id}` : undefined
  const cached = key ? audioGrants.get(key) : undefined
  if (!refresh && cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.url)
  if (key) audioGrants.delete(key)
  let pending = key ? audioGrantRequests.get(key) : undefined
  if (!pending) {
    const request = new AbortController()
    const timeout = window.setTimeout(() => request.abort(), 10_000)
    pending = storageAction(id, 'read', library, 'audio', request.signal, true).then(grant => {
      if (library === 'karaoke' && grant.library !== library) throw new Error('The Karaoke storage function needs to be updated.')
      if (!grant.url) throw new Error('The audio link is unavailable.')
      const url = new URL(grant.url)
      if (url.protocol !== 'https:' || (owner && cloudAccount()?.id !== owner)) throw new Error('The audio link is unavailable.')
      if (key) {
        const lifetime = Number(url.searchParams.get('X-Amz-Expires')) || 300
        const oldest = audioGrants.keys().next().value
        if (audioGrants.size >= 64 && oldest) audioGrants.delete(oldest)
        const reuseSeconds = Math.max(0, Math.min(1500, lifetime / 2, lifetime - 60))
        audioGrants.set(key, { url: grant.url, expiresAt: Date.now() + reuseSeconds * 1000 })
      }
      return grant.url
    }).finally(() => {
      window.clearTimeout(timeout)
      if (key) audioGrantRequests.delete(key)
    })
    if (key) audioGrantRequests.set(key, pending)
  }
  if (!signal) return pending
  const shared = pending
  return new Promise<string>((resolve, reject) => {
    const cancel = () => reject(signal.reason)
    signal.addEventListener('abort', cancel, { once: true })
    shared.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
  })
}
async function transfer(id: string, kind: string, library: MusicLibrary, blob?: Blob, signal?: AbortSignal) {
  const grant = await storageAction(id, blob ? 'write' : 'read', library, kind, signal)
  if (library === 'karaoke' && grant.library !== library) throw new Error('The Karaoke storage function needs to be updated.')
  const { url } = grant
  if (!url) throw new Error('Backblaze file URL unavailable.')
  const operation = blob ? 'upload' : 'download'
  const method = blob ? 'PUT' : 'GET'
  let response: Response
  try {
    response = await fetch(url, { method, body: blob, signal })
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    const transferLabel = blob ? 'upload to' : 'download from'
    throw new Error(`Could not ${transferLabel} Backblaze. Check your connection and allow ${method} requests from ${window.location.origin} in the bucket’s CORS rules.`, { cause: error })
  }
  if (!response.ok) throw new Error(`Backblaze ${operation} failed (HTTP ${response.status}).`)
  return response
}
type TrackRow = { id: string; owner_id: string; name: string; title: string; artist: string; album: string; duration: number; size: number; format: string; sample_rate: number | null; bit_depth: number | null; release_date: string | null; isrc: string | null; imported_at: number; has_artwork: boolean }
export async function cloudLoadTracks(signal?: AbortSignal, library: MusicLibrary = 'music'): Promise<Track[]> {
  const rows: TrackRow[] = []
  const pageSize = 500
  for (let offset = 0; ; offset += pageSize) {
    const response = await cloudRequest(`/rest/v1/music_tracks?library_scope=eq.${library}&status=eq.published&select=*&order=imported_at.desc,id.asc&offset=${offset}&limit=${pageSize}`, { signal })
    const page = await response.json() as TrackRow[]
    rows.push(...page)
    if (page.length < pageSize) break
  }
  return rows.map(row => ({ id: row.id, ownerId: row.owner_id, name: row.name, title: row.title, artist: row.artist, album: row.album, duration: row.duration, size: row.size, format: row.format, sampleRate: row.sample_rate ?? undefined, bitDepth: row.bit_depth ?? undefined, releaseDate: row.release_date ?? undefined, isrc: row.isrc ?? undefined, importedAt: row.imported_at, hasArtwork: row.has_artwork }))
}
export async function unfinishedUploads(signal?: AbortSignal): Promise<{ id: string; title: string }[]> {
  const owner = cloudAccount()?.id
  if (!owner) return []
  const cutoff = Date.now() - 30 * 60_000
  const response = await cloudRequest(`/rest/v1/music_tracks?library_scope=eq.music&owner_id=eq.${owner}&select=id,title&or=(status.eq.deleting,and(status.eq.draft,imported_at.lt.${cutoff}))&order=imported_at.desc`, { signal })
  return response.json()
}
export async function cloudSaveTrack(track: Track, file: File, artwork?: Blob, library: MusicLibrary = 'music'): Promise<void> {
  const owner = cloudAccount()?.id
  if (!owner) throw new Error('Sign in to Synq before importing audio.')
  const row: TrackRow & { owner_id: string } = { id: track.id, owner_id: owner, name: track.name, title: track.title, artist: track.artist, album: track.album, duration: track.duration, size: track.size, format: track.format, sample_rate: track.sampleRate ?? null, bit_depth: track.bitDepth ?? null, release_date: track.releaseDate ?? null, isrc: track.isrc ?? null, imported_at: track.importedAt, has_artwork: Boolean(artwork) }
  await cloudRequest('/rest/v1/music_tracks', { method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify({ ...row, library_scope: library }) })
  try {
    await transfer(track.id, 'audio', library, file)
    if (artwork) await transfer(track.id, 'artwork', library, artwork)
    await storageAction(track.id, 'publish', library)
  } catch (error) {
    await storageAction(track.id, 'discard', library).catch(() => {})
    throw error
  }
}
export async function cloudReadObject(path: string, signal?: AbortSignal, library: MusicLibrary = 'music'): Promise<Blob> {
  const [kind, id] = path.split('/')
  if (!id || !kind) throw new Error('Invalid track.')
  return (await transfer(id, kind, library, undefined, signal)).blob()
}
export async function cloudRemoveTrack(id: string): Promise<void> {
  await storageAction(id, 'remove', 'music')
}

type SavedRow = { key: string; provider: HubSaved['provider']; kind: HubSaved['kind']; id: string; title: string; artist: string; album: string | null; artwork: string | null; url: string | null; saved_at: number }
type RecentRow = { key: string; provider: HubRecent['provider']; kind: HubRecent['kind']; id: string; title: string; artist: string; url: string | null; discovered_at: number }
export async function cloudLoadReferences(): Promise<{ saved: HubSaved[]; recent: HubRecent[] }> {
  const [saved, recent] = await Promise.all([
    cloudRequest('/rest/v1/music_cloud_saved?select=*&order=saved_at.desc').then(response => response.json() as Promise<SavedRow[]>),
    cloudRequest('/rest/v1/music_cloud_recent?select=*&order=discovered_at.desc').then(response => response.json() as Promise<RecentRow[]>),
  ])
  return { saved: saved.map(row => ({ key: row.key, provider: row.provider, kind: row.kind, id: row.id, title: row.title, artist: row.artist, album: row.album ?? undefined, artwork: row.artwork ?? undefined, url: row.url ?? undefined, savedAt: row.saved_at })), recent: recent.map(row => ({ key: row.key, provider: row.provider, kind: row.kind, id: row.id, title: row.title, artist: row.artist, url: row.url ?? undefined, discoveredAt: row.discovered_at })) }
}
export async function cloudPutSaved(item: HubSaved): Promise<void> {
  const owner = cloudAccount()?.id
  if (!owner) throw new Error('Sign in to Synq to save songs.')
  await cloudRequest('/rest/v1/music_cloud_saved?on_conflict=owner_id,key', { method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ key: item.key, owner_id: owner, provider: item.provider, kind: item.kind, id: item.id, title: item.title, artist: item.artist, album: item.album ?? null, artwork: item.artwork ?? null, url: item.url ?? null, saved_at: item.savedAt }) })
}
export async function cloudPutRecent(item: HubRecent): Promise<void> {
  const owner = cloudAccount()?.id
  if (!owner) throw new Error('Sign in to Synq to save listening history.')
  await cloudRequest('/rest/v1/music_cloud_recent?on_conflict=owner_id,key', { method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ key: item.key, owner_id: owner, provider: item.provider, kind: item.kind, id: item.id, title: item.title, artist: item.artist, url: item.url ?? null, discovered_at: item.discoveredAt }) })
}
export async function cloudDeleteReference(table: 'cloud_saved' | 'cloud_recent', key: string): Promise<void> {
  await cloudRequest(`/rest/v1/music_${table}?key=eq.${encodeURIComponent(key)}`, { method: 'DELETE' })
}

export async function cloudDeleteYouTubeReferences(): Promise<void> {
  if (!cloudAccount()) return
  await Promise.all([
    cloudRequest('/rest/v1/music_cloud_saved?provider=in.(youtube,youtube-music)', { method: 'DELETE' }),
    cloudRequest('/rest/v1/music_cloud_recent?provider=in.(youtube,youtube-music)', { method: 'DELETE' }),
  ])
}

export async function cloudLoadRecordingLinks(): Promise<{ key: string; trackId: string }[]> {
  const rows = await (await cloudRequest('/rest/v1/music_recording_links?select=key,track_id')).json() as { key: string; track_id: string }[]
  return rows.map(row => ({ key: row.key, trackId: row.track_id }))
}
export async function cloudSetRecordingLink(key: string, trackId: string): Promise<void> {
  if (!trackId) { await cloudRequest(`/rest/v1/music_recording_links?key=eq.${encodeURIComponent(key)}`, { method: 'DELETE' }); return }
  const owner = cloudAccount()?.id
  if (!owner) throw new Error('Sign in to Synq to link a recording.')
  await cloudRequest('/rest/v1/music_recording_links?on_conflict=owner_id,key', { method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ owner_id: owner, key, track_id: trackId }) })
}
