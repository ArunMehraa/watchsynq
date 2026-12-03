import type { Track } from '../types'

const SUPPORTED = /\.(mp3|wav|wave|flac|aac|m4a|mp4|ogg|oga|opus|webm|aif|aiff)$/i

export function acceptsAudio(file: File): boolean {
  return file.type.startsWith('audio/') || SUPPORTED.test(file.name)
}

export async function readTrack(file: File): Promise<{ track: Track; artwork?: Blob }> {
  const fallbackTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ')
  const track: Track = {
    id: crypto.randomUUID(),
    name: file.name,
    title: fallbackTitle,
    artist: 'Unknown artist',
    album: 'Unknown album',
    duration: 0,
    size: file.size,
    format: file.name.split('.').pop()?.toUpperCase() || 'AUDIO',
    importedAt: Date.now(),
    hasArtwork: false,
  }
  try {
    const { parseBlob } = await import('music-metadata')
    const metadata = await parseBlob(file, { skipCovers: false, duration: true })
    track.title = metadata.common.title?.trim() || fallbackTitle
    track.artist = metadata.common.artist?.trim() || 'Unknown artist'
    track.album = metadata.common.album?.trim() || 'Unknown album'
    track.duration = metadata.format.duration || 0
    track.sampleRate = metadata.format.sampleRate || undefined
    track.bitDepth = metadata.format.bitsPerSample || undefined
    track.releaseDate = metadata.common.date || (metadata.common.year ? String(metadata.common.year) : undefined)
    track.isrc = metadata.common.isrc?.[0]
    const picture = metadata.common.picture?.[0]
    if (picture) {
      const artwork = new Blob([Uint8Array.from(picture.data)], { type: picture.format })
      track.hasArtwork = true
      return { track, artwork }
    }
  } catch {
    // A browser can still play a file when its tags are missing or unsupported.
  }
  return { track }
}
