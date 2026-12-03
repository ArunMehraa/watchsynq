import { roomFileFrameOverhead, roomFileFrames, type RoomFileTransfer, type RoomFileKind } from './roomFileCrypto'

export const galleryImageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])
export const maxGalleryImage = 16 * 1024 * 1024
export const galleryChannel = 'synq-encrypted-photo-v1'
export const privateVideoChannel = 'synq-encrypted-video-v1'
export const privateVideoTypes = new Set(['video/mp4', 'video/webm'])
export const maxPrivateVideo = 128 * 1024 * 1024

const chunkSize = 12288
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const maxGalleryPending = maxGalleryImage + (Math.ceil(maxGalleryImage / chunkSize) + 3) * roomFileFrameOverhead + 256

const movieWindow = 24

async function waitForBuffer(channel: RTCDataChannel) {
  if (channel.bufferedAmount <= 192000) return
  await new Promise<void>((resolve, reject) => {
    const finish = (ok: boolean) => {
      channel.removeEventListener('bufferedamountlow', ready)
      channel.removeEventListener('close', closed)
      if (ok) resolve()
      else reject(new Error('Transfer closed.'))
    }
    const ready = () => finish(true)
    const closed = () => finish(false)
    channel.addEventListener('bufferedamountlow', ready)
    channel.addEventListener('close', closed)
    if (channel.readyState !== 'open') closed()
    else if (channel.bufferedAmount <= channel.bufferedAmountLowThreshold) ready()
  })
}

type TransferOptions = {
  channel: RTCDataChannel
  key: CryptoKey
  transfer: RoomFileTransfer
  initiate: boolean
  media?: RoomFileKind
  onBytes?: (received: number, total: number) => void
  file?: Blob
  receive?: (blob: Blob) => boolean
  progress: () => void
  done: (error: string, flush?: boolean) => void
}

export function exchangeRoomFile({
  channel, key, transfer, initiate, file, receive, progress, done, media = 'gallery', onBytes,
}: TransferOptions) {
  const movie = media === 'movie'
  const maxPending = movie ? (movieWindow + 3) * (chunkSize + roomFileFrameOverhead) : maxGalleryPending
  const maxSize = movie ? maxPrivateVideo : maxGalleryImage
  const types = movie ? privateVideoTypes : galleryImageTypes
  let frames = roomFileFrames(key, transfer, undefined, media)
  let windowAck: { index: number; resolve: () => void } | null = null
  let authorized = false
  let finished = false
  let pending = 0
  let queue = Promise.resolve()
  let header: { type: string; size: number } | null = null
  let received = 0
  let index = 0
  const parts: ArrayBuffer[] = []

  function finish(error = '', flush = false) {
    if (finished) return
    finished = true
    parts.length = 0
    windowAck?.resolve()
    windowAck = null
    done(error, flush)
  }

  async function send(kind: 'challenge' | 'request' | 'photo' | 'receipt' | 'progress', index: number, payload: BufferSource) {
    await waitForBuffer(channel)
    const frame = await frames.seal(kind, index, payload)
    channel.send(frame)
    progress()
  }

  async function writeFile(blob: Blob) {
    await send('photo', 0, encoder.encode(JSON.stringify({ type: blob.type, size: blob.size })))
    for (let offset = 0; offset < blob.size; offset += chunkSize) {
      if (finished) return
      const frameIndex = 1 + offset / chunkSize
      const bytes = await blob.slice(offset, offset + chunkSize).arrayBuffer()
      const drained = movie && frameIndex % movieWindow === 0 && offset + bytes.byteLength < blob.size
        ? new Promise<void>(resolve => { windowAck = { index: frameIndex, resolve } })
        : null
      await send('photo', frameIndex, bytes)
      if (!movie && (frameIndex % movieWindow === 0 || offset + bytes.byteLength === blob.size)) onBytes?.(offset + bytes.byteLength, blob.size)
      if (drained) await drained
    }
  }

  async function handle(frame: ArrayBuffer) {
    if (finished) return
    if (!authorized && initiate) {
      const challenge = new Uint8Array(await frames.open('challenge', 0, frame))
      if (challenge.length !== 16) throw new Error('Invalid transfer challenge.')
      frames = roomFileFrames(key, transfer, challenge, media)
      authorized = true
      await send('request', 0, new Uint8Array([1]))
      if (file) void writeFile(file).catch(fail)
      return
    }
    if (!authorized) {
      const request = new Uint8Array(await frames.open('request', 0, frame))
      if (request.length !== 1 || request[0] !== 1) throw new Error('Invalid transfer authorization.')
      authorized = true
      progress()
      if (file) void writeFile(file).catch(fail)
      return
    }
    if (file) {
      if (windowAck) {
        const ack = windowAck
        const proof = new Uint8Array(await frames.open('progress', ack.index, frame))
        if (proof.length !== 1 || proof[0] !== 1) throw new Error('Invalid transfer progress.')
        windowAck = null
        progress()
        ack.resolve()
        return
      }
      const receipt = new Uint8Array(await frames.open('receipt', 0, frame))
      if (receipt.length !== 1 || (receipt[0] !== 0 && receipt[0] !== 1)) throw new Error('Invalid transfer receipt.')
      finish(receipt[0] === 1 ? '' : movie ? 'The viewer could not keep the video.' : 'The photo gallery is full.')
      return
    }
    const payload = await frames.open('photo', index++, frame)
    if (finished) return
    progress()
    if (!header) {
      if (payload.byteLength > 256) throw new Error('Invalid file header.')
      const value = JSON.parse(decoder.decode(payload))
      if (!types.has(value.type) || !Number.isInteger(value.size) || value.size < 1 || value.size > maxSize) {
        throw new Error('Unsupported file.')
      }
      header = { type: value.type, size: value.size }
      return
    }

    if (payload.byteLength !== Math.min(chunkSize, header.size - received)) throw new Error('Invalid file chunk.')
    parts.push(payload)
    received += payload.byteLength
    if (received === header.size || (index - 1) % movieWindow === 0) onBytes?.(received, header.size)
    if (received === header.size) {
      const accepted = receive?.(new Blob(parts, { type: header.type })) ?? false
      await send('receipt', 0, new Uint8Array([accepted ? 1 : 0]))
      finish('', true)
    } else if (movie && (index - 1) % movieWindow === 0) {
      await send('progress', index - 1, new Uint8Array([1]))
    }
  }

  const fail = () => finish('Could not verify the encrypted ' + (movie ? 'video' : 'image') + ' transfer. Try again.')
  channel.binaryType = 'arraybuffer'
  channel.bufferedAmountLowThreshold = 65536
  channel.onclose = () => finish('Transfer disconnected. Try again.')
  channel.onerror = fail
  channel.onmessage = ({ data }) => {
    if (finished) return
    if (!(data instanceof ArrayBuffer) || data.byteLength > chunkSize + roomFileFrameOverhead || data.byteLength < roomFileFrameOverhead ||
      pending + data.byteLength > maxPending) {
      fail()
      return
    }
    const frame = data
    pending += frame.byteLength
    queue = queue.then(() => handle(frame)).catch(fail).finally(() => { pending -= frame.byteLength })
  }

  if (!initiate) {
    const challenge = crypto.getRandomValues(new Uint8Array(16))
    const begin = () => {
      void send('challenge', 0, challenge).then(() => { frames = roomFileFrames(key, transfer, challenge, media) }).catch(fail)
    }
    if (channel.readyState === 'open') begin()
    else channel.onopen = begin
  }
}
