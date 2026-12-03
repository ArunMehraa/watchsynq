import { DialogFrame } from '../../room/DialogFrame'
import { LoadingStatus } from '../../LoadingView'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { FileUp, FolderOpen, Plus, X } from 'lucide-react'
import { cloudLoadTracks, cloudSaveTrack, finishCloudSignIn } from '../lib/cloud'
import { acceptsAudio, readTrack } from '../lib/metadata'
import { TrackArtwork } from './TrackArtwork'
import type { Track } from '../types'

export function KaraokeLibrary({ phone, openLink, active, online, queued, add, currentId, singNow }: {
  phone: boolean
  openLink?: (url: string) => void
  active: boolean
  online: boolean
  currentId?: string
  singNow?: (track: Track) => Promise<void>
  queued: string[]
  add: (track: Track) => Promise<string | null>
}) {
  const [importOpen, setImportOpen] = useState(false)
  const [tracks, setTracks] = useState<Track[]>([])
  const [loaded, setLoaded] = useState(false)
  const [retry, setRetry] = useState(0)
  const [loadError, setLoadError] = useState('')
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>()
  const [files, setFiles] = useState<File[]>([])
  const [uploading, setUploading] = useState(false)
  const [completed, setCompleted] = useState(0)
  const [adding, setAdding] = useState<string>()
  const [query, setQuery] = useState('')
  const [visible, setVisible] = useState(12)
  const fileInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!active || loaded) return
    const abort = new AbortController()
    setLoadError('')
    void cloudLoadTracks(abort.signal, 'karaoke').then(result => {
      if (abort.signal.aborted) return
      setTracks(current => [...current, ...result.filter(track => !current.some(item => item.id === track.id))])
      setLoaded(true)
    }).catch(() => {
      if (!abort.signal.aborted) setLoadError('Could not load the Karaoke library.')
    })
    return () => abort.abort()
  }, [active, loaded, retry])

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!files.length || uploading) return
    setCompleted(0)
    setUploading(true)
    setFeedback(undefined)
    try {
      await finishCloudSignIn()
      const failed: File[] = []
      let failure = ''
      for (const file of files) {
        try {
          const { track, artwork } = await readTrack(file)
          await cloudSaveTrack(track, file, artwork, 'karaoke')
          setTracks(current => [track, ...current.filter(item => item.id !== track.id)])
        } catch (error) {
          failed.push(file)
          failure = error instanceof Error ? error.message : 'Could not upload this song.'
        } finally { setCompleted(count => count + 1) }
      }
      const saved = files.length - failed.length
      setFiles(failed)
      setQuery('')
      setVisible(12)
      const result = `Saved ${saved} ${saved === 1 ? 'song' : 'songs'} to the Karaoke library.`
      setFeedback({ error: Boolean(failed.length), text: failed.length ? `${result} ${failed.length} failed. ${failure}` : result })
    } catch (error) {
      setFeedback({ error: true, text: error instanceof Error ? error.message : 'Could not upload this song.' })
    } finally {
      setUploading(false)
    }
  }

  function selectFiles(files: FileList | null) {
    const selected = Array.from(files ?? []).filter(file => file.size > 0 && acceptsAudio(file))
    setFiles(selected)
    setFeedback(selected.length ? undefined : { error: true, text: 'Choose audio files such as MP3, WAV, FLAC, or M4A.' })
  }

  const search = query.trim().toLocaleLowerCase()
  const matches = tracks.filter(track => `${track.title} ${track.artist}`.toLocaleLowerCase().includes(search))

  const uploadForm = (
    <form className={phone ? "karaoke-library-upload modal" : "karaoke-library-upload"} onSubmit={upload}>
      <span className="karaoke-upload-title"><FileUp size={19} aria-hidden="true" /> Upload songs</span>
      {phone && <button className="karaoke-close-import" type="button" onClick={() => setImportOpen(false)} aria-label="Close upload options"><X size={18} /></button>}
      <div className="karaoke-drop"><p>Drop audio files here</p><small>MP3, WAV, FLAC or M4A</small></div>
      <button type="button" disabled={uploading} onClick={() => fileInput.current?.click()}>Choose files</button>
      <input hidden ref={fileInput} type="file" accept="audio/*,.flac,.m4a,.aac,.aif,.aiff,.opus" multiple disabled={uploading}
          onChange={event => { selectFiles(event.currentTarget.files); event.currentTarget.value = '' }} />
      {'webkitdirectory' in HTMLInputElement.prototype && <div className="karaoke-actions">
        <input ref={folderInput} type="file" hidden multiple {...{ webkitdirectory: '' }}
          onChange={event => { selectFiles(event.currentTarget.files); event.currentTarget.value = '' }} />
        <button type="button" disabled={uploading} onClick={() => folderInput.current?.click()}><FolderOpen size={16} aria-hidden="true" /> Choose folder</button>
      </div>}
      {phone && openLink && <button type="button" disabled={uploading} onClick={() => { setImportOpen(false); openLink('') }}>Audio link</button>}
      {files.length > 0 && <ul className="karaoke-staged-files">{files.map((file, index) => <li key={index}><span>{file.name}</span>
        <button type="button" disabled={uploading} aria-label={'Remove ' + file.name} onClick={() => setFiles(previous => previous.filter((_, i) => i !== index))}><X size={13} /></button></li>)}</ul>}
      <p>Uploads are saved in the shared Karaoke library and available to all signed-in listeners.</p>
      <button className="karaoke-primary" type="submit" disabled={!files.length || uploading}> {uploading ? (phone ? `Uploading · ${Math.round(completed / Math.max(files.length, 1) * 100)}%` : 'Uploading…') : 'Save to library'}</button>
      {uploading && <div className="karaoke-upload-progress" role="status"><progress aria-label="Processed audio files" value={completed} max={files.length || 1} />
        {completed} of {files.length} files processed</div>}
      {phone && feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    </form>
  )

  return <div className="karaoke-library" onDragOver={event => {
    if (event.dataTransfer.types.includes('Files')) event.preventDefault()
  }} onDrop={event => {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    if (!uploading) selectFiles(event.dataTransfer.files)
  }}>
    {phone ? <>
      <div className="karaoke-song-search"><input aria-label="Search saved songs" type="search" value={query}
        placeholder={openLink ? 'Search songs or paste link…' : 'Search saved songs…'} onChange={event => {
          const value = event.target.value
          if (openLink && /^https:\/\/[^/\s]+\//i.test(value.trim())) openLink(value.trim())
          else { setQuery(value); setVisible(12) }
        }} /><button className="karaoke-primary" onClick={() => setImportOpen(true)}>+ Upload</button></div>
      {active && importOpen && <DialogFrame mobileSheet label="Import backing tracks" close={() => setImportOpen(false)}>{uploadForm}</DialogFrame>}
    </> : uploadForm}
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    <div className="karaoke-collection">{phone ? <p className="karaoke-library-count">Saved library{loaded && ` · ${tracks.length} ${tracks.length === 1 ? 'song' : 'songs'}`}</p> : <label className="karaoke-library-search">Saved songs {loaded && <small>{tracks.length} tracks</small>}<input type="search" value={query} onChange={event => {
      setQuery(event.target.value)
      setVisible(12)
    }} placeholder="Search title or artist" /></label>}
    {loadError ? <p role="alert">{loadError} <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button></p>
      : !loaded && <LoadingStatus>Loading saved songs…</LoadingStatus>}
    {loaded && !matches.length && <div className="karaoke-library-empty"><h4>{search ? 'No matching songs' : 'Build tonight’s setlist.'}</h4>
      {search ? <button type="button" onClick={() => setQuery('')}>Clear search</button> : <p>Save a backing track to sing it with the room.</p>}</div>}
    {matches.length > 0 && <ul className="karaoke-library-results">
      {matches.slice(0, visible).map(track => <li key={track.id}>
        <TrackArtwork id={track.id} available={track.hasArtwork} />
        <div><strong>{track.title}</strong><small>{track.artist}</small></div>
        {singNow && track.id !== currentId && <button className="karaoke-sing-now" type="button" disabled={!online || Boolean(adding)} onClick={async () => {
          setAdding(track.id)
          try { await singNow(track) } catch {
            setFeedback({ error: true, text: 'Could not start this backing track.' })
          } finally { setAdding(undefined) }
        }}>{phone ? 'Sing' : 'Sing now'}</button>}
        <button type="button" disabled={track.id === currentId || !online || queued.length >= 20 || queued.includes(track.id) || Boolean(adding)}
          aria-label={track.id === currentId ? 'On stage · ' + track.title : queued.includes(track.id) ? `Queued · ${track.title}` : `Add ${track.title} to the queue`}
          onClick={async () => {
            setAdding(track.id)
            try {
              const error = await add(track)
              setFeedback({ error: Boolean(error), text: error || `“${track.title}” sent to the song queue.` })
            } catch {
              setFeedback({ error: true, text: 'Could not queue this song. Try again.' })
            } finally { setAdding(undefined) }
          }}>{(!phone || (track.id !== currentId && !queued.includes(track.id))) && <Plus size={16} aria-hidden="true" />} {track.id === currentId ? 'On stage' : queued.includes(track.id) ? 'Queued' : adding === track.id ? 'Adding…' : phone ? '' : 'Queue'}</button>
      </li>)}
    </ul>}
    {matches.length > visible && <button type="button" onClick={() => setVisible(count => count + 12)}>Show more songs</button>}
    </div>
  </div>
}
