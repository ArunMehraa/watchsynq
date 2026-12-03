import { useCallback, useEffect, useRef, useState } from 'react'
import { randomId } from '../lib/randomId'
import { createRoomFileKey, unlockRoomFileKey } from './roomFileCrypto'
import { exchangeRoomFile, galleryChannel, galleryImageTypes, maxGalleryImage } from './roomFileTransfer'
import { currentIceServers } from './rtcConfig'
import type { PeerMessage } from './usePeerChannel'

export type ExhibitState = { session: string; owner: string; current: string | null; count: number; commitment: string; shown?: string[]; addedBy?: string }
type ImageItem = { id: string; blob: Blob; submittedAt: number; addedBy?: string }
type Gallery = {
  state: ExhibitState
  items: ImageItem[]
  shown: ImageItem[]
  index: number
  key: CryptoKey
  secret: string
}
type Transfer = { failed?: () => void; progress: () => void; pc: RTCPeerConnection; timer: number; peer: string; session: string; candidates: RTCIceCandidateInit[] }
type Signal = (event: string, data: Record<string, unknown>) => void
const maxGalleryBytes = 96 * 1024 * 1024
const maxQueue = 24
const uuid = /^[0-9a-f-]{36}$/

export function readExhibit(value: unknown): ExhibitState | null {
  if (!value || typeof value !== 'object') return null
  const s = value as Record<string, unknown>
  return typeof s.session === 'string' && uuid.test(s.session) && typeof s.owner === 'string' && uuid.test(s.owner)
    && (s.current === null || typeof s.current === 'string' && uuid.test(s.current))
    && typeof s.commitment === 'string' && /^[a-f0-9]{64}$/.test(s.commitment)
    && typeof s.count === 'number' && Number.isInteger(s.count) && s.count >= 0 && s.count <= maxQueue
    ? { session: s.session, owner: s.owner, current: s.current, count: s.count, commitment: s.commitment,
        shown: Array.isArray(s.shown) && s.shown.length <= maxQueue && s.shown.every(id => typeof id === 'string' && uuid.test(id))
          ? [...new Set<string>(s.shown)] : undefined,
        addedBy: typeof s.addedBy === 'string' && uuid.test(s.addedBy) ? s.addedBy : undefined } : null
}

export function useExhibition(room: string, host: boolean, sender: string, online: boolean, send: Signal) {
  const [localState, setLocalState] = useState<ExhibitState | null>(null)
  const [remoteState, setRemoteState] = useState<ExhibitState | null>(null)
  const [image, setImage] = useState<ImageItem | null>(null)
  const [display, setDisplay] = useState<{ id: string; url: string } | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [unlocked, setUnlocked] = useState<{ session: string; commitment: string; key: CryptoKey } | null>(null)
  const [transferStatus, setTransferStatus] = useState<{ purpose: 'upload' | 'download'; percent: number } | null>(null)
  const [preparing, setPreparing] = useState(false)
  const [startError, setStartError] = useState('')
  const gallery = useRef<Gallery | null>(null)
  const keyOperation = useRef(0)
  const creatingKey = useRef(false)
  const latestRemote = useRef<ExhibitState | null>(null)
  const transfers = useRef(new Map<string, Transfer>())
  const activeRequest = useRef<string | null>(null)
  const pendingIce = useRef(new Map<string, { peer: string; session: string; candidates: RTCIceCandidateInit[] }>())
  const state = host ? localState : remoteState
  const scope = state?.session
  const commitment = state?.commitment
  const key = host
    ? gallery.current?.state.session === scope ? gallery.current?.key : undefined
    : unlocked && unlocked.session === scope && unlocked.commitment === commitment ? unlocked.key : undefined
  const url = key && display?.id === state?.current ? display?.url ?? '' : ''

  const close = useCallback((id: string) => {
    const link = transfers.current.get(id)
    if (!link) return
    clearTimeout(link.timer)
    transfers.current.delete(id)
    if (activeRequest.current === id) activeRequest.current = null
    link.pc.close()
  }, [])

  useEffect(() => () => {
    transfers.current.forEach((_, id) => close(id))
    pendingIce.current.clear()
  }, [scope, commitment, close])

  useEffect(() => {
    if (!image || image.id !== state?.current) { setDisplay(null); return }
    const next = URL.createObjectURL(image.blob)
    setDisplay({ id: image.id, url: next })
    return () => URL.revokeObjectURL(next)
  }, [image, state?.current])

  useEffect(() => {
    if (host) return
    keyOperation.current++
    creatingKey.current = false
    gallery.current = null
    setLocalState(null)
    setPreparing(false)
    setStartError('')
  }, [host])

  useEffect(() => () => {
    keyOperation.current++
    creatingKey.current = false
  }, [])

  useEffect(() => {
    if (host) return
    setImage(null)
    setBusy(false)
    setError('')
    setUnlocked(current => current?.session === scope && current?.commitment === commitment ? current : null)
  }, [host, scope, commitment])

  function sync() {
    const roll = gallery.current
    if (roll) setLocalState({ ...roll.state, shown: roll.shown.map(item => item.id), addedBy: roll.shown[roll.index]?.addedBy })
  }

  async function start(previous?: Gallery) {
    if (!host || gallery.current || creatingKey.current) return false
    const operation = ++keyOperation.current
    creatingKey.current = true
    setPreparing(true)
    setStartError('')
    try {
      const session = randomId()
      const access = await createRoomFileKey(room, session)
      if (operation !== keyOperation.current) return false
      gallery.current = {
        state: { session, owner: sender, current: previous?.state.current ?? null, count: previous?.items.length ?? 0,
          commitment: access.commitment },
        items: previous?.items ?? [], shown: previous?.shown ?? [], index: previous?.index ?? -1,
        key: access.key, secret: access.secret,
      }
      if (previous) setImage(previous.shown[previous.index] ?? null)
      sync()
      return true
    } catch {
      if (operation === keyOperation.current) setStartError('Could not create a gallery key. Open Synq over HTTPS in a browser with Web Crypto.')
      return false
    } finally {
      if (operation === keyOperation.current) {
        creatingKey.current = false
        setPreparing(false)
      }
    }
  }

  const end = useCallback(() => {
    keyOperation.current++
    creatingKey.current = false
    transfers.current.forEach((_, id) => close(id))
    pendingIce.current.clear()
    gallery.current = null
    setLocalState(null)
    setImage(null)
    setBusy(false)
    setPreparing(false)
    setError('')
    setStartError('')
  }, [close])

  function rotateKey() {
    const previous = gallery.current
    if (!previous) return
    end()
    void start(previous)
  }

  const setRemote = useCallback((next: ExhibitState | null) => {
    const previous = latestRemote.current
    if (previous?.session === next?.session && previous?.owner === next?.owner && previous?.commitment === next?.commitment &&
      previous?.current === next?.current && previous?.count === next?.count) return
    latestRemote.current = next
    setRemoteState(next)
  }, [])

  async function unlock(secret: string) {
    if (host || !state) return false
    const { session, commitment } = state
    setError('')
    const isCurrent = () => latestRemote.current?.session === session && latestRemote.current.commitment === commitment
    try {
      const key = await unlockRoomFileKey(room, session, commitment, secret)
      if (!isCurrent()) return false
      if (!key) {
        setError('This key does not match the current gallery.')
        return false
      }
      setUnlocked({ session, commitment, key })
      return true
    } catch {
      if (isCurrent()) setError('Could not unlock the gallery. This browser needs Web Crypto.')
      return false
    }
  }

  function show(index: number) {
    const current = gallery.current
    const item = current?.shown[index]
    if (!current || !item) return
    current.index = index
    current.state.current = item.id
    current.state.count = current.items.length
    setImage(item)
    sync()
  }

  function previous() {
    const current = gallery.current
    if (current) show(current.index - 1)
  }

  function next() {
    const current = gallery.current
    if (!current) return
    if (current.index + 1 < current.shown.length) {
      show(current.index + 1)
      return
    }
    presentNextQueued(current)
  }

  function presentNextQueued(current: Gallery, index = 0) {
    const [item] = current.items.splice(index, 1)
    if (!item) return
    current.shown.push(item)
    if (current.shown.length > maxQueue) current.shown.shift()
    show(current.shown.length - 1)
  }

  function selectPrint(id: string) {
    const roll = gallery.current
    if (!host || !roll) return
    const index = roll.shown.findIndex(item => item.id === id)
    if (index >= 0) { show(index); return }
    const queued = roll.items.findIndex(item => item.id === id)
    if (queued < 0) return
    presentNextQueued(roll, queued)
  }

  function removePrint(id: string) {
    const roll = gallery.current
    if (!host || !roll || roll.state.current !== id) return
    roll.shown.splice(roll.index, 1)
    if (roll.shown.length) show(Math.min(roll.index, roll.shown.length - 1))
    else if (roll.items.length) presentNextQueued(roll)
    else {
      roll.index = -1
      roll.state.current = null
      setImage(null)
      sync()
    }
  }

  function enqueue(blob: Blob, addedBy: string) {
    const current = gallery.current
    if (!current || current.items.length >= maxQueue) return false
    const used = [...current.items, ...current.shown].reduce((bytes, item) => bytes + item.blob.size, 0)
    if (used + blob.size > maxGalleryBytes) return false
    current.items.push({ id: randomId(), blob, submittedAt: Date.now(), addedBy })
    current.state.count = current.items.length
    sync()
    return true
  }

  function link(id: string, peer: string, session: string, timeout?: () => void) {
    const pc = new RTCPeerConnection({ iceServers: currentIceServers() })
    const early = pendingIce.current.get(id)
    pendingIce.current.delete(id)
    const value: Transfer = { pc, timer: 0, peer, session,
      candidates: early?.peer === peer && early.session === session ? early.candidates : [],
      progress: () => {
        if (!transfers.current.has(id)) return
        window.clearTimeout(value.timer)
        value.timer = window.setTimeout(() => { close(id); timeout?.() }, 45000)
      },
    }
    transfers.current.set(id, value)
    value.progress()
    pc.onicecandidate = ({ candidate }) => {
      if (candidate) send('exhibit-encrypted-ice', { id, to: peer, session, candidate: candidate.toJSON() })
    }
    return value
  }

  async function request(purpose: 'upload' | 'download', blob?: Blob, settled?: (error?: string) => void) {
    if (!online || !state || !key || busy || activeRequest.current || (purpose === 'download' && !state.current)) {
      settled?.('Transfer unavailable. Try again.')
      return
    }
    const { owner, session, current } = state
    const id = randomId()
    activeRequest.current = id
    setBusy(true)
    setTransferStatus({ purpose, percent: 0 })
    setError('')
    function done(message = '', flush = false) {
      // Session cleanup closes and removes stale transfers before their callbacks run.
      if (activeRequest.current !== id || !transfers.current.has(id)) return
      activeRequest.current = null
      setBusy(false)
      setError(message)
      settled?.(message)
      if (flush) window.setTimeout(() => close(id), 2000)
      else close(id)
    }
    let linked = false
    try {
      const transfer = link(id, owner, session, () => {
        setBusy(false)
        setError('Image transfer timed out. Try again.')
        settled?.('Image transfer timed out. Try again.')
      })
      const { pc, progress } = transfer
      transfer.failed = () => done('Could not connect for image transfer.')
      linked = true
      const itemId = purpose === 'download' ? current : null
      const channel = pc.createDataChannel(galleryChannel)
      exchangeRoomFile({
        channel, key, transfer: { room, session, id, initiator: sender, owner, purpose, image: itemId },
        initiate: true, file: blob, progress, done,
        onBytes: (bytes, total) => {
          if (!transfers.current.has(id)) return
          const percent = Math.floor(100 * bytes / total)
          setTransferStatus(previous => previous?.percent === percent && previous.purpose === purpose ? previous : { purpose, percent })
        },
        receive: delivered => {
          if (!itemId || !transfers.current.has(id) || latestRemote.current?.session !== session ||
            latestRemote.current.current !== itemId) return false
          setImage({ id: itemId, blob: delivered, submittedAt: 0 })
          return true
        },
      })
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      if (transfers.current.has(id)) send('exhibit-encrypted-offer', { id, to: owner, session, purpose, current: itemId, description: offer })
    } catch {
      if (transfers.current.has(id)) done('Could not open an image transfer.')
      else if (!linked) {
        activeRequest.current = null
        settled?.('Could not open an image transfer.')
        setBusy(false)
        setError(typeof RTCPeerConnection === 'undefined'
          ? 'This browser does not support peer image transfer.'
          : 'Could not open an image transfer.')
      }
    }
  }

  function submit(file?: File, settled?: (error?: string) => void) {
    if (!file || !state || !key) return
    setError('')
    if (!galleryImageTypes.has(file.type) || !file.size || file.size > maxGalleryImage) {
      const message = 'Choose a JPEG, PNG, WebP, GIF, or AVIF up to 16 MB.'
      setError(message)
      return message
    }
    if (host) {
      if (!enqueue(file, sender)) {
        setError('The photo gallery is full.')
        return 'The photo gallery is full.'
      }
      settled?.()
    } else void request('upload', file, settled)
  }

  async function receive({ event, sender: peer, data }: PeerMessage) {
    if (!event.startsWith('exhibit-encrypted-') || !key || data.to !== sender || data.session !== scope
      || typeof data.id !== 'string' || !uuid.test(data.id) || !scope) return
    const id = data.id
    try {
      let transfer = transfers.current.get(id)
      if (event === 'exhibit-encrypted-ice') {
        const candidate = data.candidate as RTCIceCandidateInit | undefined
        if (typeof candidate?.candidate !== 'string' || candidate.candidate.length > 2048) return
        if (transfer?.peer === peer) {
          if (transfer.pc.remoteDescription) await transfer.pc.addIceCandidate(candidate)
          else if (transfer.candidates.length < 24) transfer.candidates.push(candidate)
        } else if (!transfer && pendingIce.current.size < 24) {
          const before = pendingIce.current.get(id)
          const candidates = before?.peer === peer ? before.candidates : []
          if (candidates.length < 24) candidates.push(candidate)
          pendingIce.current.set(id, { peer, session: scope, candidates })
        }
        return
      }
      const description = data.description as RTCSessionDescriptionInit | undefined
      if (!description?.sdp || typeof description.sdp !== 'string' || description.sdp.length > 12000) return
      const media = description.sdp.split(/\r?\n/).filter(line => line.startsWith('m='))
      if (media.length !== 1 || !media[0]?.startsWith('m=application ')) return
      if (event === 'exhibit-encrypted-offer' && description.type === 'offer' && host && !transfer && transfers.current.size < 12) {
        const exhibit = gallery.current
        const purpose = data.purpose
        if (!exhibit || exhibit.state.session !== scope || (purpose !== 'download' && purpose !== 'upload')) return
        const item = purpose === 'download' ? exhibit.shown.find(image => image.id === data.current) : undefined
        if (purpose === 'download' && !item) return
        const linked = link(id, peer, scope)
        transfer = linked
        let channelOpened = false
        linked.pc.ondatachannel = ({ channel }) => {
          if (channelOpened || channel.label !== galleryChannel || gallery.current !== exhibit) { channel.close(); return }
          channelOpened = true
          exchangeRoomFile({
            channel, key: exhibit.key,
            transfer: { room, session: scope, id, initiator: peer, owner: sender, purpose, image: item?.id ?? null },
            initiate: false, file: item?.blob, progress: linked.progress,
            receive: blob => gallery.current === exhibit && enqueue(blob, peer),
            done: (_, flush) => {
              if (flush) window.setTimeout(() => close(id), 2000)
              else close(id)
            },
          })
        }
      } else if (event !== 'exhibit-encrypted-answer' || description.type !== 'answer' || host || transfer?.peer !== peer) return
      if (!transfer) return
      await transfer.pc.setRemoteDescription(description)
      for (const candidate of transfer.candidates.splice(0)) await transfer.pc.addIceCandidate(candidate).catch(() => undefined)
      if (description.type === 'offer') {
        const answer = await transfer.pc.createAnswer()
        await transfer.pc.setLocalDescription(answer)
        send('exhibit-encrypted-answer', { id, session: scope, to: peer, description: answer })
      }
    } catch {
      transfers.current.get(id)?.failed?.()
      close(id)
    }
  }

  const lastRequested = useRef('')
  useEffect(() => {
    const item = state?.current
    const requestId = key && item ? `${scope}:${item}` : ''
    if (!host && online && requestId && !busy && !activeRequest.current && lastRequested.current !== requestId) {
      lastRequested.current = requestId
      if (image?.id !== item) void request('download')
    }
    if (!requestId) lastRequested.current = ''
  })

  const current = gallery.current
  const canGoBack = Boolean(current && current.index > 0)
  const canGoNext = Boolean(current && (current.index + 1 < current.shown.length || current.items.length))

  const prints = host && current ? [...current.shown, ...current.items] :
    (state?.shown ?? (state?.current ? [state.current] : [])).map(id => ({ id, blob: image?.id === id ? image.blob : undefined, addedBy: id === state?.current ? state.addedBy : undefined }))
  return { clearError: () => setError(''), removePrint, prints, selectPrint, transferStatus: busy ? transferStatus : null, state, localState, canGoBack, canGoNext, previous, nextQueuedAt: gallery.current?.items[0]?.submittedAt, setRemoteState: setRemote, receive, start, end, rotateKey, unlock, preparing, startError, unlocked: Boolean(key), secret: host ? current?.secret : undefined, next, submit, url, error, busy, retry: () => void request('download') }
}
