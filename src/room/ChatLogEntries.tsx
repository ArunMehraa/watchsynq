import { Fragment, useRef, type PointerEvent, type ReactNode } from 'react'
import { Ellipsis, LockKeyhole, Reply } from 'lucide-react'
import type { ChatMessage } from '../lib/supabase'
import { ChatDelivery } from './ChatDelivery'
import { ChatImage } from './ChatImage'
import { ChatReplyQuote, replyTarget } from './ChatReply'
import { ChatTime } from './ChatTime'
import type { RoomChat } from './useRoomChat'

type Swipe = { pointer: number; x: number; y: number; dragging: boolean }

function ChatBubble({ actions, editorial, message, own, grouped, avatar, quote, attachment, chat, busy, reply, jump }: {
  actions?: (message: ChatMessage) => void; editorial?: boolean; message: ChatMessage; own: boolean; grouped: boolean; avatar?: ReactNode; quote?: ChatMessage; attachment?: ReactNode
  chat: RoomChat; busy: boolean; reply: () => void; jump: (id: string) => void
}) {
  const swipe = useRef<Swipe | null>(null)
  const suppressClickUntil = useRef(0)

  function reset(row: HTMLElement) {
    swipe.current = null
    row.removeAttribute('data-swiping')
    row.style.removeProperty('--chat-swipe')
  }

  function move(event: PointerEvent<HTMLElement>) {
    const gesture = swipe.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    const x = event.clientX - gesture.x
    const y = Math.abs(event.clientY - gesture.y)
    if (!gesture.dragging) {
      if ((y > 10 && y >= x) || x < -10) { reset(event.currentTarget); return }
      if (x < 12 || x < y * 1.4) return
      gesture.dragging = true
      event.currentTarget.dataset.swiping = 'true'
      event.currentTarget.setPointerCapture(event.pointerId)
    }
    event.currentTarget.style.setProperty('--chat-swipe', `${Math.max(0, Math.min(60, x))}px`)
  }

  function finish(event: PointerEvent<HTMLElement>) {
    const gesture = swipe.current
    if (!gesture || gesture.pointer !== event.pointerId) return
    reset(event.currentTarget)
    if (!gesture.dragging) return
    suppressClickUntil.current = performance.now() + 400
    if (!busy && event.clientX - gesture.x >= 44) reply()
  }

  return <article className="chat-bubble-row" data-message-id={message.id} data-own={own}
    data-grouped={grouped || undefined} tabIndex={-1}
    onClick={event => {
      if (actions && !busy && event.target instanceof Element && !event.target.closest('button,a,dialog')) actions(message)
    }}
    onPointerDown={event => {
      if (!busy && event.isPrimary && event.pointerType !== 'mouse' &&
        !(event.target instanceof Element && event.target.closest('.chat-reply-action, dialog'))) {
        suppressClickUntil.current = 0
        swipe.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, dragging: false }
      }
    }} onPointerMove={move} onPointerUp={finish}
    onPointerCancel={event => { if (swipe.current?.pointer === event.pointerId) reset(event.currentTarget) }}
    onLostPointerCapture={event => {
      if (event.target === event.currentTarget && swipe.current?.pointer === event.pointerId) reset(event.currentTarget)
    }} onClickCapture={event => {
      if (event.detail && performance.now() < suppressClickUntil.current) {
        event.preventDefault()
        event.stopPropagation()
      }
    }}>
    <Reply className="chat-swipe-icon" size={17} aria-hidden="true" />
    <div className="chat-bubble-content">
      {!own && <div className="chat-bubble-avatar" aria-hidden="true">{!grouped && avatar}</div>}
      {editorial && !own && !grouped && <div className="comm-message-heading">
        <strong>{message.author}</strong><ChatTime value={message.created_at} />
      </div>}
      <div className="chat-bubble">
        {!editorial && !own && !grouped && <strong className="chat-bubble-author">{message.author}</strong>}
        {message.reply_to && <ChatReplyQuote message={quote} jump={jump} />}
        {message.body && <p className="chat-bubble-text">{message.body}</p>}
        {message.has_image && <ChatImage preview={editorial} message={message} openImage={chat.openImage} />}
        {attachment}
        {(!editorial || own || grouped) && <span className="chat-message-meta">
          <ChatTime value={message.created_at} /><ChatDelivery message={message} retry={chat.retry} />
        </span>}
      </div>
      <button type="button" className="chat-reply-action" aria-label={actions ? `Message actions for ${message.author}` : `Reply to ${message.author}`} title={actions ? 'Message actions' : 'Reply'}
        disabled={busy} onClick={actions ? () => actions(message) : reply}>{actions ? <Ellipsis size={16}/> : <Reply size={14} aria-hidden="true" />}</button>
    </div>
  </article>
}

export function ChatLogEntries({ actions, editorial, firstUnread, entries, unavailable, userId, chat, busy, reply, jump, avatar, attachment }: {
  actions?: (message: ChatMessage) => void; editorial?: boolean; firstUnread?: string; entries: ChatMessage[]; unavailable: boolean; userId: string; chat: RoomChat; busy: boolean
  reply: (id: string) => void; jump: (id: string) => void
  avatar: (message: ChatMessage) => ReactNode; attachment?: (message: ChatMessage) => ReactNode
}) {
  return <>
    {unavailable && <p className="chat-history-note"><LockKeyhole size={13} aria-hidden="true" /> Some messages are unavailable on this device.</p>}
    {entries.map((message, index) => {
      const date = new Date(message.created_at)
      const previous = entries[index - 1]
      const startsDay = !previous || new Date(previous.created_at).toDateString() !== date.toDateString()
      const divider = <>
        {editorial && startsDay && <p className="comm-date">{date.toDateString() === new Date().toDateString() ? 'Today' : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · Encrypted</p>}
        {message.id === firstUnread && <p className="comm-date comm-new">New messages</p>}
      </>
      if (message.entry_kind === 'reaction' || message.entry_kind === 'playback' || message.entry_kind === 'join') return <Fragment key={message.id}>{divider}<article className="chat-event" data-message-id={message.id}>
        <span><strong>{message.author}</strong> {message.entry_kind === 'reaction' && 'reacted '}{message.body}</span>
        <ChatTime value={message.created_at} />
      </article></Fragment>
      const grouped = previous && (!editorial || (!startsDay && message.id !== firstUnread)) && previous.entry_kind === message.entry_kind && previous.user_id === message.user_id &&
        previous.author === message.author && Date.parse(message.created_at) - Date.parse(previous.created_at) < (editorial ? 180_000 : 120_000)
      return <Fragment key={message.id}>{divider}<ChatBubble actions={actions} editorial={editorial} message={message} own={message.user_id === userId} grouped={Boolean(grouped)}
        chat={chat} busy={busy} avatar={avatar(message)} quote={replyTarget(entries, message.reply_to ?? undefined)}
        attachment={attachment?.(message)} reply={() => reply(message.id)} jump={jump} /></Fragment>
    })}
  </>
}
