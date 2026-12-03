import { Check, CheckCheck, Clock, RotateCcw } from 'lucide-react'
import type { ChatMessage } from '../lib/supabase'

export function ChatDelivery({ message, retry }: { message: ChatMessage; retry: (id: string) => void }) {
  if (message.delivery === 'failed') return <button type="button" className="chat-delivery" onClick={() => retry(message.id)}
    aria-label="Retry message" title="Retry message"><RotateCcw size={14} aria-hidden="true" /></button>
  if (!message.delivery) return null
  const Icon = message.delivery === 'delivered' ? CheckCheck : message.delivery === 'sent' ? Check : Clock
  const label = message.delivery === 'delivered' ? 'Delivered to another member' : message.delivery === 'sent' ? 'Sent to the server' : 'Waiting to send'
  return <span className="chat-delivery" data-state={message.delivery} role="img" title={label} aria-label={label}><Icon size={14} aria-hidden="true" /></span>
}
