import { useModalSurface } from './useModalSurface'
import { dismissDialogBackdrop } from './popupDismissal'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { AudioLines, Bookmark, MessageCircle, Send, SlidersHorizontal, X } from 'lucide-react'
import { formatTime } from './PlaybackScreen'
import type { StageEffects } from './stageEffects'
import { type ChatMessage } from '../lib/supabase'
import type { useWatchTools } from './useWatchTools'
import { ChatImagePicker, ChatKeyNotice } from './ChatImage'
import { ChatLogEntries } from './ChatLogEntries'
import { ChatReplyDraft, replyTarget } from './ChatReply'
import { useChatScroll } from './useChatScroll'
import type { RoomChat } from './useRoomChat'

export function WatchToolsPanel({ tools, host, online, status, source, videoTime, seek, effects, change, close }: {
  tools: ReturnType<typeof useWatchTools>; host: boolean
  status: string
  online: boolean; source: string; videoTime: () => number | null; seek: (seconds: number) => void
  effects: StageEffects; change: (value: StageEffects) => void; close: () => void
}) {
  const [note, setNote] = useState('')
  const [section, setSection] = useState<'Subtitles' | 'Appearance' | 'Bookmarks'>('Subtitles')
  const dialog = useModalSurface()

  const subtitles = useRef<HTMLInputElement>(null)
  const bookmarks = tools.state.bookmarks.filter(item => item.source === source).sort((a, b) => a.time - b.time)
  function addMark(event: FormEvent) {
    event.preventDefault()
    const time = videoTime()
    if (!online || !source || time === null) return
    tools.bookmark(source, time, note)
    setNote('')
  }

  function exportMarkdown() {
    const rows = bookmarks.map(item => `- [${formatTime(item.time)}] ${item.note || 'Bookmark'} — ${item.author}`)
    const url = URL.createObjectURL(new Blob(['# Synq bookmarks\n\n', rows.join('\n'), '\n'], { type: 'text/markdown' }))
    const link = document.createElement('a')
    link.href = url
    link.download = 'synq-bookmarks.md'
    link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return <dialog ref={dialog} className="invite-dialog video-tools-dialog" aria-labelledby="video-tools-title"
    onClick={dismissDialogBackdrop} onCancel={event => { event.preventDefault(); close() }}>
    <button className="icon-button dialog-close" type="button" aria-label="Close video tools" onClick={close}><X size={19} /></button>
    <h2 id="video-tools-title">Video tools</h2>
    <div className="tools-navigation" role="group" aria-label="Video tools sections">
      {([{ label: 'Subtitles', icon: AudioLines }, { label: 'Appearance', icon: SlidersHorizontal }, { label: 'Bookmarks', icon: Bookmark }] as const)
        .map(({ label, icon: Icon }) => <button type="button" className="button button-outline" key={label}
          aria-pressed={section === label} onClick={() => setSection(label)}><Icon size={16} />{label}</button>)}
    </div>
    <div className="tools-panel">
    {!online && section !== 'Appearance' && <p className="chat-key-notice" role="status">{status}</p>}
    {section === 'Bookmarks' && <section aria-label="Bookmarks">
      <form className="tools-actions" onSubmit={addMark}>
        <input aria-label="Bookmark note" placeholder="Optional note" value={note} maxLength={100} onChange={event => setNote(event.target.value)} />
        <button className="button button-outline" disabled={!source || videoTime() === null || !online}>Bookmark</button>
      </form>
      {bookmarks.length > 0 && <>
        <ul className="bookmark-list">{bookmarks.map(item => <li key={item.id}>
          <button className="time-badge" disabled={!host} onClick={() => seek(item.time)}>{formatTime(item.time)}</button>
          <span>{item.note || 'Bookmark'}<small>{item.author}</small></span>
        </li>)}</ul>
        <button className="button button-outline" onClick={exportMarkdown}>Export Markdown</button>
      </>}
      <p>Press <kbd>B</kbd> while watching to add a timestamp.</p>
    </section>}
    {section === 'Subtitles' && <section aria-label="Subtitles">
      {host && <div className="caption-drop" onDragOver={event => event.preventDefault()} onDrop={event => {
        event.preventDefault()
        void tools.loadSubtitles(event.dataTransfer.files[0], source)
      }}>
        <input type="file" hidden ref={subtitles} accept=".srt,.vtt" onChange={event => {
          void tools.loadSubtitles(event.currentTarget.files?.[0], source)
          event.currentTarget.value = ''
        }} />
        <button className="button button-outline" disabled={!source || !online} onClick={() => subtitles.current?.click()}>Choose SRT or VTT</button>
        <p>Or drop a subtitle file here to share it with the room.</p>
        {tools.track && <button className="button button-outline" disabled={!online} onClick={tools.clearSubtitles}>Clear shared subtitles</button>}
      </div>}
      {tools.subtitleError && <p className="notice" role="alert">{tools.subtitleError}</p>}
      <label><input type="checkbox" checked={effects.captions} onChange={event => change({ ...effects, captions: event.target.checked })} /> Show shared subtitles</label>
      <label>Font size <input type="range" min={14} max={36} value={effects.captionSize} onChange={event => change({ ...effects, captionSize: Number(event.target.value) })} /></label>
      <div className="tools-actions" aria-label="Subtitle timing">
        <button className="button button-outline" onClick={() => change({ ...effects, captionOffset: Math.max(-10, effects.captionOffset - 0.5) })}>−0.5s</button>
        <output>{effects.captionOffset.toFixed(1)}s</output>
        <button className="button button-outline" onClick={() => change({ ...effects, captionOffset: Math.min(10, effects.captionOffset + 0.5) })}>+0.5s</button>
      </div>
    </section>}
    {section === 'Appearance' && <section aria-label="Video appearance">
      {(['brightness', 'contrast', 'sharpness'] as const).map(name => <label className="filter-control" key={name}>
        {name}
        <input type="range" min={name === 'sharpness' ? 0 : 60} max={name === 'sharpness' ? 100 : 160}
          value={effects[name]} onChange={event => change({ ...effects, [name]: Number(event.target.value) })} />
      </label>)}
      <label><input type="checkbox" checked={effects.oled} onChange={event => change({ ...effects, oled: event.target.checked })} /> OLED black</label>
      <label><input type="checkbox" checked={effects.ambient} onChange={event => change({ ...effects, ambient: event.target.checked })} /> Ambient theater lighting</label>
    </section>}
    </div>
  </dialog>
}

export function RoomPollForm({ tools, online, status, close }: {
  tools: ReturnType<typeof useWatchTools>; online: boolean; status: string; close: () => void
}) {
  const [question, setQuestion] = useState('')
  const [answers, setAnswers] = useState('')
  const [launching, setLaunching] = useState(false)
  const [error, setError] = useState('')
  const active = Boolean(tools.state.poll && tools.clock < tools.state.poll.closesAt)
  return <form className="poll-form room-poll-form" onSubmit={async event => {
    event.preventDefault()
    if (launching || !online || active) return
    setLaunching(true)
    setError('')
    const problem = await tools.launch(question, answers.split('\n'))
    setLaunching(false)
    if (problem) setError(problem)
    else close()
  }}>
    <label htmlFor="room-poll-question">15-second room poll</label>
    <input id="room-poll-question" placeholder="Poll question" required maxLength={120} value={question}
      onChange={event => setQuestion(event.target.value)} />
    <textarea aria-label="Poll options" placeholder="2–4 options, one per line" rows={3} required maxLength={243}
      value={answers} onChange={event => setAnswers(event.target.value)} />
    {error && <p className="notice" role="alert">{error}</p>}
    {!online && <p className="chat-key-notice" role="status">{status}</p>}
    {online && active && <p className="notice" role="status">Wait for the current poll to close.</p>}
    <button className="button button-primary" disabled={!online || active || launching}>
      {launching ? 'Launching…' : 'Launch poll'}
    </button>
  </form>
}

export function MiniChat({ messages, userId, chatAccess, reactionPicker, label = 'Mini-player chat' }: {
  messages: ChatMessage[]; userId: string; chatAccess: RoomChat; reactionPicker?: React.ReactNode; label?: string
}) {
  const [draft, setDraft] = useState('')
  const [replyId, setReplyId] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const recent = useMemo(() => messages.slice(-40), [messages])
  const visible = useMemo(() => recent.filter(message => !message.locked), [recent])
  const replying = replyTarget(visible, replyId)
  const chat = useChatScroll(visible)
  const [image, setImage] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const request = useRef<{ id: string; body: string; image: File | null; replyTo?: string } | null>(null)
  useEffect(() => {
    if (!replying && replyId) setReplyId(undefined)
  }, [replying, replyId])
  async function send(event: FormEvent) {
    event.preventDefault()
    const body = draft.trim()
    if ((!body && !image) || busy) return
    const replyTo = replying?.id
    if (request.current?.body !== body || request.current.image !== image || request.current.replyTo !== replyTo) {
      request.current = { id: crypto.randomUUID(), body, image, replyTo }
    }
    setBusy(true)
    setError('')
    try {
      await chatAccess.send({ id: request.current.id, body, image: request.current.image, videoId: null, videoTime: null, replyTo })
      request.current = null
      setDraft(current => current.trim() === body ? '' : current)
      setReplyId(undefined)
      chat.latest()
      setImage(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not send. Try again.')
    } finally { setBusy(false) }
  }
  return <section className="mini-chat" aria-label={label}>
    <div className="chat-log-pane">
      <div role="log" ref={chat.viewport} onScroll={chat.onScroll} aria-label="Room messages">
        <div className="chat-log-content" ref={chat.content}>
          {!messages.length && <p className="mini-chat-empty"><MessageCircle size={19} aria-hidden="true" /> No messages yet</p>}
          <ChatLogEntries entries={visible} unavailable={chatAccess.ready && visible.length !== recent.length}
            userId={userId} chat={chatAccess} busy={busy} jump={chat.jump}
            reply={id => { setReplyId(id); input.current?.focus({ preventScroll: true }) }}
            avatar={item => <span className="social-avatar" aria-hidden="true">{item.author.charAt(0).toUpperCase()}</span>} />
        </div>
      </div>
      {chat.showLatest && <button type="button" className="button button-outline chat-latest" onClick={chat.latest}>Jump to latest</button>}
    </div>
    {replying && <ChatReplyDraft message={replying} busy={busy} cancel={() => setReplyId(undefined)} />}
    <ChatKeyNotice chat={chatAccess} />
    <form className="social-input-row" autoComplete="off" onSubmit={send}>
      <input ref={input} aria-label="Message" enterKeyHint="send" value={draft} maxLength={500} autoComplete="off" autoCorrect="off" spellCheck={false}
        onChange={event => setDraft(event.target.value)} placeholder="Write a message…" />
      <ChatImagePicker image={image} busy={busy} change={setImage} reportError={setError} />
      {reactionPicker}
      <button type="submit" className="button button-primary" aria-label="Send message" disabled={busy || (!draft.trim() && !image)}><Send size={16} aria-hidden="true" /></button>
    </form>
    {error && <p className="notice" role="alert">{error}</p>}
  </section>
}
