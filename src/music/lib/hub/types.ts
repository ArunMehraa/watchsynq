export type HubProvider = 'local' | 'spotify' | 'youtube' | 'youtube-music' | 'amazon'
export type HubKind = 'song' | 'artist' | 'album' | 'playlist'
export type HubItem = {
  key: string
  provider: HubProvider
  kind: HubKind
  id: string
  title: string
  artist: string
  album?: string
  artwork?: string
  duration?: number
  releaseDate?: string
  releaseLabel?: string
  version?: 'original' | 'remaster' | 'live' | 'cover' | 'unknown'
  isrc?: string
  url?: string
  playable: boolean
}

export type HubCollection = { id: string; name: string; itemKeys: string[]; createdAt: number }
export type HubSaved = { key: string; provider: HubProvider; kind: HubKind; id: string; title: string; artist: string; album?: string; artwork?: string; url?: string; savedAt: number }
export type HubRecent = { key: string; provider: HubProvider; kind: HubKind; id: string; title: string; artist: string; url?: string; discoveredAt: number }

export function hubKey(provider: HubProvider, kind: HubKind, id: string): string { return `${provider}:${kind}:${id}` }
