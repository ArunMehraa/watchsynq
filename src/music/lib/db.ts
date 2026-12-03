import type { Playlist, Track } from '../types'
import type { HubCollection, HubRecent, HubSaved } from './hub/types'
import { cloudAccount, cloudDeleteReference, cloudLoadReferences, cloudLoadRecordingLinks, cloudLoadTracks, cloudSetRecordingLink, cloudPutRecent, cloudPutSaved, cloudReadObject, cloudRemoveTrack, cloudSaveTrack, unfinishedUploads } from './cloud'

// Browser-only settings, playlists, and collection preferences.

const DB_NAME = 'auralis-library'
const DB_VERSION = 3

let databasePromise: Promise<IDBDatabase> | undefined

function database(): Promise<IDBDatabase> {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION)
      request.onupgradeneeded = () => {
        const db = request.result
        if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files')
        if (!db.objectStoreNames.contains('artwork')) db.createObjectStore('artwork')
        if (!db.objectStoreNames.contains('playlists')) db.createObjectStore('playlists', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('settings')) db.createObjectStore('settings')
        if (!db.objectStoreNames.contains('hubSaved')) db.createObjectStore('hubSaved', { keyPath: 'key' })
        if (!db.objectStoreNames.contains('hubCollections')) db.createObjectStore('hubCollections', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('localRecordings')) {
          const recordings = db.createObjectStore('localRecordings', { keyPath: 'key' })
          recordings.createIndex('trackId', 'trackId')
        }
        if (!db.objectStoreNames.contains('hubRecent')) db.createObjectStore('hubRecent', { keyPath: 'key' })
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => { db.close(); databasePromise = undefined }
        resolve(db)
      }
      request.onerror = () => reject(request.error)
    })
  }
  return databasePromise
}

function requestValue<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error)
  })
}

// Local IndexedDB helpers
async function localLoadPlaylists(): Promise<Playlist[]> {
  const db = await database()
  const playlists = await requestValue(db.transaction('playlists').objectStore('playlists').getAll() as IDBRequest<Playlist[]>)
  return playlists.sort((a, b) => a.createdAt - b.createdAt)
}

async function localPutPlaylist(playlist: Playlist): Promise<void> {
  const db = await database()
  const tx = db.transaction('playlists', 'readwrite')
  tx.objectStore('playlists').put(playlist)
  await transactionDone(tx)
}

async function localRemovePlaylist(id: string): Promise<void> {
  const db = await database()
  const tx = db.transaction('playlists', 'readwrite')
  tx.objectStore('playlists').delete(id)
  await transactionDone(tx)
}

async function localReadSetting<T>(key: string): Promise<T | undefined> {
  const db = await database()
  return requestValue(db.transaction('settings').objectStore('settings').get(key) as IDBRequest<T | undefined>)
}

async function localWriteSetting<T>(key: string, value: T): Promise<void> {
  const db = await database()
  const tx = db.transaction('settings', 'readwrite')
  tx.objectStore('settings').put(value, key)
  await transactionDone(tx)
}

async function localLoadCollections(): Promise<HubCollection[]> {
  const db = await database()
  const collections = await requestValue(db.transaction('hubCollections').objectStore('hubCollections').getAll() as IDBRequest<HubCollection[]>)
  return collections.sort((a, b) => a.createdAt - b.createdAt)
}

// Imported audio and provider references use the shared catalog and account-scoped cloud storage.

type Catalog = { tracks: Track[]; unfinished: { id: string; title: string }[]; fetchedAt: number }
type CatalogCache = { value?: Catalog; pending?: Promise<Catalog>; refreshing?: boolean }
const catalogs = new Map<string, CatalogCache>()
const emptyCatalog: Catalog = { tracks: [], unfinished: [], fetchedAt: 0 }
const catalogKey = (owner: string) => `music.catalog.v1:${owner}`

async function loadCatalog(owner: string, refresh: boolean): Promise<Catalog> {
  let cache = catalogs.get(owner)
  if (!cache) { cache = {}; catalogs.set(owner, cache) }
  const entry = cache
  if (entry.pending) {
    if (!refresh || entry.refreshing) return entry.pending
    await entry.pending.catch(() => undefined)
    return loadCatalog(owner, true)
  }
  entry.refreshing = refresh
  entry.pending = (async () => {
    const saved = entry.value ?? await localReadSetting<Catalog | null>(catalogKey(owner)).catch(() => null) ?? undefined
    if (cloudAccount()?.id !== owner) return emptyCatalog
    if (catalogs.get(owner) !== entry) return loadCatalog(owner, refresh)
    if (!refresh && saved && (!navigator.onLine || Date.now() - saved.fetchedAt < 5 * 60_000)) {
      entry.value = saved
      return saved
    }
    const request = new AbortController()
    const timeout = window.setTimeout(() => request.abort(), 12_000)
    try {
      const [tracks, unfinished] = await Promise.all([
        cloudLoadTracks(request.signal), unfinishedUploads(request.signal).catch(() => saved?.unfinished ?? []),
      ])
      if (cloudAccount()?.id !== owner) return emptyCatalog
      if (catalogs.get(owner) !== entry) return loadCatalog(owner, refresh)
      const catalog = { tracks, unfinished, fetchedAt: Date.now() }
      entry.value = catalog
      await localWriteSetting(catalogKey(owner), catalog).catch(() => undefined)
      return catalog
    } catch (error) {
      if (!refresh && saved && cloudAccount()?.id === owner && catalogs.get(owner) === entry) return saved
      throw error
    } finally {
      window.clearTimeout(timeout)
    }
  })().finally(() => { entry.pending = undefined })
  return entry.pending
}

export async function loadLibrary(refresh = false) {
  const owner = cloudAccount()?.id
  const [catalog, playlists] = await Promise.all([
    owner ? loadCatalog(owner, refresh) : emptyCatalog,
    localLoadPlaylists().catch(() => []),
  ])
  return { ...catalog, playlists }
}

async function invalidateCatalog(owner: string | undefined) {
  if (!owner) return
  catalogs.delete(owner)
  await localWriteSetting(catalogKey(owner), null).catch(() => undefined)
}

export async function addTrack(track: Track, file: File, artwork?: Blob): Promise<void> {
  const owner = cloudAccount()?.id
  await cloudSaveTrack(track, file, artwork)
  await invalidateCatalog(owner)
}

const artworkReads = new Map<string, Promise<Blob | undefined>>()
const recentArtwork = new Map<string, Blob>()

export function getArtwork(id: string, importedAt: number): Promise<Blob | undefined> {
  const owner = cloudAccount()?.id
  if (!owner) return Promise.resolve(undefined)
  const key = new URL(`/__synq_music_artwork/${owner}/${id}/${importedAt}`, location.origin).href
  const recent = recentArtwork.get(key)
  if (recent) return Promise.resolve(recent)
  const existing = artworkReads.get(key)
  if (existing) return existing
  const pending = readArtwork().finally(() => artworkReads.delete(key))
  artworkReads.set(key, pending)
  return pending

  async function readArtwork() {
    const cache = typeof caches === 'undefined' ? undefined : await caches.open('synq-library-artwork-v1').catch(() => undefined)
    const saved = await cache?.match(key).catch(() => undefined)
    if (cloudAccount()?.id !== owner) return
    const artwork = saved ? await saved.blob() : await cloudReadObject(`artwork/${id}`)
    if (cloudAccount()?.id !== owner) return
    const oldest = recentArtwork.keys().next().value
    if (recentArtwork.size >= 32 && oldest) recentArtwork.delete(oldest)
    recentArtwork.set(key, artwork)
    if (cache && !saved) {
      void cache.put(key, new Response(artwork)).then(async () => {
        const keys = await cache.keys()
        await Promise.all(keys.slice(0, Math.max(0, keys.length - 120)).map(item => cache.delete(item)))
      }).catch(() => undefined)
    }
    return artwork
  }
}

export async function removeTrack(id: string): Promise<void> {
  const owner = cloudAccount()?.id
  await cloudRemoveTrack(id)
  await invalidateCatalog(owner)
}

export async function putPlaylist(playlist: Playlist): Promise<void> {
  await localPutPlaylist(playlist)
}

export async function removePlaylist(id: string): Promise<void> {
  await localRemovePlaylist(id)
}

export async function readSetting<T>(key: string): Promise<T | undefined> {
  return localReadSetting<T>(key)
}

export async function writeSetting<T>(key: string, value: T): Promise<void> {
  await localWriteSetting(key, value)
}

export async function loadRecordingLinks(): Promise<{ key: string; trackId: string }[]> {
  return cloudAccount() ? cloudLoadRecordingLinks() : []
}

export async function setRecordingLink(key: string, trackId: string): Promise<void> {
  await cloudSetRecordingLink(key, trackId)
}

export async function loadHubData(): Promise<{ saved: HubSaved[]; collections: HubCollection[]; recent: HubRecent[] }> {
  const collections = await localLoadCollections()
  if (!cloudAccount()) return { saved: [], collections, recent: [] }
  return { ...await cloudLoadReferences(), collections }
}

export async function putHubSaved(item: HubSaved): Promise<void> {
  if (item.provider === 'spotify') throw new Error('Spotify saves are managed in Spotify.')
  await cloudPutSaved(item)
}

export async function removeHubSaved(key: string): Promise<void> {
  await cloudDeleteReference('cloud_saved', key)
}

export async function putHubCollection(item: HubCollection): Promise<void> {
  const db = await database()
  const tx = db.transaction('hubCollections', 'readwrite')
  tx.objectStore('hubCollections').put(item)
  await transactionDone(tx)

}

export async function removeHubCollection(id: string): Promise<void> {
  const db = await database()
  const tx = db.transaction('hubCollections', 'readwrite')
  tx.objectStore('hubCollections').delete(id)
  await transactionDone(tx)

}

export async function putHubRecent(item: HubRecent): Promise<void> {
  if (item.provider === 'spotify') return
  await cloudPutRecent(item)
}

export async function removeHubRecent(key: string): Promise<void> {
  await cloudDeleteReference('cloud_recent', key)
}
