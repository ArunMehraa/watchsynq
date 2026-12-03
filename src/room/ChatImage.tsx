import { ProgressiveImage } from '../ProgressiveImage'
import { LoadingStatus } from '../LoadingView'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { Clock, ImagePlus, ListChecks, Plus, X } from 'lucide-react'
import { RoomMenu } from './RoomMenu'
import type { ChatMessage } from '../lib/supabase'
import { chatImageTypes } from './roomChatCrypto'
import type { RoomChat } from './useRoomChat'

export function ChatKeyNotice({ chat }: { chat: RoomChat }) {
  if (chat.ready && !chat.keyUpdated) return null
  return <div className="chat-key-notice" role="status">
    {chat.ready ? 'Chat encryption key updated.' : chat.status}
  </div>
}

export function ChatImagePicker({ image, busy, change, reportError, createPoll, timestamp }: {
  timestamp?: { attached: boolean; toggle: () => void }
  createPoll?: () => void
  image: File | null; busy: boolean; change: (file: File | null) => void; reportError: (error: string) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return <div className="chat-image-picker">
    <input type="file" ref={input} hidden accept={[...chatImageTypes, '.heic', '.heif'].join(',')}
      aria-label="Choose chat image" onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (!file) return
        if (!file.size || (!chatImageTypes.has(file.type) && !/\.(heic|heif|jpg|jpeg|png|webp|gif|avif)$/i.test(file.name))) {
          reportError('Choose a photo that can be opened on this device.')
          return
        }
        change(file)
        reportError('')
      }} />
    {(createPoll || timestamp) && <RoomMenu label="Add to chat" className="chat-add-menu" content={close => <>
      <button type="button" disabled={busy} onClick={() => { close(); input.current?.click() }}>
        <ImagePlus size={16} aria-hidden="true" /> Attach image
      </button>
      {timestamp && <button type="button" aria-pressed={timestamp.attached} disabled={busy} onClick={() => { close(); timestamp.toggle() }}>
        <Clock size={16} aria-hidden="true" /> {timestamp.attached ? 'Remove timestamp' : 'Attach timestamp'}
      </button>}
      {createPoll && <button type="button" disabled={busy} onClick={() => { close(); createPoll() }}>
        <ListChecks size={16} aria-hidden="true" /> Create poll
      </button>}
    </>}>
      <Plus size={18} aria-hidden="true" />
    </RoomMenu>}
    {image ? <>
      <span title={image.name}>{image.name}</span>
      <button type="button" className="icon-button" disabled={busy} aria-label="Remove image" onClick={() => change(null)}>
        <X size={16} aria-hidden="true" />
      </button>
    </> : !createPoll && !timestamp && <button type="button" className="icon-button" disabled={busy} aria-label="Attach image" title="Attach image"
      onClick={() => input.current?.click()}><ImagePlus size={16} aria-hidden="true" /></button>}
  </div>
}

export function ChatImage({ message, openImage, preview }: { preview?: boolean; message: ChatMessage; openImage: RoomChat['openImage'] }) {
  const viewer = useRef<HTMLDialogElement>(null)
  const pending = useRef<AbortController | null>(null)
  const [src, setSrc] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  useEffect(() => () => {
    pending.current?.abort()
    pending.current = null
  }, [])
  useEffect(() => () => { if (src) URL.revokeObjectURL(src) }, [src])

  async function load() {
    if (src || pending.current) return
    const request = new AbortController()
    pending.current = request
    setBusy(true)
    setError(false)
    const timeout = window.setTimeout(() => request.abort(), 20_000)
    try {
      const blob = await openImage(message, request.signal)
      if (pending.current !== request) return
      if (!blob || request.signal.aborted) throw new Error('Photo could not be opened')
      setSrc(URL.createObjectURL(blob))
    } catch {
      if (pending.current === request) setError(true)
    } finally {
      window.clearTimeout(timeout)
      if (pending.current === request) {
        pending.current = null
        setBusy(false)
      }
    }
  }

  const previewButton = useRef<HTMLButtonElement>(null)
  const loadPreview = useEffectEvent(load)
  useEffect(() => {
    const el = previewButton.current
    if (!preview || !el) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { observer.disconnect(); void loadPreview() }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [preview, message.id])

  function show() {
    const dialog = viewer.current
    if (!dialog || dialog.open) return
    dialog.showModal()
    void load()
  }

  function stopLoading() {
    if (viewer.current?.open || !pending.current) return
    const request = pending.current
    pending.current = null
    request.abort()
    setBusy(false)
  }

  function imageFailed() { setSrc(''); setError(true) }

  return <>
    <button ref={previewButton} type="button" className={src ? 'chat-photo-preview' : 'button button-outline'}
      aria-label={src ? 'Expand photo' : 'View photo'} aria-haspopup="dialog" onClick={show}>
      {src ? <ProgressiveImage className="chat-image" src={src} alt="" onError={imageFailed} /> : <><ImagePlus size={14} aria-hidden="true" /> View photo</>}
    </button>
    <dialog ref={viewer} className="chat-photo-viewer" aria-label="Chat photo" onClose={stopLoading}>
      <button type="button" className="icon-button chat-photo-close" aria-label="Close photo" onClick={() => viewer.current?.close()}>
        <X size={23} aria-hidden="true" />
      </button>
      <div className="chat-photo-stage" onClick={event => { if (event.target === event.currentTarget) viewer.current?.close() }}>
        {src ? <ProgressiveImage src={src} alt="Photo attached to the chat message" onError={imageFailed} />
          : error ? <div className="chat-photo-status"><p role="status">Couldn’t open the photo.</p>
            <button type="button" className="button button-outline" onClick={() => void load()}>Retry</button></div>
            : busy && <LoadingStatus panel>Loading photo…</LoadingStatus>}
      </div>
    </dialog>
  </>
}
