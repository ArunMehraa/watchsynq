import type { MusicSession } from '../sync'
import { musicPosition } from '../musicPlayback'

export type Singer = { peer: string; name: string }
export type KaraokePosition = { stage: string; lead: string; turn: number; seekVersion: number; position: number }
export type Song = { id: string; title: string; artist?: string; audioUrl?: string; library?: true; hasArtwork?: true }
export type Karaoke = {
  id: string
  singers: Singer[]
  waiting: Singer[]
  duet: boolean
  songs: Song[]
  current: Song | null
  root: number
  turn: number
  loadingTrack?: boolean
}
const empty: Omit<Karaoke, 'id'> = { singers: [], waiting: [], duet: false, songs: [], current: null, root: 0, turn: 0 }
export const createKaraoke = (): Karaoke => ({ ...empty, id: crypto.randomUUID() })

export function backingTrackUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 512) return
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && /\.(mp3|m4a|aac|ogg|opus|wav|flac|webm)$/i.test(url.pathname)) {
      url.hash = ''
      return url.href.length <= 512 ? url.href : undefined
    }
  } catch { return }
}

function validSong(song: Song) {
  if (!song || typeof song.id !== 'string' || typeof song.title !== 'string' || !song.title || song.title.length > 160) return false
  if (song.artist !== undefined && (typeof song.artist !== 'string' || song.artist.length > 160)) return false
  if (song.library === true || song.audioUrl !== undefined) {
    if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(song.id)) return false
    return song.library === true ? song.audioUrl === undefined : backingTrackUrl(song.audioUrl) === song.audioUrl
  }
  return song.library === undefined && /^[\w-]{11}$/.test(song.id)
}
const validSinger = (s: Singer) => s && typeof s.peer === 'string' && s.peer.length <= 64 && typeof s.name === 'string' && s.name.length <= 64

export function readKaraoke(value: unknown): Karaoke | undefined {
  if (!value || typeof value !== 'object') return
  const k = value as Karaoke
  if (typeof k.id === 'string' && /^[0-9a-f-]{36}$/i.test(k.id) && typeof k.duet === 'boolean' && (k.loadingTrack === undefined || k.loadingTrack === true) && Number.isSafeInteger(k.turn) && Number.isInteger(k.root) && k.root >= 0 && k.root < 12 &&
      Array.isArray(k.singers) && k.singers.length <= (k.duet ? 2 : 1) && k.singers.every(validSinger) &&
      Array.isArray(k.waiting) && k.waiting.length <= 24 && k.waiting.every(validSinger) &&
      Array.isArray(k.songs) && k.songs.length <= 20 && k.songs.every(validSong) && (k.current === null || validSong(k.current))) return k
}

export function withoutKaraokeYouTube(music: MusicSession): MusicSession {
  const stage = music.karaoke
  if (!stage) return music
  const songs = stage.songs.filter(song => song.library || song.audioUrl)
  if (music.cue?.kind === 'youtube' || (stage.current && !stage.current.library && !stage.current.audioUrl)) {
    return { ...music, cue: null, lyrics: undefined,
      karaoke: { ...stage, songs, current: null, loadingTrack: undefined, turn: stage.turn + 1 } }
  }
  return songs.length === stage.songs.length ? music : { ...music, karaoke: { ...stage, songs } }
}

function seat(k: Karaoke, candidates: Singer[]) {
  const capacity = k.duet ? 2 : 1
  return { ...k, singers: candidates.slice(0, capacity), waiting: candidates.slice(capacity) }
}

function updateLineup(music: MusicSession, previous: Karaoke, karaoke: Karaoke, now: number, sample?: KaraokePosition): MusicSession {
  const cue = music.cue
  if (!cue?.playing || previous.singers[0]?.peer === karaoke.singers[0]?.peer) return { ...music, karaoke }
  const seekVersion = cue.seekVersion ?? 0
  const position = sample?.stage === previous.id && sample.lead === previous.singers[0]?.peer &&
    sample.turn === previous.turn && sample.seekVersion === seekVersion ? sample.position : musicPosition(cue, now)
  return { ...music, karaoke: { ...karaoke, loadingTrack: true },
    cue: { ...cue, position, at: now, playing: false, seekVersion: seekVersion + 1 } }
}

// Only the room controller commits transitions. A participant can act for their own peer.
export function changeStage(m: MusicSession, a: Record<string, unknown>, peer: string, controller: boolean, now: number, sample?: KaraokePosition): MusicSession {
  m = withoutKaraokeYouTube(m)
  const k = m.karaoke
  if (!k) return m
  if (a.stage !== k.id) return m
  const seats = [...k.singers, ...k.waiting]
  const active = k.singers.some(s => s.peer === peer)
  switch (a.action) {
    case 'join':
      if (seats.some(s => s.peer === peer) || k.waiting.length >= 24 || typeof a.name !== 'string') return m
      return updateLineup(m, k, seat(k, [...seats, { peer, name: a.name.trim().slice(0, 64) || 'Singer' }]), now)
    case 'leave':
      return seats.some(s => s.peer === peer) ? updateLineup(m, k, seat(k, seats.filter(s => s.peer !== peer)), now, sample) : m
    case 'duet':
      return controller ? updateLineup(m, k, seat({ ...k, duet: !k.duet }, seats), now) : m
    case 'root':
      return (controller || active) && typeof a.root === 'number' && Number.isInteger(a.root) && a.root >= 0 && a.root < 12
        ? { ...m, karaoke: { ...k, root: a.root } } : m
    case 'add': {
      if (typeof a.id !== 'string' || typeof a.title !== 'string' || !a.title.trim()) return m
      const audioUrl = backingTrackUrl(a.audioUrl)
      if (a.audioUrl !== undefined && (!controller || !audioUrl)) return m
      const library = a.library === true ? true as const : undefined
      const artist = typeof a.artist === 'string' ? a.artist.trim().slice(0, 160) : undefined
      const song: Song = { id: a.id, title: a.title.trim().slice(0, 160), artist, audioUrl, library, hasArtwork: library && a.hasArtwork === true ? true : undefined }
      if ((!audioUrl && !library) || !validSong(song) || k.songs.length >= 20 || k.songs.some(s => s.id === song.id || (audioUrl && s.audioUrl === audioUrl))) return m
      const songs = [...k.songs, song]
      // Leave space in the encrypted room packet for the active song, lineup, and lyrics.
      if (new TextEncoder().encode(JSON.stringify(songs)).length > 12000) return m
      return { ...m, karaoke: { ...k, songs } }
    }
    case 'audio-ready':
      if (k.singers[0]?.peer !== peer || a.turn !== k.turn || !k.loadingTrack || !m.cue ||
        (a.seekVersion !== undefined && a.seekVersion !== (m.cue.seekVersion ?? 0))) return m
      return { ...m, karaoke: { ...k, loadingTrack: undefined },
        cue: { ...m.cue, at: now, playing: true } }
    case 'audio-ended':
    case 'next': {
      if (a.turn !== k.turn || (a.action === 'next' ? !controller : k.singers[0]?.peer !== peer || !m.cue?.playing ||
        (a.seekVersion !== undefined && a.seekVersion !== (m.cue.seekVersion ?? 0)))) return m
      let lineup = k.songs
      // A library selection uses the same turn transition and permission check as Next.
      if (a.action === 'next' && a.selection !== undefined) {
        const selection = a.selection as Song | null
        if (!selection || selection.library !== true || !validSong(selection)) return m
        const selected: Song = { id: selection.id, title: selection.title, artist: selection.artist,
          library: true, hasArtwork: selection.hasArtwork === true ? true : undefined }
        lineup = [selected, ...k.songs.filter(item => item.id !== selected.id)]
      }
      const [song, ...songs] = lineup
      const next = seat(k, k.current && k.waiting.length ? k.waiting : seats)
      return { ...m, lyrics: undefined, karaoke: { ...next, songs, current: song ?? null, turn: k.turn + 1, root: 0, loadingTrack: song ? true : undefined },
        cue: song ? { kind: song.library ? 'library' : 'audio', id: song.id, at: now, position: 0, playing: false } : null }
    }
    case 'transport':
      if (!controller || !m.cue || k.loadingTrack || (a.playing === true && !k.singers.length) ||
          a.turn !== k.turn || typeof a.position !== 'number' || !Number.isFinite(a.position) ||
          a.position < 0 || a.position > 864000 || typeof a.playing !== 'boolean') return m
      return { ...m,
        cue: { ...m.cue, at: now, position: a.position, playing: a.playing,
          seekVersion: (m.cue.seekVersion ?? 0) + (a.seek === true ? 1 : 0) } }
    default: return m
  }
}
