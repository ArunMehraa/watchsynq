import { useState } from 'react'
import { FileUp, Link2 } from 'lucide-react'
import { songCredits, type LyricsQuery } from './lyrics'
import type { Track } from '../types'
import { KaraokeLibrary } from './KaraokeLibrary'
import { backingTrackUrl, type Song } from './stage'

function librarySong(track: Track): Song {
  const artist = track.artist === 'Unknown artist' ? '' : track.artist.trim()
  const fileTitle = track.name.replace(/\.[^.]+$/, '').replace(/_+/g, ' ')
  const credits = !artist && track.title === fileTitle ? songCredits(fileTitle) : { title: track.title, artist }
  return { id: track.id, library: true, title: (credits.title || track.title).trim().slice(0, 160), artist: credits.artist?.trim().slice(0, 160),
    hasArtwork: track.hasArtwork ? true : undefined }
}

export function KaraokeSongs({ phone, active, host, online, songs, add, start, singNow, currentId }: {
  phone: boolean
  active: boolean
  host: boolean
  online: boolean
  currentId?: string
  singNow?: (song: Song) => Promise<void>
  start?: () => Promise<void>
  songs: Song[]
  add: (id: string, credits: LyricsQuery, source: { audioUrl: string } | { library: true; hasArtwork?: true }) => Promise<string | null>
}) {
  const [source, setSource] = useState<'library' | 'link'>('library')
  const [linkUrl, setLinkUrl] = useState('')
  const [saving, setSaving] = useState(false)
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>()
  const showingLink = host && source === 'link'

  return <div className="karaoke-song-picker">
    <div className="karaoke-picker-heading"><div><h3>Add songs</h3><p>Choose a backing track for the room.</p></div>
      {start && <button className="karaoke-primary" disabled={!online} onClick={() => void start()}>Start queued song</button>}</div>
    {host && (!phone || showingLink) && <div className="karaoke-source-options room-tabs" role="group" aria-label="Backing track source">
      <button type="button" aria-pressed={!showingLink} onClick={() => setSource('library')}><FileUp size={16} aria-hidden="true" /> Library &amp; upload</button>
      <button type="button" aria-pressed={showingLink} onClick={() => setSource('link')}><Link2 size={16} aria-hidden="true" /> Audio link</button>
    </div>}
    <div hidden={showingLink}>
      <KaraokeLibrary phone={phone} openLink={host ? url => { setLinkUrl(url); setSource('link') } : undefined} active={active && !showingLink} online={online} currentId={currentId} singNow={singNow && (track => singNow(librarySong(track)))} queued={songs.map(song => song.id)} add={track => {
        const song = librarySong(track)
        return add(song.id, { title: song.title, artist: song.artist ?? '' }, { library: true, hasArtwork: song.hasArtwork })
      }} />
    </div>
    {showingLink && <form className="karaoke-link-form" onSubmit={async event => {
      event.preventDefault()
      if (saving || !online) return
      const form = event.currentTarget
      const fields = new FormData(form)
      const title = String(fields.get('title')).trim()
      const artist = String(fields.get('artist')).trim()
      const audioUrl = backingTrackUrl(String(fields.get('url')).trim())
      if (!audioUrl || !title) {
        setFeedback({ error: true, text: 'Enter a song title and a direct HTTPS audio file link.' })
        return
      }
      if (songs.some(song => song.audioUrl === audioUrl)) {
        setFeedback({ error: true, text: 'This link is already in the queue.' })
        return
      }
      setSaving(true)
      setFeedback(undefined)
      try {
        const error = await add(crypto.randomUUID(), { title, artist }, { audioUrl })
        setFeedback({ error: Boolean(error), text: error || 'Added to the song queue.' })
        if (!error) form.reset()
      } catch {
        setFeedback({ error: true, text: 'Could not add this song. Try again.' })
      } finally { setSaving(false) }
    }}>
      <h4>Cue a backing track by link.</h4>
      <label>Song title<input name="title" required maxLength={160} disabled={saving} /></label>
      <label>Artist <small>Optional</small><input name="artist" maxLength={160} disabled={saving} /></label>
      <label>Public audio file URL<input defaultValue={linkUrl} name="url" type="url" placeholder="https://example.com/backing.mp3" required maxLength={512} disabled={saving} /></label>
      <button type="submit" className="karaoke-primary" disabled={!online || saving || songs.length >= 20}>{saving ? 'Adding…' : 'Add to queue'}</button>
      {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    </form>}
  </div>
}
