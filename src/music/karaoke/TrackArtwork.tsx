import { ProgressiveImage } from '../../ProgressiveImage'
import { useEffect, useState } from 'react'
import { Music2 } from 'lucide-react'
import { cloudReadObject } from '../lib/cloud'

export function TrackArtwork({ id, available }: { id: string; available?: boolean }) {
  const [art, setArt] = useState<{ id: string; url: string }>()
  useEffect(() => {
    if (!available) return
    const request = new AbortController()
    let url: string | undefined
    void cloudReadObject('artwork/' + id, request.signal, 'karaoke').then(blob => {
      if (request.signal.aborted) return
      url = URL.createObjectURL(blob)
      setArt({ id, url })
    }).catch(() => { /* Tracks without readable cover art use the music icon. */ })
    return () => {
      request.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [id, available])
  return <span className="music-player-art" aria-hidden="true">
    {available && art?.id === id ? <ProgressiveImage src={art.url} alt="" /> : <Music2 size={18} />}
  </span>
}
