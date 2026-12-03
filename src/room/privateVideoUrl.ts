import { randomId } from '../lib/randomId'
import { videoBlockSize, type VideoRangeSource } from './privateVideoRanges'

const videoPath = '/_synq-private-video/'
const maxBlocks = 16
const maxReaders = 8

export async function preparePrivateVideoWorker() {
  if (!('serviceWorker' in navigator) || typeof ReadableStream === 'undefined') {
    throw new Error('This browser cannot stream larger encrypted videos.')
  }
  const workers = navigator.serviceWorker
  await workers.register('/sw.js')
  await new Promise<void>((resolve, reject) => {
    let port: MessagePort | undefined
    let finished = false
    const finish = (error?: Error) => {
      if (finished) return
      finished = true
      window.clearTimeout(timer)
      workers.removeEventListener('controllerchange', probe)
      port?.close()
      if (error) reject(error)
      else resolve()
    }
    const probe = () => {
      const worker = workers.controller
      if (!worker) return
      port?.close()
      const channel = new MessageChannel()
      port = channel.port1
      port.onmessage = ({ data }) => { if (data === 'synq-private-video-v1') finish() }
      try { worker.postMessage('synq-private-video-probe', [channel.port2]) }
      catch { finish(new Error('Could not connect to the private video player.')) }
    }
    const timer = window.setTimeout(() => finish(new Error('Reload Synq to activate the private video player.')), 6000)
    workers.addEventListener('controllerchange', probe)
    probe()
  })
}

export function createPrivateVideoUrl(source: VideoRangeSource) {
  const id = randomId()
  const workers = navigator.serviceWorker
  const cache = new Map<number, ArrayBuffer>()
  const pending = new Map<number, Promise<ArrayBuffer>>()
  const readers = new Set<MessagePort>()
  let queue = Promise.resolve()
  let disposed = false

  function fetchBlock(block: number) {
    const cached = cache.get(block)
    if (cached) {
      cache.delete(block)
      cache.set(block, cached)
      return Promise.resolve(cached)
    }
    const underway = pending.get(block)
    if (underway) return underway
    const result = queue.then(async () => {
      if (disposed) throw new Error('Private video closed.')
      const bytes = await source.readBlock(block)
      if (disposed) throw new Error('Private video closed.')
      cache.set(block, bytes)
      if (cache.size > maxBlocks) {
        const first = cache.keys().next().value
        if (first !== undefined) cache.delete(first)
      }
      return bytes
    }).finally(() => { pending.delete(block) })
    pending.set(block, result)
    queue = result.then(() => undefined, () => undefined)
    return result
  }

  function closeReader(port: MessagePort) {
    readers.delete(port)
    port.close()
  }

  function receive({ source: worker, data, ports }: MessageEvent) {
    if (disposed || worker !== workers.controller || data?.type !== 'synq-private-video-open' || data.id !== id) return
    const port = ports[0]
    if (!port) return
    if (readers.size >= maxReaders) {
      port.postMessage({ type: 'error' })
      port.close()
      return
    }
    readers.add(port)
    let reading = false
    port.onmessage = ({ data }) => {
      if (data?.type === 'close') { closeReader(port); return }
      if (reading || data?.type !== 'pull' || !Number.isSafeInteger(data.offset) || !Number.isSafeInteger(data.length) ||
        data.offset < 0 || data.offset >= source.size || data.length < 1 || data.length > source.size - data.offset) {
        port.postMessage({ type: 'error' })
        closeReader(port)
        return
      }
      reading = true
      const start = data.offset % videoBlockSize
      const length = Math.min(data.length, videoBlockSize - start)
      void fetchBlock(Math.floor(data.offset / videoBlockSize)).then(bytes => {
        if (!readers.has(port)) return
        const part = bytes.slice(start, start + length)
        port.postMessage({ type: 'bytes', data: part }, [part])
      }).catch(() => {
        if (!readers.has(port)) return
        port.postMessage({ type: 'error' })
        closeReader(port)
      }).finally(() => { reading = false })
    }
    port.postMessage({ type: 'metadata', size: source.size, mime: source.type })
  }

  workers.addEventListener('message', receive)
  return {
    url: videoPath + id,
    dispose() {
      disposed = true
      workers.removeEventListener('message', receive)
      readers.forEach(port => { port.postMessage({ type: 'error' }); closeReader(port) })
      cache.clear()
    },
  }
}
