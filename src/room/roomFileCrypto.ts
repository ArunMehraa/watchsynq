const encoder = new TextEncoder()
export type RoomFileKind = 'gallery' | 'movie'
export type RoomKeyKind = RoomFileKind | 'chat'

function hex(bytes: Uint8Array<ArrayBuffer>) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

async function importRoomFileKey(room: string, session: string, secret: string, kind: RoomKeyKind) {
  const bytes = Uint8Array.from(secret.match(/../g) ?? [], part => Number.parseInt(part, 16))
  const [key, commitment] = await Promise.all([
    crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']),
    crypto.subtle.digest('SHA-256', encoder.encode(JSON.stringify(['synq-' + kind + '-key-v1', room, session, secret]))),
  ])
  return { key, commitment: hex(new Uint8Array(commitment)) }
}

export async function createRoomFileKey(room: string, session: string, kind: RoomKeyKind = 'gallery') {
  const secret = hex(crypto.getRandomValues(new Uint8Array(16)))
  const keys = await importRoomFileKey(room, session, secret, kind)
  return { ...keys, secret: secret.match(/.{8}/g)?.join('-') ?? secret }
}

export async function unlockRoomFileKey(room: string, session: string, commitment: string, input: string, kind: RoomKeyKind = 'gallery') {
  const secret = input.replace(/[\s-]/g, '').toLowerCase()
  if (!/^[0-9a-f]{32}$/.test(secret)) return null
  const keys = await importRoomFileKey(room, session, secret, kind)
  return keys.commitment === commitment ? keys.key : null
}

export type RoomFileTransfer = {
  room: string
  session: string
  id: string
  initiator: string
  owner: string
  purpose: 'upload' | 'download'
  image: string | null
}

type FrameType = 'challenge' | 'request' | 'photo' | 'receipt' | 'progress' | 'video-header' | 'video-range' | 'video-bytes'
const nonceLength = 12
export const roomFileFrameOverhead = nonceLength + 16

export function roomFileFrames(key: CryptoKey, transfer: RoomFileTransfer, challenge?: Uint8Array<ArrayBuffer>, media: RoomFileKind = 'gallery') {
  const context = [transfer.room, transfer.session, transfer.id, transfer.initiator, transfer.owner, transfer.purpose, transfer.image, challenge ? hex(challenge) : null]
  const additionalData = (kind: FrameType, index: number) =>
    encoder.encode(JSON.stringify(['synq-' + media + '-frame-v1', ...context, kind, index]))

  return {
    async seal(kind: FrameType, index: number, payload: BufferSource) {
      const iv = crypto.getRandomValues(new Uint8Array(nonceLength))
      const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: additionalData(kind, index) }, key, payload)
      const frame = new Uint8Array(iv.length + cipher.byteLength)
      frame.set(iv)
      frame.set(new Uint8Array(cipher), iv.length)
      return frame.buffer
    },
    open(kind: FrameType, index: number, frame: ArrayBuffer) {
      if (frame.byteLength < roomFileFrameOverhead) throw new Error('Incomplete encrypted frame.')
      return crypto.subtle.decrypt({
        name: 'AES-GCM', iv: new Uint8Array(frame, 0, nonceLength), additionalData: additionalData(kind, index),
      }, key, new Uint8Array(frame, nonceLength))
    },
  }
}
