import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { supabase, type ChatMessage, type ChatRecord } from '../lib/supabase'
import { chatImageTypes, openChat, openChatImage, sealChat, type ChatDraft } from './roomChatCrypto'
import { prepareChatPhoto } from './prepareChatPhoto'
import type { useRoomChatKeys } from './useRoomChatKeys'

export type RoomChat = {
  ready: boolean
  status: string
  keyUpdated: boolean
  send: (draft: ChatDraft) => Promise<void>
  retry: (id: string) => void
  openImage: (message: ChatMessage, signal: AbortSignal) => Promise<Blob | null>
}

type Outgoing = { draft: ChatDraft; message: ChatMessage; attempts: number; retryAt: number; image?: Blob }

export function useRoomChat(room: string, sender: string, user: string, author: string, records: ChatRecord[], access: ReturnType<typeof useRoomChatKeys>,
  status: string, reload: () => void) {
  const [decoded, setDecoded] = useState<ChatMessage[]>([])
  const { keys, ready, epoch, refreshActiveKey } = access
  const decrypted = useRef(new WeakMap<ChatRecord, { key?: CryptoKey; message: Promise<ChatMessage> }>())
  useEffect(() => {
    let live = true
    const result = records.map(row => {
      const key = keys.get(row.key_epoch ?? '')?.key
      const cached = decrypted.current.get(row)
      if (cached && cached.key === key) return cached.message
      const message = openChat(row, key)
      decrypted.current.set(row, { key, message })
      return message
    })
    void Promise.all(result).then(messages => {
      if (live) setDecoded(messages)
    })
    return () => { live = false }
  }, [records, keys])
  const queue = useRef(new Map<string, Outgoing>())
  const busy = useRef(false)
  const [outgoing, setOutgoing] = useState<ChatMessage[]>([])
  const [delivered, setDelivered] = useState<ReadonlySet<string>>(() => new Set())
  const updateQueue = () => setOutgoing(Array.from(queue.current.values(), item => ({ ...item.message })))
  const confirmDelivered = useCallback((ids: string[]) => {
    setDelivered(previous => {
      const next = new Set([...previous, ...ids])
      return next.size > 500 ? new Set(Array.from(next).slice(-500)) : next
    })
  }, [])

  async function publish(draft: ChatDraft, image?: Blob) {
    const client = supabase
    const active = keys.get(epoch)
    if (!client || !ready || !active || !navigator.onLine) return false
    const [sealed_content, sealed_attachment] = await sealChat(active.key, room, epoch, { ...draft, image })
    if (!navigator.onLine) return false
    const request = new AbortController()
    const cancel = () => request.abort()
    const timeout = window.setTimeout(cancel, 20_000)
    window.addEventListener('offline', cancel, { once: true })
    const response = await Promise.resolve(client.rpc('send_room_private_chat', { room, message_id: draft.id,
      expected_epoch: epoch, author_peer: sender, sealed_content, sealed_attachment, kind: draft.kind ?? 'message' })
      .abortSignal(request.signal)).catch(() => null).finally(() => {
      window.clearTimeout(timeout)
      window.removeEventListener('offline', cancel)
    })
    if (!response || request.signal.aborted) return false
    const { data, error, status } = response
    if (error && (status === 0 || status >= 500 || [401, 408, 429].includes(status) || error.code === '23505')) return false
    if (error?.code) throw new Error(error.code === '22023' ? 'Could not send this attachment.' : 'Could not send your message.')
    if (error || !data) {
      if (!error) refreshActiveKey()
      return false
    }
    reload()
    return true
  }

  const flush = useEffectEvent(async (force = false) => {
    if (!ready || busy.current || !navigator.onLine) return
    const next = Array.from(queue.current.values()).find(item => item.message.delivery === 'pending')
    if (!next || (!force && next.retryAt > Date.now())) return
    busy.current = true
    try {
      if (next.draft.image && !next.image) next.image = await prepareChatPhoto(next.draft.image)
      if (await publish(next.draft, next.image)) next.message.delivery = 'sent'
      else next.retryAt = Date.now() + Math.min(15000, 1500 * 2 ** Math.min(next.attempts++, 4))
    } catch {
      next.message.delivery = 'failed'
    } finally {
      busy.current = false
      updateQueue()
    }
  })
  const hasPending = outgoing.some(message => message.delivery === 'pending')
  useEffect(() => {
    if (!hasPending || !ready) return
    void flush()
    const retry = () => void flush(true)
    const foreground = () => { if (!document.hidden) retry() }
    const timer = window.setInterval(() => void flush(), 800)
    window.addEventListener('online', retry)
    window.addEventListener('pageshow', foreground)
    document.addEventListener('visibilitychange', foreground)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online', retry)
      window.removeEventListener('pageshow', foreground)
      document.removeEventListener('visibilitychange', foreground)
    }
  }, [hasPending, ready])
  useEffect(() => {
    let changed = false
    for (const row of decoded) {
      if (queue.current.delete(row.id)) changed = true
    }
    if (changed) updateQueue()
  }, [decoded])

  // A reset removes the old records immediately even while new ones are decrypting.
  const messages = useMemo(() => {
    const visibleIds = new Set(records.map(row => row.id))
    const history = decoded.filter(message => visibleIds.has(message.id) && (!message.key_epoch || message.locked || keys.has(message.key_epoch)))
    const local = outgoing.filter(message => !history.some(row => row.id === message.id))
    return [...history, ...local].map(message => message.user_id === user && message.entry_kind === 'message'
      ? { ...message, delivery: message.delivered_at || delivered.has(message.id) ? 'delivered' as const : message.delivery ?? 'sent' } : message)
  }, [decoded, records, keys, outgoing, delivered, user])

  const chat: RoomChat = {
    ready, status, keyUpdated: access.keyUpdated,
    async send(draft) {
      if (draft.kind === 'reaction') {
        if (!await publish(draft)) throw new Error('Could not send the reaction. Try again.')
        return
      }
      if (queue.current.size >= 20) throw new Error('Wait for queued messages to send before adding more.')
      const message: ChatMessage = {
        id: draft.id, room_id: room, user_id: user, author, body: draft.body, has_image: Boolean(draft.image),
        entry_kind: 'message', video_id: draft.videoId, video_time: draft.videoTime,
        created_at: new Date().toISOString(), reply_to: draft.replyTo, delivery: 'pending',
      }
      queue.current.set(draft.id, { draft, message, attempts: 0, retryAt: 0 })
      updateQueue()
    },
    retry(id) {
      const item = queue.current.get(id)
      if (!item) return
      item.message.delivery = 'pending'
      item.retryAt = 0
      updateQueue()
    },
    async openImage(message, signal) {
      const local = queue.current.get(message.id)
      if (local?.draft.image) return local.image ?? prepareChatPhoto(local.draft.image)
      if (!supabase) throw new Error('The image is unavailable.')
      if (!message.key_epoch) {
        const { data, error } = await supabase.rpc('read_room_chat_image', { room, message_id: message.id })
          .abortSignal(signal).maybeSingle()
        if (signal.aborted) return null
        if (error || !data || !chatImageTypes.has(data.mime)) throw new Error('The image is unavailable.')
        const bytes = Uint8Array.from(atob(data.base64), character => character.charCodeAt(0))
        return new Blob([bytes], { type: data.mime })
      }
      const key = keys.get(message.key_epoch)
      if (!key) throw new Error('This device does not have the image key.')
      const { data, error } = await supabase.rpc('read_room_private_chat_image', { room, message_id: message.id })
        .abortSignal(signal).maybeSingle()
      if (signal.aborted) return null
      if (error || !data) throw new Error('The image is unavailable.')
      return openChatImage(key.key, message, data.sealed_image)
    },
  }
  return { messages, chat, confirmDelivered }
}
