import { useCallback, useEffect, useRef, useState } from 'react'
import type { PeerMessage } from './usePeerChannel'
import { openRoomMovie } from './captureRoomMovie'
import { currentIceServers } from './rtcConfig'
import { bufferScreenReceiver, monitorScreenSender, prioritizeAudio } from './screenAdaptation'
import { publishScreen, sfuEnabled, watchScreen } from './sfuScreen'
import type { ScreenShareQuality } from './StageModeChooser'
import { voiceOpusDescription } from './voiceOpus'

type Signal = (event: string, data: Record<string, unknown>) => void
type ShareMode = 'direct' | 'relay'
type Share = { id: string; session: string; name: string; mode: ShareMode; movie?: string; finished?: boolean }
type Link = { connection: RTCPeerConnection; candidates: RTCIceCandidateInit[]; dispose?: () => void }
type MovieShare = ReturnType<typeof openRoomMovie>

async function setScreenDescription(connection: RTCPeerConnection, description: RTCSessionDescriptionInit) {
  const stereo = voiceOpusDescription(description, 128_000, true)
  // Some engines accept Opus parameters in signaling but restrict local SDP edits.
  await connection.setLocalDescription(stereo).catch(() => connection.setLocalDescription(description))
  return voiceOpusDescription(connection.localDescription?.toJSON() ?? stereo, 128_000, true)
}

export function useScreenShare(roomId: string, sender: string, name: string, active: boolean, send: Signal) {
  const [share, setShare] = useState<Share | null>(null)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [error, setError] = useState('')
  const [movie, setMovie] = useState<HTMLVideoElement | null>(null)
  const [starting, setStarting] = useState(false)
  const advertised = useRef(new Map<string, Share & { expires: number }>())
  const selected = useRef<Share | null>(null)
  const [mode, setMode] = useState<ShareMode>('direct')
  const localMode = useRef<ShareMode>('direct')
  const relayPublish = useRef<AbortController | null>(null)
  const relayWatch = useRef<AbortController | null>(null)
  const reconnectAttempts = useRef(new Map<string, number>())
  const retryTimers = useRef(new Map<string, number>())
  const local = useRef<MediaStream | null>(null)
  const localSession = useRef('')
  const endedSessions = useRef(new Set<string>())
  const localMovie = useRef<MovieShare | null>(null)
  const startingRef = useRef(false)
  const mounted = useRef(false)
  const links = useRef(new Map<string, Link>())
  const pendingCandidates = useRef(new Map<string, RTCIceCandidateInit[]>())

  const releaseMovie = useCallback(() => {
    const file = localMovie.current
    if (!file) return
    localMovie.current = null
    file.dispose()
    if (mounted.current) setMovie(null)
  }, [])

  const announce = useCallback(() => {
    send('screen-live', { session: localSession.current, name, mode: localMode.current, movie: localMovie.current?.name, finished: localMovie.current?.video.ended })
  }, [send, name])

  const close = useCallback((id: string) => {
    window.clearTimeout(retryTimers.current.get(id))
    retryTimers.current.delete(id)
    links.current.get(id)?.dispose?.()
    links.current.get(id)?.connection.close()
    links.current.delete(id)
    pendingCandidates.current.delete(id)
  }, [])

  const watch = useCallback((next: Share) => {
    if (next.mode === 'direct') { send('screen-request', { to: next.id }); return }
    const controller = new AbortController()
    relayWatch.current?.abort()
    relayWatch.current = controller
    if (!sfuEnabled) { setError('Relay mode is unavailable in this installation.'); return }
    void watchScreen(roomId, sender, next.id, controller.signal, setStream).catch(() => {
      if (!controller.signal.aborted) setError('Could not connect to the relay. Retry or ask the sharer to use direct mode.')
    })
  }, [roomId, sender, send])

  const pickShare = useCallback(() => {
    const now = Date.now()
    for (const [id, item] of advertised.current) if (item.expires < now) advertised.current.delete(id)
    const next = local.current ? { id: sender, session: localSession.current, name, mode: localMode.current, movie: localMovie.current?.name, finished: localMovie.current?.video.ended }
      : [...advertised.current.values()].sort((a, b) => a.id.localeCompare(b.id))[0] ?? null
    if (selected.current?.session === next?.session) {
      if (next && selected.current?.finished !== next.finished) {
        selected.current = next
        setShare(next)
      }
      return
    }
    if (selected.current && selected.current.id !== sender) {
      close(selected.current.id)
      reconnectAttempts.current.delete(selected.current.id)
    }
    relayWatch.current?.abort()
    relayWatch.current = null
    selected.current = next
    setShare(next)
    setStream(next?.id === sender ? local.current : null)
    setError('')
    if (next && next.id !== sender) watch(next)
  }, [sender, name, close, watch])

  const stop = useCallback(() => {
    const running = local.current
    local.current = null
    relayPublish.current?.abort()
    relayPublish.current = null
    running?.getTracks().forEach(track => track.stop())
    releaseMovie()
    if (running) send('screen-stop', {})
    links.current.forEach((_, id) => close(id))
    pickShare()
  }, [close, pickShare, releaseMovie, send])

  const stopSession = useCallback((session: string) => {
    const ended = endedSessions.current
    if (ended.has(session)) return
    ended.add(session)
    if (ended.size > 32) {
      const first = ended.values().next().value
      if (first) ended.delete(first)
    }
    if (local.current && localSession.current === session) { stop(); return }
    for (const [id, share] of advertised.current) {
      if (share.session === session) advertised.current.delete(id)
    }
    pickShare()
  }, [pickShare, stop])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      const running = local.current
      local.current = null
      relayPublish.current?.abort()
      relayWatch.current?.abort()
      running?.getTracks().forEach(track => track.stop())
      releaseMovie()
      if (running) send('screen-stop', {})
      links.current.forEach((_, id) => close(id))
      advertised.current.clear()
      selected.current = null
    }
  }, [close, releaseMovie, send])

  useEffect(() => {
    if (share?.id !== sender) return
    const confirmLeave = (event: BeforeUnloadEvent) => {
      if (!local.current?.getTracks().some(track => track.readyState === 'live')) return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', confirmLeave)
    return () => window.removeEventListener('beforeunload', confirmLeave)
  }, [sender, share?.id])

  useEffect(() => {
    if (!active) return
    send('screen-discover', {})
    const timer = window.setInterval(() => {
      if (local.current) announce()
      pickShare()
    }, 3500)
    return () => window.clearInterval(timer)
  }, [active, announce, pickShare, send])

  const screenUnavailable = !window.isSecureContext
    ? 'Open Synq over HTTPS to share your screen.'
    : typeof navigator.mediaDevices?.getDisplayMedia !== 'function' || typeof RTCPeerConnection === 'undefined'
      ? 'Screen sharing is unavailable in this browser. Use Watch a video, Sync offline video, or share from a supported device.'
      : ''

  async function start(quality: ScreenShareQuality) {
    if (screenUnavailable) {
      setError(screenUnavailable)
      return false
    }
    const video = quality === 'motion'
      ? { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } }
      : { width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 30 } }
    const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 } }
    // Open the browser picker directly from the button click.
    return startCapture(() => navigator.mediaDevices.getDisplayMedia({ video, audio }), quality, cause => {
      if (cause instanceof DOMException) {
        if (cause.name === 'InvalidStateError') return 'Focus this tab and tap Share screen again.'
        if (cause.name === 'NotFoundError' || cause.name === 'NotSupportedError') {
          return 'This browser could not find a screen to share. Use Watch a video, Sync offline video, or share from another device.'
        }
        if (cause.name === 'NotReadableError') return 'The device blocked screen capture. Check its screen recording permissions and try again.'
      }
      return 'Could not start screen sharing. Try again or share from another device.'
    })
  }

  async function startMovie(file: File) {
    if (!file.size || (!file.type.startsWith('video/') && !/\.(mp4|webm|mkv|mov)$/i.test(file.name))) {
      setError('Choose a video file that your browser can play.')
      return false
    }
    if (typeof RTCPeerConnection === 'undefined') {
      setError('Movie sharing is unavailable in this browser. Use Sync offline video if everyone has a copy.')
      return false
    }
    return startCapture(() => {
      const fileShare = openRoomMovie(file)
      localMovie.current = fileShare
      const updateMovie = () => {
        if (localMovie.current !== fileShare || !local.current ||
          fileShare.video.ended === selected.current?.finished) return
        pickShare()
        announce()
      }
      fileShare.video.addEventListener('ended', updateMovie)
      fileShare.video.addEventListener('play', updateMovie)
      fileShare.video.addEventListener('seeked', updateMovie)
      return fileShare.start()
    }, 'motion', cause => {
      if (cause instanceof DOMException && cause.message.startsWith('Movie sharing is unavailable')) return cause.message
      return 'Could not play this file. Try an MP4 with H.264 video and AAC audio.'
    })
  }

  async function startCapture(open: () => Promise<MediaStream>, quality: ScreenShareQuality, failureMessage: string | ((cause: unknown) => string)) {
    if (!active || startingRef.current || local.current) return false
    setError('')
    startingRef.current = true
    setStarting(true)
    try {
      const capture = await open()
      const video = capture.getVideoTracks()[0]
      if (!video || video.readyState !== 'live') {
        capture.getTracks().forEach(track => track.stop())
        throw new Error('No live video track')
      }
      if (!mounted.current) { capture.getTracks().forEach(track => track.stop()); return false }
      video.contentHint = quality
      for (const audio of capture.getAudioTracks()) audio.contentHint = 'music'
      if (mode === 'relay') {
        const controller = new AbortController()
        relayPublish.current = controller
        try {
          await publishScreen(roomId, sender, capture, controller.signal, localMovie.current?.dimensions)
        } catch {
          capture.getTracks().forEach(track => track.stop())
          controller.abort()
          releaseMovie()
          if (mounted.current) setError('Relay could not start. Check its setup or switch to direct mode.')
          return false
        }
        if (!mounted.current) { capture.getTracks().forEach(track => track.stop()); return false }
      }
      if (video.readyState !== 'live') {
        relayPublish.current?.abort()
        relayPublish.current = null
        capture.getTracks().forEach(track => track.stop())
        throw new Error('Capture ended before sharing started')
      }
      localMode.current = mode
      localSession.current = crypto.randomUUID()
      local.current = capture
      if (localMovie.current) setMovie(localMovie.current.video)
      video.addEventListener('ended', () => { if (local.current === capture) stop() }, { once: true })
      pickShare()
      announce()
      return true
    } catch (cause) {
      releaseMovie()
      if (mounted.current) {
        setError(cause instanceof DOMException && cause.name === 'NotAllowedError'
          ? 'Sharing was canceled or blocked by the browser.'
          : typeof failureMessage === 'function' ? failureMessage(cause) : failureMessage)
      }
      return false
    } finally {
      startingRef.current = false
      if (mounted.current) setStarting(false)
    }
  }

  function connect(id: string) {
    const candidates = pendingCandidates.current.get(id) ?? []
    close(id)
    const connection = new RTCPeerConnection({ iceServers: currentIceServers() })
    const link: Link = { connection, candidates }
    links.current.set(id, link)
    connection.onicecandidate = ({ candidate }) => {
      if (candidate) send('screen-ice', { to: id, candidate: candidate.toJSON() })
    }
    connection.ontrack = ({ receiver, streams }) => {
      bufferScreenReceiver(receiver)
      if (selected.current?.id === id && streams[0]) setStream(streams[0])
    }
    connection.onconnectionstatechange = () => {
      const state = connection.connectionState
      if (state === 'connected') {
        window.clearTimeout(retryTimers.current.get(id))
        retryTimers.current.delete(id)
        reconnectAttempts.current.delete(id)
        if (selected.current?.id === id) setError('')
        return
      }
      if ((state === 'failed' || state === 'disconnected') && !retryTimers.current.has(id)) {
        retryTimers.current.set(id, window.setTimeout(() => {
          retryTimers.current.delete(id)
          if (links.current.get(id) !== link) return
          close(id)
          if (selected.current?.id !== id) return
          const attempt = reconnectAttempts.current.get(id) ?? 0
          if (attempt >= 2) {
            setError('The screen connection failed. Try reconnecting or use a relay.')
            return
          }
          reconnectAttempts.current.set(id, attempt + 1)
          setError('Screen connection interrupted. Retrying…')
          send('screen-request', { to: id })
        }, state === 'failed' ? 1800 : 4500))
      }
    }
    return link
  }

  async function receive({ event, sender: peer, data }: PeerMessage) {
    if (!event.startsWith('screen-')) return
    if (event === 'screen-discover' && local.current) announce()
    if (event === 'screen-live' && typeof data.name === 'string') {
      const session = typeof data.session === 'string' && /^[a-f0-9-]{36}$/i.test(data.session) ? data.session : peer
      if (endedSessions.current.has(session)) return
      advertised.current.set(peer, {
        id: peer, session, name: data.name.slice(0, 100), mode: data.mode === 'relay' ? 'relay' : 'direct',
        movie: typeof data.movie === 'string' ? data.movie.slice(0, 150) : undefined, finished: data.finished === true, expires: Date.now() + 12000,
      })
      pickShare()
    }
    if (event === 'screen-stop') {
      advertised.current.delete(peer)
      pickShare()
    }
    if (data.to !== sender || typeof RTCPeerConnection === 'undefined') return
    if (!local.current && selected.current?.id !== peer) return
    try {
      if (event === 'screen-request' && localMode.current === 'direct' && local.current && (links.current.has(peer) || links.current.size < 12)) {
        const link = connect(peer)
        const { connection } = link
        const capture = local.current
        const cleanups: Array<() => void> = []
        capture.getTracks().forEach(track => {
          const outgoing = connection.addTrack(track, capture)
          if (track.kind === 'video') cleanups.push(monitorScreenSender(connection, outgoing, localMovie.current?.dimensions))
          else {
            const opus = RTCRtpSender.getCapabilities?.('audio')?.codecs.filter(codec => codec.mimeType.toLowerCase() === 'audio/opus')
            const transceiver = connection.getTransceivers().find(item => item.sender === outgoing)
            if (opus?.length && transceiver?.setCodecPreferences) {
              try { transceiver.setCodecPreferences(opus) } catch { /* SDP still advertises stereo Opus. */ }
            }
            const prioritize = () => { if (connection.connectionState === 'connected') prioritizeAudio(outgoing, 128_000) }
            connection.addEventListener('connectionstatechange', prioritize)
            cleanups.push(() => connection.removeEventListener('connectionstatechange', prioritize))
          }
        })
        link.dispose = () => cleanups.forEach(cleanup => cleanup())
        const offer = await setScreenDescription(connection, await connection.createOffer())
        send('screen-offer', { to: peer, description: offer })
      }
      if ((event === 'screen-offer' || event === 'screen-answer') && data.description && typeof data.description === 'object') {
        const description = data.description as RTCSessionDescriptionInit
        if (typeof description.sdp !== 'string' || description.sdp.length > 32000) return
        if (event === 'screen-offer' && (local.current || description.type !== 'offer')) return
        if (event === 'screen-answer' && (!local.current || description.type !== 'answer')) return
        const link = event === 'screen-offer' ? connect(peer) : links.current.get(peer)
        if (!link) return
        const { connection, candidates } = link
        await connection.setRemoteDescription(description)
        for (const candidate of candidates.splice(0)) await connection.addIceCandidate(candidate).catch(() => undefined)
        if (event === 'screen-offer') {
          const answer = await setScreenDescription(connection, await connection.createAnswer())
          send('screen-answer', { to: peer, description: answer })
        }
      }
      if (event === 'screen-ice' && data.candidate && typeof data.candidate === 'object') {
        const candidate = data.candidate as RTCIceCandidateInit
        if (typeof candidate.candidate !== 'string' || candidate.candidate.length > 2048) return
        const link = links.current.get(peer)
        if (link?.connection.remoteDescription) await link.connection.addIceCandidate(candidate)
        else {
          const candidates = link?.candidates ?? pendingCandidates.current.get(peer) ?? []
          if (candidates.length < 32 && (link || pendingCandidates.current.size < 12)) {
            candidates.push(candidate)
            if (!link) pendingCandidates.current.set(peer, candidates)
          }
        }
      }
    } catch {
      if (mounted.current && selected.current?.id === peer) setError('Could not connect to the screen share.')
    }
  }

  function retry() {
    const next = selected.current
    if (!next || next.id === sender) return
    close(next.id)
    reconnectAttempts.current.delete(next.id)
    setStream(null)
    setError('')
    watch(next)
  }

  return { share, stream, error, screenUnavailable, movie, starting, start, startMovie, stop, stopSession, receive, retry, mode, setMode, sfuEnabled, sharing: share?.id === sender }
}
