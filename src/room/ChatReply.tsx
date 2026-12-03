import { Reply, X } from 'lucide-react'
import type { ChatMessage } from '../lib/supabase'

export function replyTarget(messages: ChatMessage[], id: string | undefined) {
  return id ? messages.find(message => message.id === id && !message.locked &&
    (!message.entry_kind || message.entry_kind === 'message')) : undefined
}

function summary(message: ChatMessage) {
  return message.body || (message.has_image ? 'Photo' : 'Video timestamp')
}

export function ChatReplyQuote({ message, jump }: { message?: ChatMessage; jump: (id: string) => void }) {
  return message ? <button type="button" className="chat-reply-quote" onClick={() => jump(message.id)}>
    <strong>{message.author}</strong><span>{summary(message)}</span>
  </button> : <div className="chat-reply-quote">Original message unavailable</div>
}

export function ChatReplyDraft({ message, cancel, busy }: { message: ChatMessage; cancel: () => void; busy: boolean }) {
  return <div className="chat-reply-draft">
    <Reply size={16} aria-hidden="true" />
    <div><strong>Replying to {message.author}</strong><span>{summary(message)}</span></div>
    <button type="button" className="icon-button" aria-label="Cancel reply" disabled={busy} onClick={cancel}><X size={16} /></button>
  </div>
}
