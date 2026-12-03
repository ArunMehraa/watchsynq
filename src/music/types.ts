export type Track = {
  ownerId?: string
  id: string
  name: string
  title: string
  artist: string
  album: string
  duration: number
  size: number
  format: string
  sampleRate?: number
  bitDepth?: number
  releaseDate?: string
  isrc?: string
  importedAt: number
  hasArtwork: boolean
}

export type Playlist = {
  id: string
  name: string
  trackIds: string[]
  createdAt: number
}

export type RepeatMode = 'off' | 'all' | 'one'
export type Page = 'listen-together' | 'hub' | 'hub-search' | 'connections' | 'universal-library' | 'track-detail' | 'music' | 'visualizer' | 'settings' | 'enhancer' | 'spatial' | 'equalizer' | 'sound'
