import { cloudAccount } from '../cloud'
import { putHubRecent } from '../db'
import { hubKey } from './types'

export type YouTubeReference = { id: string; title: string; artist?: string; artwork?: string }

function reference(item: YouTubeReference) {
  if (!/^[a-zA-Z0-9_-]{11}$/.test(item.id)) throw new Error('Invalid YouTube video ID.')
  return { key: hubKey('youtube', 'song', item.id), provider: 'youtube' as const, kind: 'song' as const, id: item.id, title: item.title || 'YouTube video', artist: item.artist || 'YouTube', url: `https://www.youtube.com/watch?v=${item.id}` }
}

export async function recordPlayedYouTube(item: YouTubeReference): Promise<void> {
  if (cloudAccount()) await putHubRecent({ ...reference(item), discoveredAt: Date.now() })
}
