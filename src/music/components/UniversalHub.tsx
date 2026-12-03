import { ProgressiveImage } from '../../ProgressiveImage'
import { createPortal } from 'react-dom'
import { LoadingStatus } from '../../LoadingView'
import { LoadingAudioIcon } from './RoomMusicPlayer'
import { isYouTubeEmbedBlocked, useYouTubeEmbedBlocks } from '../../room/youtubeEmbedding'
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import { ArrowRight, Disc3, ExternalLink, Heart, Library, Music2, Play, Plus, Search, Trash2 } from 'lucide-react'
import type { Playlist, Track, Page } from '../types'
import { loadHubData, loadRecordingLinks, setRecordingLink, putHubCollection, putHubRecent, putHubSaved, removeHubCollection, removeHubSaved } from '../lib/db'
import { spotifySignOut, spotifySignedIn } from '../lib/spotify'
import { parseYouTubeLink } from '../lib/youtube'
import { localItems, newSpotifyAlbums, searchSpotify, searchYouTube, spotifyAccount, spotifyLibrary, type ProviderLibrary } from '../lib/hub/adapters'
import { findMatches } from '../lib/hub/matching'
import { type HubCollection, type HubItem, type HubKind, type HubProvider, type HubRecent, type HubSaved } from '../lib/hub/types'
import { beginCloudSignIn, cloudAccount } from '../lib/cloud'

type HubView = 'library-results' | 'hub' | 'hub-search' | 'connections' | 'universal-library' | 'track-detail' | null
type SearchFilter = 'all' | HubKind
const FILTERS: { id: SearchFilter; label: string }[] = [{ id: 'all', label: 'All' }, { id: 'song', label: 'Songs' }, { id: 'artist', label: 'Artists' }, { id: 'album', label: 'Albums' }, { id: 'playlist', label: 'Playlists' }]
const PROVIDER_LABEL: Record<HubProvider, string> = { local: 'Local', spotify: 'Spotify', youtube: 'YouTube', 'youtube-music': 'YouTube Music', amazon: 'Amazon Music' }
const emptyLibrary = (): ProviderLibrary => ({ tracks: [], albums: [], artists: [], playlists: [] })

function supportedProvider(item: { provider: HubProvider }) {
  return item.provider === 'local' || item.provider === 'spotify' || item.provider === 'youtube'
}

function duration(value?: number): string { return value ? `${Math.floor(value / 60)}:${String(Math.round(value % 60)).padStart(2, '0')}` : '—' }
function toSaved(item: HubItem): HubSaved { return { key: item.key, provider: item.provider, kind: item.kind, id: item.id, title: item.title, artist: item.artist, album: item.album, artwork: item.artwork, url: item.url, savedAt: Date.now() } }
function fromSaved(item: HubSaved): HubItem { return { ...item, playable: item.kind === 'song' } }
function toRecent(item: HubItem): HubRecent { return { key: item.key, provider: item.provider, kind: item.kind, id: item.id, title: item.title, artist: item.artist, url: item.url, discoveredAt: Date.now() } }
function errorText(cause: unknown): string { return cause instanceof Error ? cause.message : 'This request could not be completed.' }

function ItemCard({ item, onOpen, onPlay, compact = false, loading = false }: { item: HubItem; onOpen: (item: HubItem) => void; onPlay: (item: HubItem) => void; compact?: boolean; loading?: boolean }) {
  return <div className={`hub-item ${compact ? 'compact' : ''}`}>
    <button className="hub-item-main" type="button" onClick={() => onOpen(item)}>{item.artwork ? <ProgressiveImage src={item.artwork} alt="" /> : <span className="hub-item-art"><Disc3 size={25} /></span>}<span><strong>{item.title}</strong><small>{item.artist}</small><em>{PROVIDER_LABEL[item.provider]} · {item.kind === 'song' ? 'Song' : item.kind.charAt(0).toUpperCase() + item.kind.slice(1)}{item.version && item.version !== 'original' ? ` · ${item.version}` : ''}</em></span></button>
    <span className="hub-item-extra">{item.releaseDate ? `${item.releaseLabel || 'Release'} ${item.releaseDate}` : ''}{item.kind === 'song' && <small>{duration(item.duration)}</small>}</span>
    {item.playable && <button type="button" className="hub-item-play" aria-label={`${loading ? 'Loading' : 'Play'} ${item.title}`} aria-busy={loading} onClick={() => onPlay(item)}>{loading ? <LoadingAudioIcon size={16} /> : <Play size={16} />}</button>}
  </div>
}

export function UniversalHub({ libraryResultsTarget, libraryQuery, librarySubmit, roomId, loadingLibraryId, loadingSpotifyId, loadingYouTubeId, view, tracks, playlists, onNavigate, onPlayLocal, onPlaySpotify, onYouTubeStart, onConnectProvider, onOpenLocalPlaylist }: { libraryResultsTarget?: HTMLElement | null; libraryQuery?: string; librarySubmit?: Ref<(term: string) => void>; roomId: string; loadingLibraryId?: string; loadingSpotifyId?: string; loadingYouTubeId?: string; view: HubView; tracks: Track[]; playlists: Playlist[]; onNavigate: (page: Page) => void; onPlayLocal: (id: string) => void; onPlaySpotify: (id: string) => Promise<void>; onYouTubeStart: (item: { video?: string; playlist?: string }) => void; onConnectProvider: (provider: 'spotify') => void; onOpenLocalPlaylist: (id: string) => void }) {
  const isLoading = (item: HubItem) => item.id === (item.provider === 'local' ? loadingLibraryId
    : item.provider === 'spotify' ? loadingSpotifyId : item.provider === 'youtube' ? loadingYouTubeId : undefined)
  const [query, setQuery] = useState('')
  const youtubeLink = parseYouTubeLink(query)
  const [searched, setSearched] = useState('')
  const [filter, setFilter] = useState<SearchFilter>('all')
  const [results, setResults] = useState<HubItem[]>([])
  const [searchErrors, setSearchErrors] = useState<Record<string, string>>({})
  const [searching, setSearching] = useState(false)
  const [selected, setSelected] = useState<HubItem | null>(null)
  const [localRecordings, setLocalRecordings] = useState<Record<string, string>>({})
  const [recordingsReady, setRecordingsReady] = useState(false)
  const [savingRecording, setSavingRecording] = useState(false)
  const [saved, setSaved] = useState<HubSaved[]>([])
  const [collections, setCollections] = useState<HubCollection[]>([])
  const [recent, setRecent] = useState<HubRecent[]>([])
  const [newCollection, setNewCollection] = useState('')
  const [library, setLibrary] = useState<{ spotify: ProviderLibrary }>({ spotify: emptyLibrary() })
  const [libraryAttempt, retryLibrary] = useState(0)
  const [libraryLoading, setLibraryLoading] = useState(false)
  const [libraryErrors, setLibraryErrors] = useState<Record<string, string>>({})
  const [accounts, setAccounts] = useState<{ spotify?: { name: string; image?: string } }>({})
  const [accountErrors, setAccountErrors] = useState<Record<string, string>>({})
  const [discovery, setDiscovery] = useState<{ newAlbums: HubItem[] }>({ newAlbums: [] })
  const [discoveryErrors, setDiscoveryErrors] = useState<Record<string, string>>({})
  const [discoveryLoaded, setDiscoveryLoaded] = useState(false)
  const [error, setError] = useState('')
  const [authVersion, setAuthVersion] = useState(0)

  useEffect(() => {
    const changed = () => setAuthVersion(value => value + 1)
    window.addEventListener('auralis:spotify-auth', changed)
    window.addEventListener('auralis:cloud-auth', changed)
    return () => { window.removeEventListener('auralis:spotify-auth', changed); window.removeEventListener('auralis:cloud-auth', changed) }
  }, [])

  useEffect(() => { void loadHubData().then(data => { setSaved(data.saved.filter(supportedProvider)); setCollections(data.collections); setRecent(data.recent.filter(supportedProvider)) }).catch(cause => setError(errorText(cause))) }, [authVersion])
  useEffect(() => { setRecordingsReady(false); void loadRecordingLinks().then(entries => { setLocalRecordings(Object.fromEntries(entries.map(({ key, trackId }) => [key, trackId]))); setRecordingsReady(true) }).catch(cause => setError(errorText(cause))) }, [authVersion])


  const local = useMemo(() => localItems(tracks, playlists), [tracks, playlists])
  useYouTubeEmbedBlocks()
  const visibleResults = results.filter(item => (filter === 'all' || item.kind === filter) &&
    (item.provider !== 'youtube' || item.kind !== 'song' || !isYouTubeEmbedBlocked(item.id)))
  const possibleMatches = useMemo(() => selected ? findMatches(selected, results) : [], [selected, results])
  const recommendedArtists = useMemo(() => {
    const names = new Set(saved.filter(item => item.kind === 'artist').map(item => item.title))
    for (const item of local.filter(item => item.kind === 'artist')) names.add(item.title)
    return [...names].slice(0, 8)
  }, [saved, local])

  const searchVersion = useRef(0)
  const search = useCallback(async (term = query) => {
    const q = term.trim()
    if (!q) { setError('Enter a song, artist, album or playlist to search.'); return }
    const version = ++searchVersion.current
    setError(''); setSearching(true)
    setSearched(q)
    if (!librarySubmit) onNavigate('hub-search')
    const localMatches = localItems(tracks, playlists, q)
    const kinds: HubKind[] = ['song', 'artist', 'album', 'playlist']
    const [spotify, youtube] = await Promise.allSettled([searchSpotify(q, kinds), searchYouTube(roomId, q, kinds)])
    if (version !== searchVersion.current) return
    setFilter('all')
    setResults([...localMatches, ...(spotify.status === 'fulfilled' ? spotify.value : []), ...(youtube.status === 'fulfilled' ? youtube.value : [])])
    setSearchErrors({ ...(spotify.status === 'rejected' ? { spotify: errorText(spotify.reason) } : {}), ...(youtube.status === 'rejected' ? { youtube: errorText(youtube.reason) } : {}) })
    setSearching(false)
  }, [query, tracks, playlists, onNavigate, roomId, librarySubmit])

  useImperativeHandle(librarySubmit, () => term => {
    setQuery(term)
    const link = parseYouTubeLink(term)
    if (link) onYouTubeStart(link)
    else void search(term)
  }, [onNavigate, onYouTubeStart, search])

  const openItem = useCallback((item: HubItem) => { setSelected(item); onNavigate('track-detail') }, [onNavigate])
  const recordRecent = useCallback((item: HubItem) => {
    const entry = toRecent(item)
    setRecent(current => [entry, ...current.filter(existing => existing.key !== entry.key)].slice(0, 30))
    if (item.provider !== 'spotify' && cloudAccount()) void putHubRecent(entry).catch(cause => setError(errorText(cause)))
  }, [])
  const playItem = useCallback((item: HubItem) => {
    if (item.provider !== 'youtube') recordRecent(item)
    if (item.provider === 'local') {
      onPlayLocal(item.id)
      return
    }
    if (item.provider === 'spotify') { void onPlaySpotify(item.id).catch(cause => setError(errorText(cause))); return }
    if (item.provider === 'youtube') { onYouTubeStart({ video: item.id }); return }
    if (item.url) window.open(item.url, '_blank', 'noopener,noreferrer')
  }, [recordRecent, onPlayLocal, onPlaySpotify, onYouTubeStart])

  const toggleSaved = async (item: HubItem) => {
    if (item.provider === 'spotify') { setError('Save Spotify items in Spotify. Synq Music keeps Spotify content separate from other services.'); return }
    try {
      if (saved.some(entry => entry.key === item.key)) { await removeHubSaved(item.key); setSaved(current => current.filter(entry => entry.key !== item.key)) }
      else { const entry = toSaved(item); await putHubSaved(entry); setSaved(current => [entry, ...current]) }
    } catch (cause) { setError(errorText(cause)) }
  }
  const createCollection = async () => {
    const name = newCollection.trim()
    if (!name) return
    try { const item = { id: crypto.randomUUID(), name, itemKeys: [], createdAt: Date.now() }; await putHubCollection(item); setCollections(current => [...current, item]); setNewCollection('') } catch (cause) { setError(errorText(cause)) }
  }
  const toggleCollectionItem = async (collection: HubCollection, item: HubItem) => {
    if (item.provider === 'spotify') { setError('Spotify items cannot be placed in cross-provider collections under its current developer policy.'); return }
    const itemKeys = collection.itemKeys.includes(item.key) ? collection.itemKeys.filter(key => key !== item.key) : [...collection.itemKeys, item.key]
    try {
      if (!collection.itemKeys.includes(item.key) && !saved.some(entry => entry.key === item.key)) {
        const entry = toSaved(item)
        await putHubSaved(entry)
        setSaved(current => [entry, ...current])
      }
      const updated = { ...collection, itemKeys }
      await putHubCollection(updated)
      setCollections(current => current.map(entry => entry.id === updated.id ? updated : entry))
    } catch (cause) { setError(errorText(cause)) }
  }
  const deleteCollection = async (id: string) => { try { await removeHubCollection(id); setCollections(current => current.filter(item => item.id !== id)) } catch (cause) { setError(errorText(cause)) } }

  useEffect(() => {
    if (view !== 'connections') return
    let active = true
    void Promise.allSettled([spotifyAccount()]).then(([spotify]) => {
      if (!active) return
      setAccounts({ spotify: spotify.status === 'fulfilled' ? spotify.value || undefined : undefined })
      setAccountErrors({ ...(spotify.status === 'rejected' ? { spotify: errorText(spotify.reason) } : {}) })
    })
    return () => { active = false }
  }, [view, authVersion])

  useEffect(() => {
    if (view !== 'universal-library') return
    let active = true
    setLibraryLoading(true)
    void Promise.allSettled([spotifyLibrary()]).then(([spotify]) => {
      if (!active) return
      if (spotify.status === 'fulfilled') setLibrary({ spotify: spotify.value })
      setLibraryErrors({ ...(spotify.status === 'rejected' ? { spotify: errorText(spotify.reason) } : {}) })
      setLibraryLoading(false)
    })
    return () => { active = false }
  }, [view, authVersion, libraryAttempt])

  useEffect(() => {
    if (view !== 'hub' || discoveryLoaded) return
    let active = true
    void Promise.allSettled([newSpotifyAlbums()]).then(([albums]) => {
      if (!active) return
      setDiscovery({ newAlbums: albums.status === 'fulfilled' ? albums.value : [] })
      setDiscoveryErrors({ ...(albums.status === 'rejected' ? { spotify: errorText(albums.reason) } : {}) })
      setDiscoveryLoaded(true)
    })
    return () => { active = false }
  }, [view, discoveryLoaded, authVersion])

  useEffect(() => { setDiscoveryLoaded(false); setLibrary({ spotify: emptyLibrary() }) }, [authVersion])

  const linkedTrack = selected && local.find(item => item.kind === 'song' && item.id === localRecordings[selected.key])
  const linkRecording = async (key: string, trackId: string) => {
    setSavingRecording(true)
    try {
      await setRecordingLink(key, trackId)
      setLocalRecordings(current => ({ ...current, [key]: trackId }))
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setSavingRecording(false)
    }
  }

  if (!view || (view === 'library-results' && (!searched || searched !== libraryQuery?.trim()))) return null
  const content = <div className="hub-page">
    {view === 'hub' && <>
      <h3>Discovery</h3>
      {recent.length > 0 && <section className="hub-section"><div className="hub-section-head"><h2>Recently discovered</h2><button type="button" onClick={() => onNavigate('universal-library')}>View library <ArrowRight size={15} /></button></div><div className="hub-list">{recent.slice(0, 5).map(item => <button type="button" key={item.key} onClick={() => { setQuery(item.title); void search(item.title) }}><Music2 size={17} /><span><strong>{item.title}</strong><small>{item.artist} · {PROVIDER_LABEL[item.provider]}</small></span><ArrowRight size={15} /></button>)}</div></section>}
      {spotifySignedIn() && <div className="hub-two-col">
        {spotifySignedIn() && <section className="hub-section"><div className="hub-section-head"><h2>Recent Spotify albums</h2></div>{discoveryErrors.spotify && <p className="hub-error">{discoveryErrors.spotify}</p>}{discovery.newAlbums.slice(0, 5).map(item => <ItemCard loading={isLoading(item)} key={item.key} item={item} onOpen={openItem} onPlay={playItem} compact />)}{discoveryLoaded && !discovery.newAlbums.length && !discoveryErrors.spotify && <p className="hub-empty">No recent albums are available.</p>}</section>}
      </div>}
      {recommendedArtists.length > 0 && <section className="hub-section"><div className="hub-section-head"><h2>Artists to explore</h2><small>From your local library and Synq Music saves</small></div><div className="hub-chips">{recommendedArtists.map(name => <button type="button" key={name} onClick={() => { setQuery(name); void search(name) }}>{name} <ArrowRight size={14} /></button>)}</div></section>}
    </>}
    {(view === 'hub-search' || view === 'library-results') && <>
      {view === 'hub-search' && <><div className="page-heading"><h1>Search</h1></div>
      <form className="hub-search-form standalone" onSubmit={event => {
        event.preventDefault()
        if (youtubeLink) onYouTubeStart(youtubeLink)
        else void search()
      }}>
        <Search size={19} aria-hidden="true" />
        <input type="search" enterKeyHint={youtubeLink ? 'go' : 'search'} value={query} onChange={event => setQuery(event.target.value)}
          placeholder="Search music or paste a YouTube link" aria-label="Search music" />
        <button type="submit">{youtubeLink && (youtubeLink.video ?? youtubeLink.playlist) === loadingYouTubeId ? <><LoadingAudioIcon size={16} /> Loading audio…</> : youtubeLink ? 'Play link' : 'Search'}</button>
      </form></>}
      {searching && <><LoadingStatus>Searching…</LoadingStatus>{libraryResultsTarget && view === 'library-results' &&
        <div className="phone-library-loading" aria-hidden="true">{Array.from({ length: 4 }, (_, index) => <i key={index}/>)}</div>}</>}
      {searched && !searching && <>
        {results.length > 0 && <div className="hub-filters">
          {FILTERS.map(option => <button type="button" key={option.id} aria-pressed={filter === option.id}
            className={filter === option.id ? 'active' : ''} onClick={() => setFilter(option.id)}>{option.label}</button>)}
        </div>}
        <p className="hub-results-count" role="status">{visibleResults.length ? `${visibleResults.length} results for “${searched}”` : `No matches for “${searched}”.`}</p>
        {(['local', 'spotify', 'youtube'] as const).map(provider => {
          const matches = visibleResults.filter(item => item.provider === provider)
          if (!matches.length && !searchErrors[provider]) return null
          return <section className="hub-section" key={provider}>
            <div className="hub-section-head"><h2>{provider === 'local' ? 'Library' : PROVIDER_LABEL[provider]}</h2></div>
            {searchErrors[provider] && <p className="hub-error">{searchErrors[provider]} <button type="button" disabled={searching} onClick={() => void search(searched)}>Retry search</button></p>}
            {matches.map(item => <ItemCard loading={isLoading(item)} key={item.key} item={item} onOpen={openItem} onPlay={playItem} />)}
          </section>
        })}
      </>}
    </>}
    {view === 'connections' && <><div className="page-heading"><div><span className="section-overline">YOUR ACCOUNTS</span><h1>Connections<span className="heading-period">.</span></h1></div></div><div className="hub-connections"><section className="hub-connection"><div><span className="hub-provider-icon"><Library size={23} /></span><div><h2>Synq library</h2><small>Shared music for signed-in listeners</small></div></div><span className={`hub-connection-status ${cloudAccount() ? 'connected' : ''}`}>{cloudAccount() ? 'Connected' : 'Not connected'}</span><p>{cloudAccount() ? 'Published audio is available to all signed-in Synq listeners.' : 'Sign in before importing audio for later playback and enhancement.'}</p><div className="hub-connection-actions">{!cloudAccount() && <button type="button" onClick={() => void beginCloudSignIn().catch(cause => setError(errorText(cause)))}>Refresh Synq session</button>}</div></section>{(['spotify'] as const).map(provider => {
      const connected = spotifySignedIn()
      return <section className="hub-connection" key={provider}>
        <div><span className="hub-provider-icon"><Music2 size={23} /></span>
          <div><h2>{PROVIDER_LABEL[provider]}</h2><small>{connected ? 'Connected' : 'Access needed'}</small></div></div>
        {accounts[provider] && <p>{accounts[provider]?.name}</p>}
        {accountErrors[provider] && <p className="hub-error">{accountErrors[provider]}</p>}
        <div className="hub-connection-actions">
          <button type="button" onClick={() => onConnectProvider(provider)}>
            {connected ? `Open ${PROVIDER_LABEL[provider]}` : 'Connect Spotify'}
          </button>
          {connected && <button type="button" onClick={() => {
            spotifySignOut()
            setAccounts(current => ({ ...current, spotify: undefined }))
          }}>Disconnect</button>}
        </div>
      </section>
    })}</div></>}
    {view === 'universal-library' && <>
      <div className="page-heading"><div><span className="section-overline">YOUR COLLECTION</span><h1>Library<span className="heading-period">.</span></h1><p>Music stays attributed to its source.</p></div>{(tracks.length > 0 || saved.length > 0 || library.spotify.tracks.length > 0) && <button type="button" className="button-ghost" onClick={() => onNavigate('music')}>Manage local files</button>}</div>
      {libraryLoading && <><LoadingStatus>Loading provider libraries…</LoadingStatus>
        {!tracks.length && !library.spotify.tracks.length && <div className="hub-track-placeholders" aria-hidden="true"><i/><i/><i/></div>}</>}
      {!libraryLoading && Object.keys(libraryErrors).length > 0 && <button className="button-ghost" onClick={() => retryLibrary(n => n + 1)}>Retry library</button>}
      {Object.entries(libraryErrors).map(([provider, detail]) => <p className="hub-error" key={provider}>{PROVIDER_LABEL[provider as HubProvider]}: {detail}</p>)}
      {(local.some(item => item.kind === 'song') || saved.some(item => item.kind === 'song') || library.spotify.tracks.length > 0) && <div className="hub-library-grid">
        {local.some(item => item.kind === 'song') && <section className="hub-section"><h2>Local tracks</h2>{local.filter(item => item.kind === 'song').map(item => <ItemCard loading={isLoading(item)} key={item.key} item={item} onOpen={openItem} onPlay={playItem} compact />)}</section>}
        {saved.some(item => item.kind === 'song') && <section className="hub-section"><h2><Heart size={18} /> Synq Music favourites</h2>{saved.filter(item => item.kind === 'song').map(item => <ItemCard key={item.key} item={fromSaved(item)} onOpen={openItem} onPlay={playItem} compact />)}</section>}
        {(library.spotify.tracks.length > 0) && <section className="hub-section"><h2>Provider saved tracks</h2>{[...library.spotify.tracks].map(item => <ItemCard loading={isLoading(item)} key={item.key} item={item} onOpen={openItem} onPlay={playItem} compact />)}</section>}
      </div>}
      {(saved.some(item => item.kind === 'album' || item.kind === 'artist') || library.spotify.albums.length > 0 || library.spotify.artists.length > 0) && <div className="hub-library-grid">
        {(saved.some(item => item.kind === 'album') || library.spotify.albums.length > 0) && <section className="hub-section"><h2>Saved albums</h2>{[...saved.filter(item => item.kind === 'album').map(fromSaved), ...library.spotify.albums].map(item => <ItemCard loading={isLoading(item)} key={item.key} item={item} onOpen={openItem} onPlay={playItem} compact />)}</section>}
        {(saved.some(item => item.kind === 'artist') || library.spotify.artists.length > 0) && <section className="hub-section"><h2>Saved artists</h2>{[...saved.filter(item => item.kind === 'artist').map(fromSaved), ...library.spotify.artists].map(item => <ItemCard loading={isLoading(item)} key={item.key} item={item} onOpen={openItem} onPlay={playItem} compact />)}</section>}
      </div>}
      {!Object.keys(libraryErrors).length && !tracks.length && !saved.length && !collections.length && !library.spotify.tracks.length && !playlists.length && !libraryLoading && <div className="hub-empty-state"><Disc3 size={34} /><h2>Your library is empty</h2><p>Add local music or connect a service to start building it.</p><div><button type="button" className="button-primary" onClick={() => onNavigate('music')}>Open local files</button><button type="button" className="button-ghost" onClick={() => onNavigate('connections')}>Connections</button></div></div>}
      {(tracks.length > 0 || saved.length > 0 || collections.length > 0 || library.spotify.tracks.length > 0) && <section className="hub-section"><div className="hub-section-head"><h2>Collections</h2><small>Local and YouTube references</small></div><form className="hub-collection-create" onSubmit={event => { event.preventDefault(); void createCollection() }}><input value={newCollection} onChange={event => setNewCollection(event.target.value)} placeholder="New collection name" aria-label="New collection name" maxLength={60} /><button type="submit" disabled={!newCollection.trim()}><Plus size={16} /> Create</button></form>{collections.map(collection => <div className="hub-collection" key={collection.id}><div><strong>{collection.name}</strong><small>{collection.itemKeys.length} items</small><button type="button" aria-label={`Delete ${collection.name}`} onClick={() => void deleteCollection(collection.id)}><Trash2 size={15} /></button></div>{collection.itemKeys.map(key => { const entry = saved.find(item => item.key === key); return entry ? <ItemCard key={key} item={fromSaved(entry)} onOpen={openItem} onPlay={playItem} compact /> : <p className="hub-empty" key={key}>Reference: {key}</p> })}</div>)}</section>}
      {(playlists.length > 0 || library.spotify.playlists.length > 0) && <section className="hub-section"><h2>Playlists</h2>{[...local.filter(item => item.kind === 'playlist'), ...library.spotify.playlists].map(item => <ItemCard loading={isLoading(item)} key={item.key} item={item} onOpen={openItem} onPlay={playItem} compact />)}</section>}
    </>}
    {view === 'track-detail' && selected && <><button type="button" className="hub-back" onClick={() => onNavigate(librarySubmit ? 'music' : 'hub-search')}>← Back</button><div className="hub-detail"><div>{selected.artwork ? <ProgressiveImage src={selected.artwork} alt="" /> : <span className="hub-detail-art"><Disc3 size={64} /></span>}</div><div><span className="section-overline">{PROVIDER_LABEL[selected.provider]} · {selected.kind.toUpperCase()}</span><h1>{selected.title}</h1><p>{selected.artist}</p>{selected.album && <small>Album: {selected.album}</small>}{selected.duration && <small>Duration: {duration(selected.duration)}</small>}{selected.releaseDate && <small>{selected.releaseLabel || 'Release'}: {selected.releaseDate}</small>}{selected.version && <small>Version: {selected.version}</small>}{selected.isrc && <small>ISRC: {selected.isrc}</small>}<div className="hub-detail-actions">{selected.playable && <button className="button-primary" type="button" onClick={() => playItem(selected)} aria-busy={isLoading(selected)}>{isLoading(selected) ? <><LoadingAudioIcon size={16} /> Loading audio…</> : <><Play size={16} /> Play {PROVIDER_LABEL[selected.provider]}</>}</button>}{selected.url && <a className="button-ghost" href={selected.url} target="_blank" rel="noopener noreferrer">Open in {PROVIDER_LABEL[selected.provider]} <ExternalLink size={15} /></a>}{selected.provider !== 'spotify' && <button type="button" className="button-ghost" onClick={() => void toggleSaved(selected)}><Heart size={15} fill={saved.some(item => item.key === selected.key) ? 'currentColor' : 'none'} />{saved.some(item => item.key === selected.key) ? 'Saved' : 'Save'}</button>}{selected.provider === 'local' && selected.kind === 'playlist' && <button type="button" className="button-ghost" onClick={() => onOpenLocalPlaylist(selected.id)}>Open local playlist</button>}</div></div></div>{selected.provider !== 'spotify' && <section className="hub-section"><h2>Add to collection</h2>{collections.length ? <div className="hub-chips">{collections.map(collection => <button type="button" key={collection.id} onClick={() => void toggleCollectionItem(collection, selected)}>{collection.itemKeys.includes(selected.key) ? '✓ ' : '+ '}{collection.name}</button>)}</div> : <p className="hub-empty">Create a collection in Universal library first.</p>}</section>}{selected.kind === 'song' && <section className="hub-section"><h2>Other available recordings</h2>{possibleMatches.length ? possibleMatches.map(match => <div key={match.item.key}><ItemCard loading={isLoading(match.item)} item={match.item} onOpen={openItem} onPlay={playItem} compact /><small className="hub-match-note">{match.confidence === 'strong' ? 'Strong match' : 'Possible match'} · {match.reason}</small></div>) : <p className="hub-empty">No verified equivalent found in the current results. Different versions and covers stay separate.</p>}{selected.provider === 'spotify' && <p className="hub-empty">Spotify content is not paired with other services under its developer policy.</p>}</section>}</>}
    {view === 'track-detail' && selected?.kind === 'song' && selected.provider === 'youtube' && (
      <section className="hub-section">
        <h2>Local audio for enhancement</h2>
        {tracks.length ? (
          <div className="hub-detail-actions">
            <label htmlFor="linked-recording">Your recording</label>
            <select
              id="linked-recording"
              value={linkedTrack?.id ?? ''}
              disabled={!recordingsReady || savingRecording}
              onChange={event => void linkRecording(selected.key, event.target.value)}
            >
              <option value="">Choose an imported track</option>
              {tracks.map(track => <option key={track.id} value={track.id}>{track.title} · {track.artist} · {track.name}</option>)}
            </select>
            {linkedTrack && <button className="button-ghost" type="button" onClick={() => playItem(linkedTrack)}><Play size={16} /> Play local recording</button>}
          </div>
        ) : <p className="hub-empty">Import your audio file to link it to this song and play it with Synq Music enhancement.</p>}
      </section>
    )}
    {error && <div className="hub-error" role="alert">{error}<button type="button" onClick={() => setError('')}>Dismiss</button></div>}
  </div>
  return libraryResultsTarget && view === 'library-results' ? createPortal(content, libraryResultsTarget) : content
}
