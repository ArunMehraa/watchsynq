import { ProgressiveImage } from '../ProgressiveImage'
import './communication-panel.css'
import { QueueList } from './QueueList'
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent, type CSSProperties, type FormEvent } from 'react'
import { Clock, Disc3, Headphones, ListVideo, MessageCircle, Mic, MicOff, X, Search, Send, Trash2, UsersRound } from 'lucide-react'
import { supabase, type ChatMessage, type QueueItem } from '../lib/supabase'
import { formatTime } from './PlaybackScreen'
import { sourceKey, storedSource, type MediaSource, type RemoteSource } from './mediaSource'
import { videoMetadata } from './videoMetadata'
import type { Viewer } from './useRoomChannel'
import type { useRoomVoice } from './useRoomVoice'
import { VoicePanel } from './VoicePanel'
import type { useWatchTools } from './useWatchTools'
import { VideoSearchDialog, type VideoSearchResult } from './VideoSearchDialog'
import { resolveMediaLink } from './resolveMediaLink'
import { ChatImagePicker, ChatKeyNotice } from './ChatImage'
import { MobileMessageActions } from './MobileMessageActions'
import { ChatLogEntries } from './ChatLogEntries'
import { ChatReplyDraft, replyTarget } from './ChatReply'
import { useChatScroll } from './useChatScroll'
import type { RoomChat } from './useRoomChat'

type RoomQueue =
  | { kind: 'video'; items: QueueItem[]; play?: (item?: string) => void; canPlay: boolean }
  | { kind: 'music' | 'karaoke'; count: number; content: React.ReactNode }

export type MobileRoomView = 'stage' | 'Chat' | 'Queue' | 'Voice' | 'People'

type Props = {
  roomDetails: React.ReactNode
  chatDeletionRequested: boolean
  onChatDeletionShown: () => void
  desktopPanel: boolean
  reconnecting: boolean
  peopleTab?: React.Ref<HTMLButtonElement>
  roomActions: (clearChat?: () => void) => React.ReactNode
  roomBack?: React.ReactNode
  mobileView?: MobileRoomView
  mobileContext?: React.ReactNode
  onMobileTab?: (view: Exclude<MobileRoomView, 'stage'>) => void
  manageMembers?: () => void
  delegates?: string[]
  onMobileUnread?: (unread: boolean) => void
  onCloseMobile?: () => void
  visible: boolean
  pollForm?: (close: () => void) => React.ReactNode
  poll: ReturnType<typeof useWatchTools>['state']['poll']
  pollClock: number
  voted: string | null
  voteInPoll: (index: number) => void
  voice: ReturnType<typeof useRoomVoice>
  voiceOnline: boolean
  roomId: string
  userId: string
  hostId: string
  controllerId: string
  reactionPicker?: React.ReactNode
  reactionError?: string
  activityRef?: React.Ref<HTMLElement>
  source: MediaSource | null
  videoTime: () => number | null
  seek: (position: number) => void
  messages: ChatMessage[]
  chatAccess: RoomChat
  queue?: RoomQueue
  viewers: Viewer[]
  loadError: boolean
  canSeek: boolean
  canStamp: boolean
  resetChat: (cutoff: number) => void
  refresh: () => void
  trackTyping: (typing: boolean) => void
}

const Avatar = memo(function Avatar({ name, avatar }: { name: string; avatar: string }) {
  const [broken, setBroken] = useState<string>()
  return <span className="social-avatar">{avatar && broken !== avatar
    ? <img src={avatar} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async" onError={() => setBroken(avatar)} />
    : name.charAt(0).toUpperCase()}</span>
})

const tabs = ['Chat', 'Queue', 'Voice', 'People'] as const

export function RoomSidebar(props: Props) {
  const [selectedTab, setTab] = useState<(typeof tabs)[number]>('Chat')
  const { queue, mobileView } = props
  const queueKind = queue?.kind
  const selected = mobileView && mobileView !== 'stage' ? mobileView : selectedTab
  const tab = selected === 'Queue' && !queueKind ? 'Chat' : selected
  const [draft, setDraft] = useState('')
  const [replyId, setReplyId] = useState<string>()
  const [actionId, setActionId] = useState<string>()
  const actionMessage = replyTarget(props.messages, actionId)
  const replying = replyTarget(props.messages, replyId)
  const messageInput = useRef<HTMLInputElement | HTMLTextAreaElement>(null)
  const [image, setImage] = useState<File | null>(null)
  const [url, setUrl] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [confirmClear, setConfirmClear] = useState(false)
  const [pollOpen, setPollOpen] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [stamp, setStamp] = useState(false)
  const [sending, setSending] = useState(false)
  const [adding, setAdding] = useState(false)
  const [voting, setVoting] = useState<string | null>(null)
  const [chatError, setChatError] = useState('')
  const [queueError, setQueueError] = useState('')
  const [clock, setClock] = useState(Date.now)
  const readable = useMemo(() => props.messages.filter(message => !message.locked), [props.messages])
  const chat = useChatScroll(readable)
  const typing = useRef(0)
  const lastTyping = useRef(0)
  const retry = useRef<{ id: string; body: string; image: File | null; mediaId: string | null; time: number | null; replyTo?: string } | null>(null)
  const avatars = useRef(new Map<string, string>())
  for (const viewer of props.viewers) {
    if (viewer.avatar) avatars.current.set(viewer.id, viewer.avatar)
  }
  const { trackTyping } = props
  const key = sourceKey(props.source)
  const matches = (mediaId: string | null) => mediaId === key ||
    (props.source?.kind === 'youtube' && mediaId === props.source.id)

  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1000)
    return () => { window.clearInterval(timer); window.clearTimeout(typing.current) }
  }, [])
  useEffect(() => {
    if (!replying && replyId) setReplyId(undefined)
  }, [replying, replyId])

  useEffect(() => {
    if (props.visible && tab === 'Chat') return
    window.clearTimeout(typing.current)
    if (lastTyping.current) trackTyping(false)
    lastTyping.current = 0
  }, [props.visible, tab, trackTyping])

  useEffect(() => {
    if (!queueKind) setTab(previous => previous === 'Queue' ? 'Chat' : previous)
    if (queueKind !== 'video') {
      setSearchOpen(false)
      setUrl('')
      setQueueError('')
    }
  }, [queueKind])

  function stopTyping() {
    window.clearTimeout(typing.current)
    if (lastTyping.current) trackTyping(false)
    lastTyping.current = 0
  }

  async function send(event: FormEvent) {
    event.preventDefault()
    const body = draft.trim()
    if ((!body && !image) || sending) return
    const includeTime = stamp && props.canStamp
    const time = includeTime ? props.videoTime() : null
    const mediaId = time !== null ? key || null : null
    const position = mediaId && time !== null ? Math.min(864000, Math.floor(time)) : null
    if (includeTime && position === null) {
      setChatError('Wait for the video to load before attaching a timestamp.')
      return
    }
    const replyTo = replying?.id
    const previous = retry.current
    const request = previous?.body === body && previous.image === image && previous.replyTo === replyTo &&
      previous.mediaId === mediaId ? previous : { id: crypto.randomUUID(), body, image, mediaId, time: position, replyTo }
    retry.current = request
    setSending(true)
    setChatError('')
    try {
      await props.chatAccess.send({ id: request.id, body: request.body, videoId: request.mediaId, videoTime: request.time, image: request.image, replyTo: request.replyTo })
      retry.current = null
      setDraft(current => current.trim() === body ? '' : current)
      setReplyId(undefined)
      chat.latest()
      setImage(null)
      setStamp(false)
      stopTyping()
    } catch (error) {
      setChatError(error instanceof Error ? error.message : 'Could not send your message. Try again.')
    } finally {
      setSending(false)
    }
  }

  async function clearChat() {
    if (!supabase || clearing || props.hostId !== props.userId) return
    setClearing(true)
    setChatError('')
    try {
      const { data, error } = await supabase.rpc('clear_room_chat', { room: props.roomId })
      if (error) throw error
      props.resetChat(Date.parse(data))
      setReplyId(undefined)
      chat.latest()
      setConfirmClear(false)
    } catch {
      setChatError('Could not delete the room chat. Try again.')
    } finally {
      setClearing(false)
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault()
    if (!supabase || adding) return
    setQueueError((await addSource(url)) ?? '')
  }

  async function addSource(input: RemoteSource | string, result?: VideoSearchResult) {
    if (queueKind !== 'video') return 'Open Watch a video to add videos to the queue.'
    if (!supabase || adding) return 'Wait for the current queue update to finish.'
    setAdding(true)
    setQueueError('')
    try {
      const resolved = typeof input === 'string' ? await resolveMediaLink(input, props.roomId) : { source: input, title: undefined }
      if ('error' in resolved) return resolved.error
      const { source, title } = resolved
      const data = result ? { title: result.title.slice(0, 250), channel: result.channel.slice(0, 150) || null, duration: null, embeddable: true }
        : source.kind === 'youtube' ? await videoMetadata(source.id) : {
        title: (title || ('url' in source ? new URL(source.url).pathname.split('/').at(-1) || 'Video' : `${source.kind === 'vimeo' ? 'Vimeo' : 'Twitch'} · ${source.id}`)).slice(0, 250),
        channel: null, duration: null, embeddable: undefined,
      }
      if (data.embeddable === false) {
        return 'YouTube reports that this video is unavailable for embedded playback.'
      }
      const { error } = await supabase.rpc('add_media_queue', {
        room: props.roomId, media: source, media_title: data.title, media_channel: data.channel, media_duration: data.duration,
      })
      if (error?.code === '23505') {
        return 'That video is already playing or in the queue.'
      }
      if (error) throw error
      setUrl('')
      props.refresh()
      return null
    } catch {
      return 'Could not add the video. Try again.'
    } finally {
      setAdding(false)
    }
  }

  async function vote(item: QueueItem) {
    if (!supabase || voting) return
    setVoting(item.id)
    setQueueError('')
    try {
      const { error } = await supabase.rpc('set_room_vote', { item: item.id, voted: !item.voted })
      if (error) throw error
      props.refresh()
    } catch {
      setQueueError('Could not update your vote. Try again.')
    } finally {
      setVoting(null)
    }
  }

  const typingNames = props.viewers.filter(viewer => viewer.id !== props.userId && viewer.typingUntil > clock).map(viewer => viewer.name)
  const canClearChat = tab === 'Chat' && props.hostId === props.userId && props.messages.length > 0
  const { chatDeletionRequested, onChatDeletionShown } = props
  useEffect(() => {
    if (!chatDeletionRequested) return
    setTab('Chat')
    setConfirmClear(true)
    onChatDeletionShown()
  }, [chatDeletionRequested, onChatDeletionShown])
  const toggleClearChat = () => setConfirmClear(value => !value)

  const editorial = props.desktopPanel || Boolean(mobileView)
  const shownTabs = tabs.filter(item => item !== 'Queue' || queueKind)
  const totalVotes = props.poll?.counts.reduce((sum, count) => sum + count, 0) ?? 0
  const [lastRead, setLastRead] = useState<ChatMessage | null | undefined>()
  const last = readable.at(-1) ?? null
  const atLatest = tab === 'Chat' && !chat.showLatest && props.visible
  useEffect(() => {
    if (editorial && (atLatest || lastRead === undefined)) setLastRead(last)
  }, [editorial, atLatest, lastRead, last])
  const unread = useMemo(() => {
    if (!editorial || atLatest || lastRead === undefined) return []
    const index = lastRead ? readable.findIndex(message => message.id === lastRead.id) : -1
    return readable.slice(index + 1).filter(message => message.user_id !== props.userId &&
      (index >= 0 || !lastRead || Date.parse(message.created_at) > Date.parse(lastRead.created_at)))
  }, [editorial, atLatest, lastRead, readable, props.userId])
  const { onMobileUnread } = props
  useEffect(() => { onMobileUnread?.(unread.length > 0) }, [onMobileUnread, unread.length])
  const tabBar = useRef<HTMLElement>(null)
  useEffect(() => {
    if (props.visible && mobileView && mobileView !== 'stage') tabBar.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true })
  }, [mobileView, props.visible])
  useLayoutEffect(() => {
    const field = messageInput.current
    if (!(field instanceof HTMLTextAreaElement) || !props.visible) return
    field.style.height = 'auto'
    field.style.height = field.scrollHeight + 2 + 'px'
  }, [draft, props.visible, tab])
  const voiceMembers = mobileView ? props.viewers.filter(person => person.inVoice || (person.id === props.userId && props.voice.joined)) : []
  const currentPoll = props.poll
  const poll = currentPoll && <section className="live-poll" aria-label="Room poll">
    <small>{props.pollClock < currentPoll.closesAt ? `${Math.ceil((currentPoll.closesAt - props.pollClock) / 1000)}s left` : 'Poll closed'}</small>
    <strong>{currentPoll.question}</strong>
    {currentPoll.options.map((option, index) => {
      const votes = currentPoll.counts[index] ?? 0
      const percent = Math.round(100 * votes / (totalVotes || 1))
      return <button key={index} disabled={props.pollClock >= currentPoll.closesAt || props.voted === currentPoll.id}
        data-leading={editorial && votes > 0 && votes === Math.max(...currentPoll.counts) || undefined}
        style={editorial ? { '--vote-fill': percent + '%' } as CSSProperties : undefined}
        onClick={() => props.voteInPoll(index)}>{option}<span>{editorial ? percent + '%' : votes}</span></button>
    })}
    {editorial && <small>{totalVotes} {totalVotes === 1 ? 'vote' : 'votes'}</small>}
  </section>
  const activityTools = !editorial && (
    <header className="sidebar-heading">
      {props.roomBack}
      {props.roomDetails}
      <div className="sidebar-actions room-activity-actions">
        {!mobileView && canClearChat &&
          <button type="button" className="icon-button chat-clear-button" aria-label="Delete chat"
            title="Delete chat" onClick={toggleClearChat}><Trash2 size={16} /></button>}
        {props.roomActions(mobileView && canClearChat ? toggleClearChat : undefined)}
      </div>
    </header>
  )
  function replyToMessage(id: string) {
    setReplyId(id)
    messageInput.current?.focus({ preventScroll: true })
  }
  const fieldProps = {
    ref: (node: HTMLInputElement | HTMLTextAreaElement | null) => { messageInput.current = node },
    id: 'room-chat-text', placeholder: 'Write a message…', maxLength: 500, value: draft, enterKeyHint: 'send' as const,
    autoComplete: 'off', autoCorrect: 'off', spellCheck: false, onBlur: stopTyping,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const text = event.target.value
      setDraft(text)
      window.clearTimeout(typing.current)
      if (!text.trim()) { stopTyping(); return }
      if (Date.now() - lastTyping.current >= 2500) {
        lastTyping.current = Date.now()
        trackTyping(true)
      }
      typing.current = window.setTimeout(stopTyping, 2600)
    },
  }
  return <aside ref={props.activityRef} className="room-sidebar" data-after-chat={editorial || undefined} aria-label="Room activity">
    {activityTools}
    {mobileView === 'Chat' && actionMessage && <MobileMessageActions message={actionMessage} close={() => setActionId(undefined)}
      reply={() => { setActionId(undefined); requestAnimationFrame(() => replyToMessage(actionMessage.id)) }}
      react={async emoji => {
        await props.chatAccess.send({ id: crypto.randomUUID(), body: emoji, replyTo: actionMessage.id, videoId: null, videoTime: null })
        chat.latest()
      }} ready={props.chatAccess.ready}/>}
    {props.mobileContext}
    <nav ref={tabBar} className="social-tabs room-tabs" aria-label="Room activity views">
      {props.desktopPanel && <i className="comm-tab-indicator" aria-hidden="true" style={{ width: `calc((100% - 8px) / ${shownTabs.length})`, transform: `translateX(${shownTabs.indexOf(tab) * 100}%)` }} />}
      {tabs.map(label => {
        if (label === 'Queue' && !queue) return null
        const Icon = { Chat: MessageCircle, Queue: queueKind !== 'video' ? Disc3 : ListVideo, Voice: Headphones, People: UsersRound }[label]
        const count = label === 'Queue' ? queue?.kind === 'video' ? queue.items.length : queue?.count ?? 0
          : label === 'People' ? props.viewers.length : 0
        return <button type="button" key={label} ref={label === 'People' ? props.peopleTab : undefined} aria-pressed={tab === label}
          onClick={() => {
            stopTyping()
            if (mobileView) props.onMobileTab?.(label)
            else setTab(label)
          }}><Icon size={15} aria-hidden="true" />{label}
          {editorial && label === 'Chat' && unread.length > 0 && <span className="comm-unread" aria-label={unread.length + ' unread'}>{unread.length > 9 ? '9+' : unread.length}</span>}
          {count > 0 && <span className="activity-count">{count}</span>}
        </button>
      })}
      {mobileView && <button className="mobile-comms-close" aria-label="Close communication" onClick={props.onCloseMobile}><X size={18}/></button>}
    </nav>
    {props.loadError && <div className="social-status" role="alert">
      Could not refresh room activity. <button onClick={props.refresh}>Retry</button>
    </div>}
    <section className="chat-pane" hidden={tab !== 'Chat'}>
      {editorial && props.reconnecting && <p className="comm-status" role="status">Reconnecting to room…</p>}
      {pollOpen && props.pollForm?.(() => setPollOpen(false))}
      {confirmClear && <div className="chat-clear-confirm">
        <p>Delete all messages for everyone in this room?</p>
        <div>
          <button type="button" className="button button-outline" disabled={clearing} onClick={() => setConfirmClear(false)}>Cancel</button>
          <button type="button" className="button button-primary" disabled={clearing} onClick={() => void clearChat()}>
            {clearing ? 'Deleting…' : 'Delete all messages'}
          </button>
        </div>
      </div>}
      {!editorial && poll}
      <div className="chat-log-pane">
        <div className="chat-scroll social-scroll" ref={chat.viewport} onScroll={chat.onScroll} role="log" aria-label="Room messages">
          <div className="chat-log-content" ref={chat.content}>
            {props.messages.length === 0 && !(editorial && props.poll) && <div className="chat-empty"><MessageCircle size={24} /><strong>{editorial && !props.chatAccess.ready ? 'Opening chat…' : 'No messages yet'}</strong><p>{editorial && !props.chatAccess.ready ? 'Preparing encrypted messages.' : 'Say hello to start the conversation.'}</p></div>}
            <ChatLogEntries actions={mobileView ? message => setActionId(message.id) : undefined} editorial={editorial} firstUnread={unread[0]?.id} entries={readable} unavailable={props.chatAccess.ready && readable.length !== props.messages.length}
              userId={props.userId} chat={props.chatAccess} busy={sending} jump={chat.jump}
              reply={replyToMessage}
              avatar={message => <Avatar name={message.author} avatar={avatars.current.get(message.user_id ?? '') ?? ''} />}
              attachment={message => {
                const timestamp = message.video_time
                if (timestamp === null) return null
                const sameVideo = matches(message.video_id)
                return <button type="button" className="time-badge" disabled={!props.canSeek || !sameVideo}
                  title={!sameVideo ? 'Timestamp for another video' : props.canSeek ? 'Seek the room to this time' : 'The host controls playback'}
                  onClick={() => props.seek(timestamp)}><Clock size={12} /> {formatTime(timestamp)}</button>
              }} />
            {editorial && poll}
          </div>
        </div>
        {chat.showLatest && <button type="button" className="button button-outline chat-latest" onClick={chat.latest}>{editorial && unread.length ? unread.length + ' new · ' : ''}Jump to latest</button>}
      </div>
      <p className="typing-status" role="status">{typingNames.length > 0 && `${typingNames.slice(0, 2).join(', ')} ${typingNames.length === 1 ? 'is' : 'are'} typing…`}</p>
      {voiceMembers.length > 0 && !props.voice.suspended && <div className="mobile-voice-bar">
        <button className="mobile-voice-members" onClick={() => props.onMobileTab?.('Voice')}>
          {voiceMembers.slice(0,2).map(person => <span key={person.id} data-speaking={person.id === props.userId ? props.voice.localSpeaking : props.voice.participants.some(peer => person.peers.includes(peer.id) && peer.speaking)}>
            <Avatar name={person.name} avatar={person.avatar}/></span>)}
          <strong>{voiceMembers.map(person => person.name).join(', ')} · Voice</strong>
        </button>
        {props.voice.joined && <button aria-label={props.voice.openMic ? 'Mute microphone' : 'Unmute microphone'}
          disabled={props.voice.requesting && !props.voice.openMic} onClick={props.voice.toggleOpenMic}>{props.voice.openMic ? <Mic size={16}/> : <MicOff size={16}/>}</button>}
        <button disabled={!props.voice.joined && !props.voiceOnline} onClick={props.voice.joined ? props.voice.leave : props.voice.join}>{props.voice.joined ? 'Leave' : 'Join'}</button>
      </div>}
      <form className="social-form chat-form" autoComplete="off" onSubmit={send}>
        <ChatKeyNotice chat={props.chatAccess} />
        {chatError && <p className="notice" role="alert">{chatError}</p>}
        {props.reactionError && <p className="notice" role="status">{props.reactionError}</p>}
        {replying && <ChatReplyDraft message={replying} busy={sending} cancel={() => setReplyId(undefined)} />}
        {mobileView && image && <p className="mobile-chat-attachment" title={image.name}>Photo attached · {image.name}</p>}
        {stamp && props.canStamp && <button type="button" className="chat-timestamp-chip" aria-label="Remove attached video timestamp" disabled={sending} onClick={() => setStamp(false)}><Clock size={13} /> Video time attached ×</button>}
        <label className="sr-only" htmlFor="room-chat-text">Message</label>
        <div className="social-input-row">
          {mobileView ? <textarea {...fieldProps} rows={1} onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit() }
          }}/> : <input {...fieldProps}/>}
          {mobileView && props.reactionPicker}
          <ChatImagePicker image={image} busy={sending} change={setImage} reportError={setChatError}
            timestamp={props.canStamp ? { attached: stamp, toggle: () => setStamp(value => !value) } : undefined}
            createPoll={props.pollForm ? () => setPollOpen(value => !value) : undefined} />
          {!mobileView && props.reactionPicker}
          <button type="submit" className="button button-primary" aria-label="Send message" disabled={sending || (!draft.trim() && !image)}><Send size={16} /></button>
        </div>

      </form>
    </section>
    {tab === 'Queue' && queue && queue.kind !== 'video' && queue.content}
    {tab === 'Queue' && queue?.kind === 'video' && <>
      <h3 className="sidebar-queue-heading">Video queue</h3>
      <div className="social-scroll">
        {queue.items.length === 0 && <p className="social-empty">Search YouTube or add a media link to line up the next video.</p>}
        <QueueList rows={queue.items.map(item => {
          const source = storedSource(item.media_source, item.video_id)
          return { ...item, title: item.title || 'Untitled video', detail: [item.channel_name, item.duration === null ? null : formatTime(item.duration)].filter(Boolean).join(' · '),
            art: source?.kind === 'youtube' ? <ProgressiveImage className="queue-thumb" src={`https://i.ytimg.com/vi/${source.id}/mqdefault.jpg`} alt="" loading="lazy"/>
              : <span className="queue-thumb queue-media-icon"><ListVideo size={18}/></span> }
        })} play={queue.play} playDisabled={!queue.canPlay} busy={voting !== null}
          vote={id => { const item = queue.items.find(row => row.id === id); if (item) void vote(item) }} />
      </div>
      <form className="social-form" onSubmit={add}>
        <button className="button button-outline search-video-action" type="button" disabled={adding}
          onClick={() => setSearchOpen(true)}><Search size={15} /> Search videos</button>
        <label htmlFor="room-queue-url">Media link</label>
        <div className="social-input-row">
          <input id="room-queue-url" placeholder="Paste a video or page link…" maxLength={2048} value={url}
            onChange={event => setUrl(event.target.value)} disabled={adding} required />
          <button className="button button-primary" disabled={adding} type="submit">{adding ? 'Adding…' : 'Add'}</button>
        </div>
        {queueError && <p className="notice" role="alert">{queueError}</p>}
        {queue.play && queue.items.length > 0 &&
          <button className="button button-outline" type="button" disabled={!queue.canPlay} onClick={() => queue.play?.()}>Play next</button>}
      </form>
      {searchOpen && <VideoSearchDialog roomId={props.roomId} mode="queue" currentId={props.source?.kind === 'youtube' ? props.source.id : undefined}
        select={result => addSource({ kind: 'youtube', id: result.id }, result)}
        selectLink={link => addSource(link)} close={() => setSearchOpen(false)} />}
    </>}
    {tab === 'Voice' && <div className="social-scroll">
      <VoicePanel voice={props.voice} online={props.voiceOnline} />
    </div>}
    {tab === 'People' && <div className="social-scroll">
      {props.viewers.length === 0 && <p className="social-empty">Waiting for viewer presence.</p>}
      <ul className="people-list">{props.viewers.map(viewer => <li key={viewer.id}>
        <Avatar name={viewer.name} avatar={viewer.avatar} />
        <strong>{viewer.name}{viewer.id === props.userId ? ' (you)' : ''}</strong>
        {viewer.inVoice && <span className="voice-presence" title="In voice chat" aria-label="In voice chat"><Headphones size={16} aria-hidden="true" /></span>}
        {viewer.id === props.controllerId ? <small>Host</small> : viewer.id === props.hostId ? <small>Room owner</small> : props.delegates?.includes(viewer.id) && <small>Delegated</small>}
      </li>)}</ul>
      {props.manageMembers && <button className="button button-outline" onClick={props.manageMembers}>Manage room permissions</button>}
    </div>}
  </aside>
}
