import type { HubItem } from './types'

export type HubMatch = { item: HubItem; confidence: 'strong' | 'possible'; reason: string }

function normal(value: string): string { return value.toLocaleLowerCase().normalize('NFKD').replace(/\p{Diacritic}/gu, '').replace(/[^\p{Letter}\p{Number}]+/gu, ' ').trim().replace(/\s+/g, ' ') }
function baseTitle(value: string): string { return normal(value.replace(/\s*[([](?:remaster(?:ed)?|live|cover|official video|official audio)[^\])]*[)\]]/gi, '')) }

export function findMatches(target: HubItem, candidates: HubItem[]): HubMatch[] {
  if (target.kind !== 'song' || target.provider === 'spotify') return []
  return candidates.flatMap<HubMatch>(item => {
    if (item.key === target.key || item.kind !== 'song' || item.provider === 'spotify' || item.provider === target.provider) return []
    if (target.isrc && item.isrc && target.isrc === item.isrc && target.version === item.version) return [{ item, confidence: 'strong' as const, reason: 'Same ISRC and version' }]
    if (baseTitle(target.title) !== baseTitle(item.title) || target.version !== item.version) return []
    const artist = normal(target.artist)
    const otherArtist = normal(item.artist)
    if (!artist || !otherArtist || artist === 'unknown artist' || otherArtist === 'unknown artist') return []
    if (!(artist === otherArtist || item.title.toLocaleLowerCase().includes(target.artist.toLocaleLowerCase()) || target.title.toLocaleLowerCase().includes(item.artist.toLocaleLowerCase()))) return []
    if (!target.duration || !item.duration || Math.abs(target.duration - item.duration) > 3) return []
    if (target.album && item.album && normal(target.album) !== normal(item.album)) return []
    return [{ item, confidence: 'possible' as const, reason: 'Title, artist, duration and version align. Verify the recording.' }]
  })
}
