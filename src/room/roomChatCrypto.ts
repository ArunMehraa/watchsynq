import type { ChatMessage, ChatRecord } from '../lib/supabase'
import { uuidPattern } from '../lib/roomAddress'

export const chatImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
export const maxChatImageBytes = 1024 * 1024

export type ChatDraft = {
  id: string
  body: string
  videoId: string | null
  videoTime: number | null
  image?: Blob | null
  kind?: 'message' | 'reaction'
  replyTo?: string
}

type MessageContext = { room_id: string; key_epoch: string; id: string; entry_kind: 'message' | 'reaction' }
type ChatBody = { body: string; video_id: string | null; video_time: number | null; image_type: string | null; reply_to?: string }
const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

function context(room_id: string, key_epoch: string, id: string, kind?: ChatMessage['entry_kind']): MessageContext {
  return { room_id, key_epoch, id, entry_kind: kind === 'reaction' ? kind : 'message' }
}

function additionalData(message: MessageContext, part: 'body' | 'image') {
  return encoder.encode(JSON.stringify(['synq-chat-v1', message.room_id, message.key_epoch, message.id, message.entry_kind, part]))
}

async function seal(key: CryptoKey, message: MessageContext, part: 'body' | 'image', value: BufferSource) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const encrypted = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: additionalData(message, part) }, key, value))
  let binary = String.fromCharCode(...iv)
  for (let index = 0; index < encrypted.length; index += 16384) {
    binary += String.fromCharCode(...encrypted.subarray(index, index + 16384))
  }
  return btoa(binary)
}

async function open(key: CryptoKey, message: MessageContext, part: 'body' | 'image', value: string, limit: number) {
  const binary = atob(value)
  if (binary.length < 29 || binary.length > limit + 28) throw new Error('Invalid encrypted chat payload.')
  const bytes = Uint8Array.from(binary, character => character.charCodeAt(0))
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: additionalData(message, part) }, key, bytes.subarray(12))
}

export async function sealChat(key: CryptoKey, room: string, epoch: string, draft: ChatDraft) {
  const { id, body, videoId, videoTime, image, kind } = draft
  if (image && (!chatImageTypes.has(image.type) || !image.size || image.size > maxChatImageBytes)) throw new Error('Invalid chat attachment.')
  const message = context(room, epoch, id, kind)
  const reply = kind !== 'reaction' && draft.replyTo && draft.replyTo !== id && uuidPattern.test(draft.replyTo) ? draft.replyTo : undefined
  const contents: ChatBody = { body, video_id: videoId, video_time: videoTime, image_type: image?.type ?? null, reply_to: reply }
  return Promise.all([
    seal(key, message, 'body', encoder.encode(JSON.stringify(contents))),
    image ? image.arrayBuffer().then(bytes => seal(key, message, 'image', bytes)) : null,
  ])
}

export async function openChat(row: ChatRecord, key?: CryptoKey): Promise<ChatMessage> {
  const { sealed_body, ...message } = row
  if (!row.key_epoch) return { ...message, body: message.body ?? '' }
  const locked = { ...message, body: '', locked: true }
  if (!sealed_body || !key) return locked
  try {
    const aad = context(row.room_id, row.key_epoch, row.id, row.entry_kind)
    const data: ChatBody = JSON.parse(decoder.decode(await open(key, aad, 'body', sealed_body, 5972)))
    if (typeof data.body !== 'string' || data.body.length > 500 ||
      (data.video_id !== null && (typeof data.video_id !== 'string' || data.video_id.length > 2060)) ||
      (data.video_time !== null && (!Number.isSafeInteger(data.video_time) || data.video_time < 0 || data.video_time > 864000)) ||
      (data.video_id === null) !== (data.video_time === null) ||
      (data.image_type !== null && !chatImageTypes.has(data.image_type)) || Boolean(data.image_type) !== row.has_image) return locked
    const { body, video_id, video_time, image_type, reply_to } = data
    return { ...message, body, video_id, video_time, image_type, reply_to: row.entry_kind !== 'reaction' &&
      typeof reply_to === 'string' && reply_to !== row.id && uuidPattern.test(reply_to) ? reply_to : undefined }
  } catch { return locked }
}

export async function openChatImage(key: CryptoKey, message: ChatMessage, value: string) {
  if (!message.key_epoch || !message.image_type || !chatImageTypes.has(message.image_type)) throw new Error('Invalid chat attachment.')
  const aad = context(message.room_id, message.key_epoch, message.id, message.entry_kind)
  return new Blob([await open(key, aad, 'image', value, maxChatImageBytes)], { type: message.image_type })
}
