import { roomFileFrameOverhead, roomFileFrames, type RoomFileTransfer } from './roomFileCrypto'
import { privateVideoTypes } from './roomFileTransfer'

export const progressiveVideoChannel = 'synq-encrypted-video-ranges-v1'
export const maxProgressiveVideo = 2 * 1024 ** 3

const frameSize = 12288
const framesPerBlock = 48
export const videoBlockSize = frameSize * framesPerBlock
const encoder = new TextEncoder()
const decoder = new TextDecoder()

type Metadata = { type: string; size: number }
export type VideoRangeSource = Metadata & { readBlock: (block: number) => Promise<ArrayBuffer> }

type RangeLink = {
  channel: RTCDataChannel
  key: CryptoKey
  transfer: RoomFileTransfer
  ready: () => void
  failed: (message: string) => void
}

function expectProof(bytes: ArrayBuffer) {
  if (bytes.byteLength !== 1 || new Uint8Array(bytes)[0] !== 1) throw new Error('Invalid video authorization.')
}

export function serveVideoRanges({ channel, key, transfer, ready, failed }: RangeLink, file: File) {
  const handshake = roomFileFrames(key, transfer, undefined, 'movie')
  const challenge = crypto.getRandomValues(new Uint8Array(16))
  const frames = roomFileFrames(key, transfer, challenge, 'movie')
  let authorized = false
  let handling = false
  let sequence = 0
  let stopped = false

  function stop() {
    if (stopped) return
    stopped = true
    failed('The encrypted video connection closed.')
  }

  async function handle(bytes: ArrayBuffer) {
    if (!authorized) {
      expectProof(await frames.open('request', 0, bytes))
      const header = encoder.encode(JSON.stringify({ type: file.type, size: file.size }))
      channel.send(await frames.seal('video-header', 0, header))
      authorized = true
      ready()
      return
    }
    const request = await frames.open('video-range', sequence, bytes)
    if (request.byteLength !== 4) throw new Error('Invalid video range.')
    const first = new DataView(request).getUint32(0) * videoBlockSize
    if (first >= file.size) throw new Error('Range exceeds the video size.')

    const end = Math.min(first + videoBlockSize, file.size)
    for (let offset = first; offset < end && !stopped; offset += frameSize) {
      const chunk = await file.slice(offset, Math.min(end, offset + frameSize)).arrayBuffer()
      const index = sequence * framesPerBlock + (offset - first) / frameSize
      channel.send(await frames.seal('video-bytes', index, chunk))
    }
    sequence++
  }

  channel.binaryType = 'arraybuffer'
  channel.onclose = stop
  channel.onerror = stop
  channel.onmessage = ({ data }) => {
    if (stopped) return
    if (handling || !(data instanceof ArrayBuffer) || data.byteLength > 4 + roomFileFrameOverhead) { stop(); return }
    handling = true
    void handle(data).catch(stop).finally(() => { handling = false })
  }
  const open = () => {
    void handshake.seal('challenge', 0, challenge).then(frame => channel.send(frame)).catch(stop)
  }
  if (channel.readyState === 'open') open()
  else channel.onopen = open
}

type PendingBlock = {
  output: Uint8Array<ArrayBuffer>
  received: number
  index: number
  timer: number
  resolve: (bytes: ArrayBuffer) => void
  reject: (error: Error) => void
}

export function receiveVideoRanges(
  { channel, key, transfer, ready, failed }: RangeLink, connected: (source: VideoRangeSource) => void,
) {
  const handshake = roomFileFrames(key, transfer, undefined, 'movie')
  let frames: ReturnType<typeof roomFileFrames> | null = null
  let metadata: Metadata | null = null
  let sequence = 0
  let pending: PendingBlock | null = null
  let stopped = false
  let queued = 0
  let queue = Promise.resolve()

  function stop(message: string) {
    if (stopped) return
    stopped = true
    if (pending) {
      window.clearTimeout(pending.timer)
      pending.reject(new Error(message))
      pending = null
    }
    failed(message)
  }

  function readBlock(block: number) {
    const start = block * videoBlockSize
    if (!frames || !metadata || stopped || pending || !Number.isInteger(block) || start < 0 || start >= metadata.size) {
      return Promise.reject(new Error('This video range is unavailable.'))
    }
    const length = Math.min(videoBlockSize, metadata.size - start)
    const request = new DataView(new ArrayBuffer(4))
    request.setUint32(0, block)
    const promise = new Promise<ArrayBuffer>((resolve, reject) => {
      pending = {
        output: new Uint8Array(length), received: 0, index: 0, resolve, reject,
        timer: window.setTimeout(() => stop('The video range took too long to arrive.'), 30000),
      }
    })
    void frames.seal('video-range', sequence, request).then(frame => channel.send(frame))
      .catch(() => stop('Could not request the video range.'))
    return promise
  }

  async function handle(bytes: ArrayBuffer) {
    if (stopped) return
    if (!frames) {
      const challenge = new Uint8Array(await handshake.open('challenge', 0, bytes))
      if (challenge.length !== 16) throw new Error('Invalid video challenge.')
      frames = roomFileFrames(key, transfer, challenge, 'movie')
      channel.send(await frames.seal('request', 0, new Uint8Array([1])))
      return
    }
    if (!metadata) {
      const header = await frames.open('video-header', 0, bytes)
      if (header.byteLength > 256) throw new Error('Invalid video header.')
      const { type, size } = JSON.parse(decoder.decode(header))
      if (!privateVideoTypes.has(type) || !Number.isSafeInteger(size) || size < 1 || size > maxProgressiveVideo) {
        throw new Error('Unsupported video.')
      }
      metadata = { type, size }
      if (stopped) return
      ready()
      connected({ ...metadata, readBlock })
      return
    }

    const block = pending
    if (!block) throw new Error('Unexpected video bytes.')
    const chunk = await frames.open('video-bytes', sequence * framesPerBlock + block.index++, bytes)
    if (stopped) return
    if (chunk.byteLength !== Math.min(frameSize, block.output.length - block.received)) throw new Error('Invalid video chunk.')
    block.output.set(new Uint8Array(chunk), block.received)
    block.received += chunk.byteLength
    if (block.received === block.output.length) {
      window.clearTimeout(block.timer)
      pending = null
      sequence++
      block.resolve(block.output.buffer)
    }
  }

  channel.binaryType = 'arraybuffer'
  channel.onclose = () => stop('The encrypted video connection closed.')
  channel.onerror = () => stop('The encrypted video connection failed.')
  channel.onmessage = ({ data }) => {
    if (stopped) return
    if (!(data instanceof ArrayBuffer) || data.byteLength < roomFileFrameOverhead ||
      data.byteLength > frameSize + roomFileFrameOverhead || queued >= framesPerBlock + 2) {
      stop('Could not verify the encrypted video range.')
      return
    }
    queued++
    queue = queue.then(() => handle(data)).catch(() => stop('Could not verify the encrypted video range.'))
      .finally(() => { queued-- })
  }
  return () => stop('The encrypted video connection closed.')
}
