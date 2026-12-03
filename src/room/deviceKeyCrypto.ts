import type { RoomKeyKind } from './roomFileCrypto'

const text = new TextEncoder()
const decoder = new TextDecoder()

export type DeviceIdentity = { privateKey: CryptoKey; publicKey: string }
export type RoomKeyContext = { kind: RoomKeyKind; session: string; commitment: string }

export function encodeDeviceBytes(bytes: Uint8Array<ArrayBuffer>) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function decodeDeviceBytes(value: string) {
  const bytes = Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0))
  if (encodeDeviceBytes(bytes) !== value) throw new Error('Invalid key encoding.')
  return bytes
}

export async function makeDeviceIdentity(): Promise<DeviceIdentity> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
  const publicKey = encodeDeviceBytes(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)))
  return { publicKey, privateKey: pair.privateKey }
}

async function wrappingKey(identity: DeviceIdentity, peerPublic: string, room: string, context: RoomKeyContext,
  from: string, to: string) {
  const peer = await crypto.subtle.importKey('raw', decodeDeviceBytes(peerPublic), { name: 'ECDH', namedCurve: 'P-256' }, false, [])
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, identity.privateKey, 256)
  const hkdf = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey'])
  const transcript = text.encode(JSON.stringify(['synq-device-file-key-v1', room, context.kind, context.session,
    context.commitment, from, to]))
  const salt = await crypto.subtle.digest('SHA-256', transcript)
  const key = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: transcript }, hkdf,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  return { key, transcript }
}

export async function sealDeviceRoomKey(identity: DeviceIdentity, recipient: string, room: string, context: RoomKeyContext, value: string) {
  const secret = value.replace(/-/g, '')
  if (!/^[0-9a-f]{32}$/.test(secret)) throw new Error('Invalid room key.')
  const { key, transcript } = await wrappingKey(identity, recipient, room, context, identity.publicKey, recipient)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: transcript }, key, text.encode(secret)))
  const envelope = new Uint8Array(iv.length + ciphertext.length)
  envelope.set(iv)
  envelope.set(ciphertext, iv.length)
  return encodeDeviceBytes(envelope)
}

export async function openDeviceRoomKey(identity: DeviceIdentity, publisher: string, room: string, context: RoomKeyContext, value: string) {
  const envelope = decodeDeviceBytes(value)
  if (envelope.length !== 60) throw new Error('Invalid room key envelope.')
  const { key, transcript } = await wrappingKey(identity, publisher, room, context, publisher, identity.publicKey)
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: envelope.subarray(0, 12), additionalData: transcript },
    key, envelope.subarray(12))
  const secret = decoder.decode(plain)
  if (!/^[0-9a-f]{32}$/.test(secret)) throw new Error('Invalid room key.')
  return secret
}
