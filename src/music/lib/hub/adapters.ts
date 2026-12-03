import type { Track, Playlist } from '../../types'
import { spotifyApi, spotifySignedIn } from '../spotify'
import { searchPublicYouTube } from '../../../room/videoMetadata'
import { hubKey, type HubItem, type HubKind } from './types'

type SpotifyArtist = { id: string; name: string; uri: string; external_urls?: { spotify?: string }; images?: { url: string }[] }
type SpotifyAlbum = { id: string; name: string; uri: string; artists: SpotifyArtist[]; images?: { url: string }[]; release_date?: string; external_urls?: { spotify?: string } }
type SpotifyTrack = { id: string; name: string; uri: string; artists: SpotifyArtist[]; album: SpotifyAlbum; duration_ms?: number; external_ids?: { isrc?: string }; external_urls?: { spotify?: string } }
type SpotifyPlaylist = { id: string; name: string; uri: string; images?: { url: string }[]; external_urls?: { spotify?: string }; owner?: { display_name?: string } }
type SpotifySearch = { tracks?: { items: SpotifyTrack[] }; artists?: { items: SpotifyArtist[] }; albums?: { items: SpotifyAlbum[] }; playlists?: { items: (SpotifyPlaylist | null)[] } }
export type ProviderLibrary = { tracks: HubItem[]; albums: HubItem[]; artists: HubItem[]; playlists: HubItem[] }

export function versionOf(title: string): HubItem['version'] {
  if (/\b(live|concert|acoustic session)\b/i.test(title)) return 'live'
  if (/\b(remaster(?:ed)?|anniversary edition)\b/i.test(title)) return 'remaster'
  if (/\b(cover|tribute)\b/i.test(title)) return 'cover'
  return 'original'
}

export function localItems(tracks: Track[], playlists: Playlist[], query = ''): HubItem[] {
  const term = query.trim().toLocaleLowerCase()
  const songs: HubItem[] = tracks.filter(track => !term || `${track.title} ${track.artist} ${track.album}`.toLocaleLowerCase().includes(term)).map(track => ({ key: hubKey('local', 'song', track.id), provider: 'local', kind: 'song', id: track.id, title: track.title, artist: track.artist, album: track.album, duration: track.duration, releaseDate: track.releaseDate, releaseLabel: track.releaseDate ? 'Release' : undefined, isrc: track.isrc, version: versionOf(track.title), playable: true }))
  const artists = new Map<string, HubItem>()
  const albums = new Map<string, HubItem>()
  for (const track of tracks) {
    if (track.artist !== 'Unknown artist' && (!term || track.artist.toLocaleLowerCase().includes(term))) artists.set(track.artist.toLocaleLowerCase(), { key: hubKey('local', 'artist', track.artist), provider: 'local', kind: 'artist', id: track.artist, title: track.artist, artist: track.artist, playable: false })
    if (track.album !== 'Unknown album' && (!term || `${track.album} ${track.artist}`.toLocaleLowerCase().includes(term))) albums.set(`${track.album}:${track.artist}`.toLocaleLowerCase(), { key: hubKey('local', 'album', `${track.album}:${track.artist}`), provider: 'local', kind: 'album', id: `${track.album}:${track.artist}`, title: track.album, artist: track.artist, playable: false })
  }
  const lists = playlists.filter(list => !term || list.name.toLocaleLowerCase().includes(term)).map(list => ({ key: hubKey('local', 'playlist', list.id), provider: 'local' as const, kind: 'playlist' as const, id: list.id, title: list.name, artist: 'Your local playlist', playable: false }))
  return [...songs, ...artists.values(), ...albums.values(), ...lists]
}

export async function searchSpotify(query: string, kinds: HubKind[]): Promise<HubItem[]> {
  if (!spotifySignedIn()) return []
  const types = [...new Set(kinds.map(kind => kind === 'song' ? 'track' : kind))]
  if (!types.length) return []
  const result = await spotifyApi<SpotifySearch>(`/search?${new URLSearchParams({ q: query, type: types.join(','), limit: '10' })}`)
  return [
    ...(result.tracks?.items || []).map(track => ({ key: hubKey('spotify', 'song', track.id), provider: 'spotify' as const, kind: 'song' as const, id: track.id, title: track.name, artist: track.artists.map(artist => artist.name).join(', '), album: track.album?.name, artwork: track.album?.images?.[0]?.url, duration: track.duration_ms ? track.duration_ms / 1000 : undefined, releaseDate: track.album?.release_date, releaseLabel: 'Release', isrc: track.external_ids?.isrc, version: versionOf(track.name), url: track.external_urls?.spotify || `https://open.spotify.com/track/${track.id}`, playable: true })),
    ...(result.artists?.items || []).map(artist => ({ key: hubKey('spotify', 'artist', artist.id), provider: 'spotify' as const, kind: 'artist' as const, id: artist.id, title: artist.name, artist: artist.name, artwork: artist.images?.[0]?.url, url: artist.external_urls?.spotify || `https://open.spotify.com/artist/${artist.id}`, playable: false })),
    ...(result.albums?.items || []).map(album => ({ key: hubKey('spotify', 'album', album.id), provider: 'spotify' as const, kind: 'album' as const, id: album.id, title: album.name, artist: album.artists.map(artist => artist.name).join(', '), artwork: album.images?.[0]?.url, releaseDate: album.release_date, releaseLabel: 'Release', url: album.external_urls?.spotify || `https://open.spotify.com/album/${album.id}`, playable: false })),
    ...(result.playlists?.items || []).filter((item): item is SpotifyPlaylist => !!item).map(list => ({ key: hubKey('spotify', 'playlist', list.id), provider: 'spotify' as const, kind: 'playlist' as const, id: list.id, title: list.name, artist: list.owner?.display_name || 'Spotify playlist', artwork: list.images?.[0]?.url, url: list.external_urls?.spotify || `https://open.spotify.com/playlist/${list.id}`, playable: false })),
  ]
}

export async function searchYouTube(roomId: string, query: string, kinds: HubKind[]): Promise<HubItem[]> {
  if (!kinds.includes('song') || query.length < 2 || query.length > 120) return []
  const data = await searchPublicYouTube(roomId, query)
  return data.results.map(({ id, title, channel }) => ({
    key: hubKey('youtube', 'song', id), provider: 'youtube', kind: 'song', id,
    title, artist: channel || 'YouTube', artwork: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
    version: versionOf(title), url: `https://www.youtube.com/watch?v=${id}`, playable: true,
  }))
}

export async function newSpotifyAlbums(): Promise<HubItem[]> {
  if (!spotifySignedIn()) return []
  const result = await spotifyApi<SpotifySearch>(`/search?${new URLSearchParams({ q: 'tag:new', type: 'album', limit: '10' })}`)
  return (result.albums?.items || []).map(album => ({ key: hubKey('spotify', 'album', album.id), provider: 'spotify', kind: 'album', id: album.id, title: album.name, artist: album.artists.map(artist => artist.name).join(', '), artwork: album.images?.[0]?.url, releaseDate: album.release_date, releaseLabel: 'Release', url: album.external_urls?.spotify || `https://open.spotify.com/album/${album.id}`, playable: false }))
}

export async function spotifyAccount(): Promise<{ name: string; image?: string } | null> {
  if (!spotifySignedIn()) return null
  const profile = await spotifyApi<{ display_name?: string; id: string; images?: { url: string }[] }>('/me')
  return { name: profile.display_name || profile.id, image: profile.images?.[0]?.url }
}

export async function spotifyLibrary(): Promise<ProviderLibrary> {
  if (!spotifySignedIn()) return { tracks: [], albums: [], artists: [], playlists: [] }
  const [tracks, albums, artists, playlists] = await Promise.all([
    spotifyApi<{ items: { track: SpotifyTrack }[] }>('/me/tracks?limit=20'),
    spotifyApi<{ items: { album: SpotifyAlbum }[] }>('/me/albums?limit=20'),
    spotifyApi<{ artists: { items: SpotifyArtist[] } }>('/me/following?type=artist&limit=20'),
    spotifyApi<{ items: SpotifyPlaylist[] }>('/me/playlists?limit=20'),
  ])
  return {
    tracks: tracks.items.filter(item => item.track).map(({ track }) => ({ key: hubKey('spotify', 'song', track.id), provider: 'spotify', kind: 'song', id: track.id, title: track.name, artist: track.artists.map(artist => artist.name).join(', '), album: track.album?.name, artwork: track.album?.images?.[0]?.url, duration: track.duration_ms ? track.duration_ms / 1000 : undefined, releaseDate: track.album?.release_date, releaseLabel: 'Release', version: versionOf(track.name), isrc: track.external_ids?.isrc, url: track.external_urls?.spotify || `https://open.spotify.com/track/${track.id}`, playable: true })),
    albums: albums.items.filter(item => item.album).map(({ album }) => ({ key: hubKey('spotify', 'album', album.id), provider: 'spotify', kind: 'album', id: album.id, title: album.name, artist: album.artists.map(artist => artist.name).join(', '), artwork: album.images?.[0]?.url, releaseDate: album.release_date, releaseLabel: 'Release', url: album.external_urls?.spotify || `https://open.spotify.com/album/${album.id}`, playable: false })),
    artists: artists.artists.items.map(artist => ({ key: hubKey('spotify', 'artist', artist.id), provider: 'spotify', kind: 'artist', id: artist.id, title: artist.name, artist: artist.name, artwork: artist.images?.[0]?.url, url: artist.external_urls?.spotify || `https://open.spotify.com/artist/${artist.id}`, playable: false })),
    playlists: playlists.items.filter(Boolean).map(list => ({ key: hubKey('spotify', 'playlist', list.id), provider: 'spotify', kind: 'playlist', id: list.id, title: list.name, artist: list.owner?.display_name || 'Spotify playlist', artwork: list.images?.[0]?.url, url: list.external_urls?.spotify || `https://open.spotify.com/playlist/${list.id}`, playable: false })),
  }
}
