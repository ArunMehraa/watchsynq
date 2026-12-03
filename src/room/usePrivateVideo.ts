import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { randomId } from '../lib/randomId'
import { createRoomFileKey, unlockRoomFileKey } from './roomFileCrypto'
import { exchangeRoomFile, maxPrivateVideo, privateVideoChannel, privateVideoTypes } from './roomFileTransfer'
import { maxProgressiveVideo, progressiveVideoChannel, receiveVideoRanges, serveVideoRanges } from './privateVideoRanges'
import { createPrivateVideoUrl, preparePrivateVideoWorker } from './privateVideoUrl'
import type { MediaSource } from './mediaSource'
import { currentIceServers } from './rtcConfig'
import type { PeerMessage } from './usePeerChannel'

type Manifest = { sourceId: string; session: string; owner: string; commitment: string; progressive?: true }
type HostedVideo = { manifest: Manifest; file: File; key: CryptoKey; secret: string }
type Connection = { pc: RTCPeerConnection; peer: string; timer: number; dispose?: () => void }
type ReceivedVideo = { session: string; file: File } | { session: string; url: string }
type Signal = (event: string, data: Record<string, unknown>) => void
type PrivateSource = Extract<MediaSource, { kind: 'local' }>

function readManifest(value: unknown): Manifest | null {
  if (!value || typeof value !== 'object') return null
  const { sourceId, session, owner, commitment, progressive } = value as Record<string, unknown>
  return typeof sourceId === 'string' && /^[a-f0-9]{64}$/.test(sourceId) &&
    typeof session === 'string' && /^[a-f0-9-]{36}$/.test(session) &&
    typeof owner === 'string' && /^[a-f0-9-]{36}$/.test(owner) &&
    typeof commitment === 'string' && /^[a-f0-9]{64}$/.test(commitment)
    ? { sourceId, session, owner, commitment, ...(progressive === true ? { progressive: true as const } : {}) } : null
}

export async function preparePrivateVideo(room: string, sender: string, original: File) {
  const type = privateVideoTypes.has(original.type) ? original.type
    : /\.mp4$/i.test(original.name) ? 'video/mp4' : /\.webm$/i.test(original.name) ? 'video/webm' : ''
  if (!type || original.size < 1 || original.size > maxProgressiveVideo) {
    throw new Error('Choose an MP4 or WebM up to 2 GiB for encrypted sharing.')
  }
  const session = randomId()
  const sourceId = randomId().replace(/-/g, '') + randomId().replace(/-/g, '')
  const { key, commitment, secret } = await createRoomFileKey(room, session, 'movie')
  const source: PrivateSource = { kind: 'local', digest: sourceId, name: 'Private video', privateFile: true }
  const file = new File([original], 'Private video', { type })
  const manifest: Manifest = { sourceId, session, owner: sender, commitment }
  if (file.size > maxPrivateVideo) manifest.progressive = true
  return { source, video: { manifest, file, key, secret } }
}

// Keep the encrypted file transport on its own data connection.
async function localDescription(pc: RTCPeerConnection, description: RTCSessionDescriptionInit) {
  await pc.setLocalDescription(description)
  if (pc.iceGatheringState !== 'complete') await new Promise<void>(resolve => {
    const finish = () => {
      window.clearTimeout(timer)
      pc.removeEventListener('icegatheringstatechange', check)
      pc.removeEventListener('connectionstatechange', check)
      resolve()
    }
    const check = () => {
      if (pc.iceGatheringState === 'complete' || pc.connectionState === 'closed') finish()
    }
    const timer = window.setTimeout(finish, 4500)
    pc.addEventListener('icegatheringstatechange', check)
    pc.addEventListener('connectionstatechange', check)
    check()
  })
  return pc.localDescription?.toJSON()
}

export function usePrivateVideo(room: string, host: boolean, sender: string, sourceId: string | undefined, online: boolean, send: Signal) {
  const [hosted, setHosted] = useState<HostedVideo | null>(null)
  const [remote, setRemote] = useState<Manifest | null>(null)
  const [access, setAccess] = useState<{ session: string; commitment: string; key: CryptoKey } | null>(null)
  const [received, setReceived] = useState<ReceivedVideo | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState('')
  const live = useRef<HostedVideo | null>(null)
  const remoteManifest = useRef<Manifest | null>(null)
  const links = useRef(new Map<string, Connection>())
  const requestId = useRef('')
  const rotation = useRef(0)

  const manifest = host ? hosted?.manifest : remote
  const active = manifest?.sourceId === sourceId ? manifest : undefined
  const session = active?.session
  const commitment = active?.commitment
  const key = access?.session === session && access?.commitment === commitment ? access?.key : undefined

  const close = useCallback((id: string) => {
    const link = links.current.get(id)
    if (!link) return
    links.current.delete(id)
    window.clearTimeout(link.timer)
    link.dispose?.()
    link.pc.close()
  }, [])

  const closeAll = useCallback(() => { links.current.forEach((_, id) => close(id)) }, [close])

  useEffect(() => () => { rotation.current++ }, [])

  useEffect(() => {
    requestId.current = ''
    setProgress(null)
    setError('')
    setAccess(current => current?.session === session && current?.commitment === commitment ? current : null)
    setReceived(null)
    return () => {
      requestId.current = ''
      closeAll()
    }
  }, [session, commitment, closeAll])

  const serve = useCallback((video: HostedVideo | null) => {
    rotation.current++
    closeAll()
    live.current = video
    setHosted(video)
  }, [closeAll])

  useEffect(() => {
    if (live.current && (!host || live.current.manifest.sourceId !== sourceId)) serve(null)
  }, [host, sourceId, serve])

  const announce = useCallback((value: unknown) => {
    const next = readManifest(value)
    remoteManifest.current = next
    setRemote(previous => previous?.session === next?.session && previous?.commitment === next?.commitment &&
      previous?.sourceId === next?.sourceId && previous?.owner === next?.owner &&
      previous?.progressive === next?.progressive ? previous : next)
  }, [])

  async function rotateKey() {
    const video = live.current
    if (!video) return
    serve(null)
    const attempt = rotation.current
    try {
      const session = randomId()
      const { key, commitment, secret } = await createRoomFileKey(room, session, 'movie')
      if (attempt === rotation.current) serve({ ...video, key, secret, manifest: { ...video.manifest, session, commitment } })
    } catch {
      if (attempt === rotation.current) setError('Could not replace the video key.')
    }
  }

  async function unlock(input: string) {
    if (!active || host) return false
    const matches = () => remoteManifest.current?.session === active.session && remoteManifest.current.commitment === active.commitment
    try {
      const key = await unlockRoomFileKey(room, active.session, active.commitment, input, 'movie')
      if (!matches()) return false
      if (!key) { setError('This key does not match the current video.'); return false }
      setError('')
      setAccess({ session: active.session, commitment: active.commitment, key })
      return true
    } catch {
      if (matches()) setError('Could not unlock the video in this browser.')
      return false
    }
  }

  function connect(id: string, peer: string, timeout: () => void) {
    const link: Connection = { pc: new RTCPeerConnection({ iceServers: currentIceServers() }), peer, timer: 0 }
    links.current.set(id, link)
    const touch = () => {
      if (links.current.get(id) !== link) return
      window.clearTimeout(link.timer)
      link.timer = window.setTimeout(() => { timeout(); close(id) }, 45000)
    }
    touch()
    link.pc.addEventListener('connectionstatechange', () => {
      if (link.pc.connectionState === 'failed' && links.current.get(id) === link) { timeout(); close(id) }
    })
    return { link, touch, ready: () => window.clearTimeout(link.timer) }
  }

  async function download() {
    if (host || !active || !key || !online || requestId.current || received?.session === session) return
    const id = randomId()
    requestId.current = id
    setError('')
    setProgress(0)
    const finish = (message: string, flush = false) => {
      if (requestId.current !== id) return
      requestId.current = ''
      setProgress(null)
      setError(message)
      if (active.progressive) setReceived(null)
      if (flush) window.setTimeout(() => close(id), 2000)
      else close(id)
    }
    if (active.progressive) {
      try { await preparePrivateVideoWorker() } catch (cause) {
        finish(cause instanceof Error ? cause.message : 'Could not activate the private video player.')
        return
      }
      if (requestId.current !== id) return
    }
    try {
      const { link, touch, ready } = connect(id, active.owner, () => finish('Video transfer timed out. Try again.'))
      const channel = link.pc.createDataChannel(active.progressive ? progressiveVideoChannel : privateVideoChannel)
      const transfer = { room, session: active.session, id, initiator: sender, owner: active.owner,
        purpose: 'download' as const, image: active.sourceId }
      if (active.progressive) {
        let playback: ReturnType<typeof createPrivateVideoUrl> | undefined
        const stop = receiveVideoRanges({ channel, key, transfer, ready, failed: finish }, source => {
          if (requestId.current !== id || remoteManifest.current?.session !== active.session) { close(id); return }
          playback = createPrivateVideoUrl(source)
          setReceived({ session: active.session, url: playback.url })
          setProgress(null)
        })
        link.dispose = () => { playback?.dispose(); stop() }
      } else {
        exchangeRoomFile({
          channel, key, media: 'movie', initiate: true, transfer, progress: touch, done: finish,
          onBytes: (bytes, total) => { if (requestId.current === id) setProgress(Math.floor(100 * bytes / total)) },
          receive: blob => {
            if (requestId.current !== id || remoteManifest.current?.session !== active.session) return false
            setReceived({ session: active.session, file: new File([blob], 'Private video', { type: blob.type }) })
            return true
          },
        })
      }
      const description = await localDescription(link.pc, await link.pc.createOffer())
      if (description && requestId.current === id) send('private-video-offer', { to: active.owner, session, id, description })
    } catch { finish('Could not connect for the encrypted video. Try again.') }
  }

  const beginDownload = useEffectEvent(download)
  useEffect(() => {
    if (online && key) void beginDownload()
    else if (!online && requestId.current) {
      const id = requestId.current
      requestId.current = ''
      close(id)
      setProgress(null)
      setReceived(current => current && 'url' in current ? null : current)
    }
  }, [online, key, session, close])

  async function receiveSignal({ event, sender: peer, data }: PeerMessage) {
    if (!online || (event !== 'private-video-offer' && event !== 'private-video-answer') || !active ||
      data.to !== sender || data.session !== active.session || typeof data.id !== 'string' || !/^[0-9a-f-]{36}$/.test(data.id)) return
    const description = data.description as RTCSessionDescriptionInit | undefined
    if (typeof description?.sdp !== 'string' || description.sdp.length > 32000) return
    const media = description.sdp.split(/\r?\n/).filter(line => line.startsWith('m='))
    if (media.length !== 1 || !media[0]?.startsWith('m=application ')) return
    const id = data.id
    if (event === 'private-video-answer' && !host && description.type === 'answer') {
      const link = links.current.get(id)
      if (!link || link.peer !== peer || link.pc.signalingState !== 'have-local-offer') return
      try { await link.pc.setRemoteDescription(description) } catch {
        close(id)
        if (requestId.current === id) {
          requestId.current = ''
          setProgress(null)
          setReceived(null)
          setError('Could not accept the video connection. Try again.')
        }
      }
      return
    }
    const video = live.current
    if (!host || description.type !== 'offer' || !video || video.manifest.session !== session ||
      links.current.has(id) || links.current.size >= 8) return

    let opened = false
    try {
      const { link, touch, ready } = connect(id, peer, () => undefined)
      const expectedChannel = video.manifest.progressive ? progressiveVideoChannel : privateVideoChannel
      link.pc.ondatachannel = ({ channel }) => {
        if (opened || channel.label !== expectedChannel || live.current !== video) { channel.close(); return }
        opened = true
        const transfer = { room, session: video.manifest.session, id, initiator: peer, owner: sender,
          purpose: 'download' as const, image: video.manifest.sourceId }
        if (video.manifest.progressive) serveVideoRanges({ channel, key: video.key, transfer, ready, failed: () => close(id) }, video.file)
        else exchangeRoomFile({
          channel, key: video.key, media: 'movie', initiate: false, file: video.file, transfer,
          progress: touch, done: () => close(id),
        })
      }
      await link.pc.setRemoteDescription(description)
      const answer = await localDescription(link.pc, await link.pc.createAnswer())
      if (answer && links.current.get(id) === link) send('private-video-answer', { to: peer, session, id, description: answer })
    } catch { close(id) }
  }

  const playback = received?.session === session ? received : null
  return {
    manifest: active, secret: host && active ? hosted?.secret : undefined,
    file: playback && 'file' in playback ? playback.file : null,
    url: playback && 'url' in playback ? playback.url : null,
    progressive: Boolean(active?.progressive), available: Boolean(active), unlocked: Boolean(key), progress, error, serve, announce, rotateKey, unlock, download, receiveSignal,
  }
}
