import { ProgressiveImage } from '../ProgressiveImage'
import './watch-stage.css'
import { AnimatePresence } from 'framer-motion'
import { dismissDialogBackdrop } from './popupDismissal'
import { LoadingPage, LoadingStatus } from '../LoadingView'
import { changeStage, createKaraoke, withoutKaraokeYouTube, type KaraokePosition } from '../music/karaoke/stage'
import { musicPosition, musicTransitSeconds, readMusicStart, type MusicStart } from '../music/musicPlayback'
import { QueueList } from './QueueList'
import { changeAux, emptyAux, ranked, type AuxAction } from '../music/aux'
import { readMusicTransport, readRoomSound, readSession, type MusicCue, type MusicTransport, type MusicSession, type RoomSound } from '../music/sync'
import { updateCachedRoom } from '../lib/roomDirectoryCache'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, ArrowRight, CircleAlert, Clapperboard, Clock3, Disc3, Ellipsis, Expand, ExternalLink, Headphones, Mic2, History, ImagePlus, Images, ListVideo, Maximize, MessageCircle, Minimize, MonitorUp, PictureInPicture2, ShieldCheck, Shrink, SkipForward, Settings, SlidersHorizontal, LogOut, Trash2, UserPlus, X } from 'lucide-react'
import { InviteDialog } from '../Dashboard'
import { randomId } from '../lib/randomId'
import { deviceJoinUrl, inviteUrl, isRoomId, supabase, watchRoomUrl, type WatchRoom } from '../lib/supabase'
import { type Playback, type PlaybackCommand, type PlaybackEvent, type Snapshot, clockNow, initialPlayback, projectedTime } from './playback'
import { PlaybackScreen, formatTime } from './PlaybackScreen'
import { readPartyPlayback, StreamingWatchParty, streamingWatchLink, type PartyPlayback } from './StreamingWatchParty'
import { StagePrompt } from './StagePrompt'
import { useRoomChannel } from './useRoomChannel'
import { useRoomSocial } from './useRoomSocial'
import { liveVideoSnapshot, useLiveRoom, type LiveRoomState } from './useLiveRoom'
import { useRoomChat } from './useRoomChat'
import { useRoomChatKeys } from './useRoomChatKeys'
import { useRoomActivity } from './useRoomActivity'
import { RoomSidebar, type MobileRoomView } from './RoomSidebar'
import { useMobileRoom } from './useMobileRoom'
import './roomMobile.css'
import { portals } from './activityCatalog'
import { MobileCommunicationDock, MobileStageContext } from './MobileCommunication'
import { checkYouTubeEmbedding, videoMetadata } from './videoMetadata'
import { readPlaybackPosition, savePlaybackPosition } from './playbackResume'
import { localSource, sourceKey, sourceLink, storedSource, type MediaSource, type RemoteSource } from './mediaSource'
import { usePeerChannel, type PeerMessage } from './usePeerChannel'
import { preparePrivateVideo, usePrivateVideo } from './usePrivateVideo'
import { useScreenShare } from './useScreenShare'
import { ScreenShareView } from './ScreenShareView'
import { useRoomVoice } from './useRoomVoice'
import { GalleryStage } from './GalleryStage'
import { readExhibit, useExhibition } from './useExhibition'
import { emojis, useWatchTools } from './useWatchTools'
import { useLaser } from './useLaser'
import { useDocumentPip } from './useDocumentPip'
import { MiniChat, RoomPollForm, WatchToolsPanel } from './WatchToolsPanel'
import { isRoomShortcut } from './roomShortcuts'
import { ClubhouseDialog, historyTitle } from './Clubhouse'
import { defaultEffects } from './stageEffects'
import { RoomNavigation, type NavActivity } from './RoomNavigation'
import { StageModeHeading } from './StageModeHeading'
import { VideoSearchDialog } from './VideoSearchDialog'
import { resolveMediaLink } from './resolveMediaLink'
import { roomCover, RoomCoverPicker, RoomPicture } from './RoomPicture'
import { RoomMembershipDialog, type RoomMembershipAction } from './RoomMembershipDialog'
import { clearRoomSession } from './clearRoomSession'
import { useRoomDirectoryChanges } from './useRoomDirectoryChanges'
import { RoomControlDialog } from './RoomControlDialog'
import { useRoomDeviceKeys } from './useRoomDeviceKeys'
import { StageModeChooser, type ScreenShareQuality, type StageMode } from './StageModeChooser'
import { EndModeDialog } from './EndModeDialog'
import { RoomMenu } from './RoomMenu'
import { ReactionPicker, RoomReactionFlood } from './RoomReactions'
import { JoinRequests } from './JoinRequests'
import { VoicePanel } from './VoicePanel'
import './mobile-foundation.css'
import './phone-watch.css'

type Profile = { name: string; avatar: string }

function musicMediaUrl(cue: MusicCue) {
  if (!cue.id) return null
  if (cue.kind === 'youtube') return `https://www.youtube.com/watch?v=${cue.id}`
  if (cue.kind === 'spotify') return cue.id
  // Backblaze grants are short-lived and stay inside encrypted room activity.
  return `synq:${cue.kind}:${cue.id}`
}

type RoomResult = { status: 'loading' | 'missing' | 'error' | 'setup' | 'clubhouse-setup' | 'admission-setup' | 'invite-setup' }
  | { status: 'ready'; room: WatchRoom }
  | { status: 'removed'; name: string }
  | { status: 'pending' | 'denied'; name: string; retryAt: string | null }

const KaraokeStage = lazy(() => import('../music/karaoke/KaraokeStage'))
const RoomMusic = lazy(() => import('../music/RoomMusic'))
export function RoomRoute({ roomId, userId, profile, back, guest, tvMode, renderThemeToggle }: {
  roomId: string; userId: string; profile: Profile; back: () => void; guest: boolean; tvMode: boolean
  renderThemeToggle: (closeMenu?: () => void) => React.ReactNode
}) {
  const [result, setResult] = useState<RoomResult>({ status: 'loading' })
  const [attempt, setAttempt] = useState({ number: 0, retryDenied: false })
  const [clock, setClock] = useState(Date.now)
  const exited = useRef(false)
  function exitRoom(id: string) {
    if (exited.current) return
    exited.current = true
    clearRoomSession(userId, id)
    back()
  }
  useRoomDirectoryChanges(userId, id => {
    if (id === roomId || (result.status === 'ready' && id === result.room.id)) exitRoom(id)
    else clearRoomSession(userId, id)
  })

  const retry = (retryDenied = false) => setAttempt(previous => ({ number: previous.number + 1, retryDenied }))

  useEffect(() => {
    const client = supabase
    if (!client) return
    const controller = new AbortController()
    let timer: number | undefined
    let address = roomId

    async function check(submit: boolean) {
      if (!client || controller.signal.aborted) return
      try {
        const direct = isRoomId(address)
        if (submit) {
          const { data, error } = await client.from('rooms').select('*').eq(direct ? 'id' : 'slug', address)
            .abortSignal(controller.signal).maybeSingle()
          if (controller.signal.aborted) return
          if (!direct && ['42703', 'PGRST204'].includes(error?.code ?? '')) {
            setResult({ status: 'clubhouse-setup' })
            return
          }
          if (error) throw error
          if (data) {
            updateCachedRoom(userId, data)
            setResult('media_source' in data ? { status: 'ready', room: data } : { status: 'setup' })
            return
          }
        }

        if (guest) { setResult({ status: 'missing' }); return }
        const { data, error } = await client.rpc('request_room_access', {
          address, submit, retry_denied: submit && attempt.retryDenied,
        }).abortSignal(controller.signal).single()
        if (controller.signal.aborted) return
        if (error?.code === 'PGRST202') { setResult({ status: 'admission-setup' }); return }
        if (error) throw error
        if (data.status === 'missing') { setResult({ status: 'missing' }); return }
        if (data.status === 'ready') {
          const room = await client.from('rooms').select('*').eq(direct ? 'id' : 'slug', address)
            .abortSignal(controller.signal).single()
          if (controller.signal.aborted) return
          if (room.error) throw room.error
          updateCachedRoom(userId, room.data)
          setResult({ status: 'ready', room: room.data })
          return
        }
        if (data.status === 'denied') {
          setClock(Date.now())
          setResult({ status: 'denied', name: data.room_name ?? 'this room', retryAt: data.retry_at })
          return
        }
        if (data.status === 'available') {
          if (submit) { setResult({ status: 'error' }); return }
          await check(true)
          return
        }
        setResult({ status: 'pending', name: data.room_name ?? 'this room', retryAt: null })
        timer = window.setTimeout(() => void check(false), 4000)
      } catch {
        if (!controller.signal.aborted) {
          if (submit) setResult({ status: 'error' })
          else timer = window.setTimeout(() => void check(false), 6000)
        }
      }
    }
    async function openRoom() {
      try {
        if (client && roomId.startsWith('~')) {
          const { data, error } = await client.rpc('resolve_room_invite_code', { code: roomId.slice(1) })
            .abortSignal(controller.signal)
          if (controller.signal.aborted) return
          if (error?.code === 'PGRST202') { setResult({ status: 'invite-setup' }); return }
          if (error) throw error
          if (!data) { setResult({ status: 'missing' }); return }
          address = data
        }
        await check(true)
      } catch {
        if (!controller.signal.aborted) setResult({ status: 'error' })
      }
    }
    void openRoom()
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [roomId, attempt, userId, guest])

  useEffect(() => {
    if (result.status !== 'denied' || !result.retryAt) return
    const wait = Date.parse(result.retryAt) - Date.now()
    if (wait <= 0) return
    const timer = window.setTimeout(() => setClock(Date.now()), wait + 100)
    return () => window.clearTimeout(timer)
  }, [result])

  if (result.status === 'ready') return <WatchRoomView key={result.room.id} room={result.room} userId={userId} profile={profile} back={back} guest={guest} tvMode={tvMode} renderThemeToggle={renderThemeToggle}
    onExit={() => exitRoom(result.room.id)} onAccessLost={() => {
      if (guest) { exitRoom(result.room.id); return }
      clearRoomSession(userId, result.room.id)
      setResult(current => current.status === 'ready' ? { status: 'removed', name: current.room.name } : current)
    }} />

  const backLink = <a className="back-link" href={guest ? deviceJoinUrl() : inviteUrl()} onClick={event => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    back()
  }}><ArrowLeft size={16} /> Back to rooms</a>
  if (result.status === 'loading') return <LoadingPage room back={backLink} />

  return (
    <main className="frame screening room-admission-page">
      {backLink}
      <div className="room-gate admission-gate">
        {result.status === 'error' && <>
          <h1>Couldn’t open the room</h1>
          <p>Check your connection and try again.</p>
          <button className="button button-outline" onClick={() => retry()}>Try again</button>
        </>}
        {result.status === 'setup' && <>
          <h1>Room database setup required</h1>
          <p>Apply the Phase 3.5 SQL migration in the Supabase project configured for Synq, then try again.</p>
          <p><code>20261115002000_universal_media.sql</code></p>
          <button className="button button-outline" onClick={() => retry()}>Try again</button>
        </>}
        {result.status === 'clubhouse-setup' && <>
          <h1>Clubhouse setup required</h1>
          <p>Apply the clubhouse migration in Supabase, then try again.</p>
          <button className="button button-outline" onClick={() => retry()}>Try again</button>
        </>}
        {result.status === 'admission-setup' && <>
          <h1>Join requests are unavailable</h1>
          <p>The host needs to apply the room admission update in Supabase.</p>
          <button className="button button-outline" onClick={() => retry()}>Try again</button>
        </>}
        {result.status === 'removed' && <>
          <h1>You were removed from the room</h1>
          <p>You can request to join <strong>{result.name}</strong> again.</p>
          <button type="button" className="button button-primary" onClick={() => {
            setResult({ status: 'loading' })
            retry()
          }}>Request to join again</button>
        </>}
        {result.status === 'pending' && <>
          <span className="step-icon"><Clock3 size={22} aria-hidden="true" /></span>
          <h1>Waiting for approval</h1>
          <p role="status">Your request to join <strong>{result.name}</strong> was sent to the host. This page opens the room once they admit you.</p>
          <button className="button button-outline" onClick={() => retry()}>Check status</button>
        </>}
        {result.status === 'denied' && <>
          <h1>Request declined</h1>
          <p>The host declined your request to join <strong>{result.name}</strong>.</p>
          <button className="button button-outline" disabled={Boolean(result.retryAt && clock < Date.parse(result.retryAt))}
            onClick={() => retry(true)}>Request again</button>
          {result.retryAt && clock < Date.parse(result.retryAt) && <p>You can send another request in five minutes.</p>}
        </>}
        {result.status === 'invite-setup' && <>
          <h1>Room codes are unavailable</h1>
          <p>Ask the host for the full invite link.</p>
        </>}
        {result.status === 'missing' && <>
          <h1>This room is unavailable</h1>
          <p>Check the invite link or room code and try again.</p>
        </>}
      </div>
    </main>
  )
}

function WatchRoomView({ room, userId, profile, back, guest, tvMode, renderThemeToggle, onExit, onAccessLost }: {
  room: WatchRoom; userId: string; profile: Profile; back: () => void; guest: boolean; tvMode: boolean; onExit: () => void; onAccessLost: () => void
  renderThemeToggle: (closeMenu?: () => void) => React.ReactNode
}) {
  const [source, setSource] = useState(() => storedSource(room.media_source, room.video_id))
  const [playbackId, setPlaybackId] = useState(room.playback_id)
  const savedSelection = useRef({
    key: sourceKey(storedSource(room.media_source, room.video_id)), item: room.queue_item_id,
  })
  const key = sourceKey(source)
  const [sender] = useState(randomId)
  const [localFile, setLocalFile] = useState<{ digest: string; file: File } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const movieInput = useRef<HTMLInputElement>(null)
  const [movieFile, setMovieFile] = useState<File | null>(null)
  const [showUploadFirst, setShowUploadFirst] = useState(false)
  const imageInput = useRef<HTMLInputElement>(null)
  const peerReceive = useRef<(message: PeerMessage) => void>(() => undefined)
  const peer = usePeerChannel(room.id, sender, message => peerReceive.current(message))
  const screenShare = useScreenShare(room.id, sender, profile.name, peer.active, peer.send)
  const [queueItemId, setQueueItemId] = useState(room.queue_item_id)
  const [autoPlay, setAutoPlay] = useState(false)
  const [seekRequest, setSeekRequest] = useState<{ position: number } | null>(null)
  const currentTime = useRef<number | null>(null)
  const [anchorRequest, setAnchorRequest] = useState(0)
  const changing = useRef(false)
  const social = useRoomSocial(room.id, sender, onAccessLost)
  const updateTime = useCallback((time: number | null) => { currentTime.current = time }, [])
  const { mobile, phone, frame: roomFrame } = useMobileRoom(tvMode)
  const [mobileView, setMobileView] = useState<MobileRoomView>('stage')
  const [searchOpen, setSearchOpen] = useState(false)
  const [controlOpen, setControlOpen] = useState(false)
  const [chatDeletionRequested, requestChatDeletion] = useState(false)
  const [membershipAction, setMembershipAction] = useState<RoomMembershipAction | null>(null)
  const [controlError, setControlError] = useState('')
  const [reactionError, setReactionError] = useState('')
  const displayReaction = useRef<(emoji: string) => void>(() => undefined)
  const [reactionActivity, setReactionActivity] = useState<HTMLElement | null>(null)
  const lastReaction = useRef(-Infinity)
  const seenReactions = useRef(new Map<string, number>())
  const [modeChooser, setModeChooser] = useState<'video-preview' | 'empty' | null>(null)
  const [endingMode, setEndingMode] = useState<{ mode: 'karaoke'; session: string } | null>(null)
  const [videoToolsOpen, setVideoToolsOpen] = useState(false)
  const [remote, setRemote] = useState<Snapshot | null>(null)
  const [theater, setTheater] = useState(false)
  const [invite, setInvite] = useState(false)
  const [slug, setSlug] = useState(room.slug ?? null)
  const [picture, setPicture] = useState(room.picture ?? null)
  const [pictureBusy, setPictureBusy] = useState(false)
  const [pictureError, setPictureError] = useState('')
  const coverDialog = useRef<HTMLDialogElement>(null)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyRevision, setHistoryRevision] = useState(0)
  const recorded = useRef<string | null>(null)
  const historyPending = useRef<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [mediaError, setMediaError] = useState('')
  const [embedFailure, setEmbedFailure] = useState<{ key: string; message: string } | null>(null)
  const [returnSeconds, setReturnSeconds] = useState(5)
  const owner = room.host_id === userId
  const [watchParty, setWatchParty] = useState({
    url: room.watch_party_url ?? null, startsAt: room.watch_party_starts_at ?? null,
  })
  const [partyPlayback, setPartyPlayback] = useState<{ link: string; playback: PartyPlayback } | null>(null)
  useEffect(() => { setPartyPlayback(null) }, [watchParty.url])
  const [watchPartyError, setWatchPartyError] = useState('')
  const [watchPartyBusy, setWatchPartyBusy] = useState(false)

  useEffect(() => {
    const client = supabase
    if (!client || !social.watchPartyRevision || watchPartyBusy) return
    const request = new AbortController()
    void Promise.resolve(client.from('rooms').select('watch_party_url,watch_party_starts_at')
      .eq('id', room.id).abortSignal(request.signal).maybeSingle()).then(({ data, error }) => {
      if (!request.signal.aborted && !error && data) {
        setWatchParty({ url: data.watch_party_url ?? null, startsAt: data.watch_party_starts_at ?? null })
      }
    }).catch(() => undefined)
    return () => request.abort()
  }, [room.id, social.watchPartyRevision, watchPartyBusy])

  async function updateWatchParty(action: 'set' | 'start' | 'end', link: string) {
    if (!supabase || !owner || watchPartyBusy) return 'Only the room host can update the watch party.'
    setWatchPartyError('')
    setWatchPartyBusy(true)
    try {
      const { data, error } = await supabase.rpc('update_room_watch_party', { room: room.id, action, link }).single()
      if (error || !data) return 'Could not update the watch party. Try again.'
      setWatchParty({ url: data.url, startsAt: data.starts_at })
      return null
    } catch {
      return 'Could not update the watch party. Try again.'
    } finally {
      setWatchPartyBusy(false)
    }
  }
  useEffect(() => {
    const client = supabase
    if (!client || !social.pictureRevision) return
    const request = new AbortController()
    void Promise.resolve(client.from('rooms').select('picture').eq('id', room.id)
      .abortSignal(request.signal).maybeSingle()).then(({ data, error }) => {
      if (request.signal.aborted || error || !data) return
      const next = data.picture ?? null
      setPicture(next)
      updateCachedRoom(userId, { ...room, slug, picture: next })
    }).catch(() => undefined)
    return () => request.abort()
  }, [room, userId, slug, social.pictureRevision])

  async function savePicture(next: string) {
    if (!supabase || !owner || pictureBusy) return
    setPictureError('')
    setPictureBusy(true)
    try {
      const { error } = await supabase.rpc('set_room_picture', { room: room.id, new_picture: next })
      if (error) {
        setPictureError('Could not save the room picture. Try again.')
        return
      }
      setPicture(next)
      coverDialog.current?.close()
      updateCachedRoom(userId, { ...room, slug, picture: next })
    } catch (error) {
      setPictureError(error instanceof Error ? error.message : 'Could not save the room picture.')
    } finally {
      setPictureBusy(false)
    }
  }

  const [liveAuthority, setLiveAuthority] = useState<{ epoch: number; host: string }>()
  const liveState = useRef<{ state: LiveRoomState; at: number } | undefined>(undefined)
  const lastLiveVideo = useRef<string | undefined>(undefined)
  const realtimeVideoAt = useRef(-Infinity)
  const [handover, setHandover] = useState<{ at: string; user: string; name: string | null } | null>(null)
  const seenHandover = useRef<string | null>(null)
  const knownEpoch = social.controls?.control_epoch ?? room.control_epoch ?? 0
  const controllerId = liveAuthority && liveAuthority.epoch > knownEpoch ? liveAuthority.host
    : social.controls?.controller_id ?? room.controller_id ?? room.host_id
  const controlEpoch = Math.max(knownEpoch, liveAuthority?.epoch ?? 0)
  const host = controllerId === userId
  const { ready: liveReady, publish: publishLive } = useLiveRoom(room.id, (state, at) => {
    if (state.controlEpoch < controlEpoch) return
    const previous = liveState.current?.state
    liveState.current = { state, at }
    if (state.controlEpoch > controlEpoch) {
      setLiveAuthority({ epoch: state.controlEpoch, host: state.hostId })
      social.reloadControls()
    }
    if (state.handoverAt && state.handoverUser && state.handoverAt !== seenHandover.current &&
      Date.parse(state.serverNow) - Date.parse(state.handoverAt) < 12_000) {
      seenHandover.current = state.handoverAt
      setHandover({ at: state.handoverAt, user: state.handoverUser, name: state.handoverName })
    }
    if (!host && !partyPlayback && state.mode === 'watch-party' && state.mediaUrl && state.mediaUrl === watchParty.url && state.duration) {
      const position = projectedTime(liveVideoSnapshot(state, at), clockNow(), state.duration)
      setPartyPlayback({ link: state.mediaUrl, playback: { position, duration: state.duration,
        playing: state.isPlaying, rate: state.rate, sampledAt: clockNow() } })
    }
    if (state.mode !== 'video' && state.mode !== 'idle') return
    if (state.playbackId !== playbackId && (!host || !previous || state.controlEpoch > controlEpoch)) setPlaybackId(state.playbackId)
    const identity = `${state.controlEpoch}:${state.playbackId}`
    if (!state.hasAnchor || identity === lastLiveVideo.current ||
      (host && previous && state.controlEpoch === controlEpoch) ||
      (remote && state.controlEpoch === controlEpoch && realtimeVideoAt.current >= at - 8000 &&
        sourceKey(remote.source) === sourceKey(state.source) && remote.queueItemId === state.queueItemId)) return
    lastLiveVideo.current = identity
    const nextKey = sourceKey(state.source)
    savedSelection.current = { key: nextKey, item: state.queueItemId }
    if (nextKey !== key) {
      currentTime.current = null
      setSource(state.source)
    }
    setQueueItemId(state.queueItemId)
    setRemote(liveVideoSnapshot(state, at))
  })
  useEffect(() => {
    if (!handover) return
    const timer = window.setTimeout(() => setHandover(null), 6500)
    return () => window.clearTimeout(timer)
  }, [handover])
  const resumeKey = `synq:playback:${room.id}:${userId}`
  const [resume] = useState(() => {
    const id = room.playback_id
    const position = id && readPlaybackPosition(resumeKey, id)
    return position && id ? { id, position } : null
  })
  const resumePosition = host && remote?.sender.startsWith('server:') && sourceKey(remote.source) === key
    ? { time: projectedTime(remote, clockNow(), 0), playing: remote.playing, rate: remote.rate }
    : host && resume && resume.id === playbackId ? resume.position : undefined
  const delegatedPlayback = !host && Boolean(social.controls?.members.some(member => member.id === userId && member.can_control))
  const canControlPlayback = host || delegatedPlayback
  const canControlMusic = canControlPlayback || owner
  const playerCommand = useRef<(command: PlaybackCommand, value?: number) => void>(() => undefined)
  const exhibition = useExhibition(room.id, host, sender, peer.active, peer.send)
  const privateSource = source?.kind === 'local' && source.privateFile ? source.digest : undefined
  const privateVideo = usePrivateVideo(room.id, host, sender, privateSource, peer.active, peer.send)
  const playableFile = source?.kind === 'local'
    ? localFile?.digest === source.digest ? localFile.file : privateVideo.file
    : null
  const gallery = exhibition.state
  const video = privateVideo.manifest
  const showRoomFile = !watchParty.url && !screenShare.share
  const devices = useRoomDeviceKeys({
    room: room.id, user: userId, controller: controllerId, sender, online: peer.active, send: peer.send,
    sharing: showRoomFile && host ? (gallery && exhibition.secret
      ? { kind: 'gallery', session: gallery.session, commitment: gallery.commitment, secret: exhibition.secret }
      : !gallery && video && privateVideo.secret
        ? { kind: 'movie', session: video.session, commitment: video.commitment, secret: privateVideo.secret }
        : undefined) : undefined,
    receiving: showRoomFile && !host ? (gallery && !exhibition.unlocked
      ? { kind: 'gallery', session: gallery.session, commitment: gallery.commitment, peer: gallery.owner, unlock: exhibition.unlock }
      : !gallery && video && !privateVideo.unlocked
        ? { kind: 'movie', session: video.session, commitment: video.commitment, peer: video.owner, unlock: privateVideo.unlock }
        : undefined) : undefined,
  })
  const chatKeys = useRoomChatKeys({ room: room.id, owner: room.host_id, controller: controllerId, user: userId, peer: sender,
    identity: devices.identity, registered: devices.registered, deliveryRevision: social.chatKeyRevision })
  const deviceStatus = devices.error || 'Connecting this device to room encryption…'
  const keyStatus = chatKeys.setupError || (chatKeys.recovering ? 'Recovering encrypted chat…'
    : devices.registered ? 'Connecting encrypted chat…'
    : deviceStatus)
  const mediaKeyStatus = devices.registered ? 'Waiting for the host’s media key…' : deviceStatus
  const { messages: chatMessages, chat: chatAccess, confirmDelivered } = useRoomChat(room.id, sender, userId, profile.name, social.messages, chatKeys,
    keyStatus, social.reloadChat)
  const knownMembers = useRef<Set<string> | null>(null)
  const rotateGalleryKey = useEffectEvent(exhibition.rotateKey)
  const rotateVideoKey = useEffectEvent(privateVideo.rotateKey)
  useEffect(() => {
    if (!host || !social.controls) { knownMembers.current = null; return }
    const next = new Set(social.controls.members.map(member => member.id))
    const removed = [...(knownMembers.current ?? [])].filter(member => !next.has(member))
    knownMembers.current = next
    if (removed.length) {
      rotateGalleryKey()
      void rotateVideoKey()
    }
  }, [host, social.controls])
  const lastDeviceLeft = useRef(social.deviceLeftRevision)
  useEffect(() => {
    if (social.deviceLeftRevision === lastDeviceLeft.current) return
    lastDeviceLeft.current = social.deviceLeftRevision
    if (host) {
      rotateGalleryKey()
      void rotateVideoKey()
    }
  }, [host, social.deviceLeftRevision])
  const playMusicRequest = useRef<((entry: MusicStart) => void) | null>(null)
  const musicPlaybackReader = useRef<(() => boolean) | null>(null)
  const [musicControlsTarget, setMusicControlsTarget] = useState<HTMLDivElement | null>(null)
  const [modeTarget, setModeTarget] = useState<HTMLDivElement | null>(null)
  const [phoneMusicTools, setPhoneMusicTools] = useState<HTMLDivElement | null>(null)
  const [mobileMusicTarget, setMobileMusicTarget] = useState<HTMLDivElement | null>(null)
  const [karaokeQueueTarget, setKaraokeQueueTarget] = useState<HTMLDivElement | null>(null)
  const [musicQueueTarget, setMusicQueueTarget] = useState<HTMLDivElement | null>(null)
  const [music, setMusic] = useState<MusicSession | null>(() =>
    host && sessionStorage.getItem('synq.music.oauthRoom') === room.id ? {session: crypto.randomUUID(), cue: null} : null)
  const liveKaraokeSession = music?.karaoke?.current && music.cue?.playing && music.cue.id === music.karaoke.current.id
    ? music.session : null
  useEffect(() => {
    if (endingMode && endingMode.session !== liveKaraokeSession) {
      setEndingMode(null)
      requestActivity(null)
    }
  }, [endingMode, liveKaraokeSession])
  const setNextTrack = useCallback((nextTrackId: string | undefined) => {
    setMusic(current => current && !current.karaoke && current.nextTrackId !== nextTrackId ? { ...current, nextTrackId } : current)
  }, [])
  useEffect(() => {
    if (host) setMusic(current => current && withoutKaraokeYouTube(current))
  }, [host, music?.karaoke])
  const voice = useRoomVoice(sender, profile.name, peer.active, peer.send, undefined, Boolean(music?.karaoke),
    () => Boolean(music && !music.karaoke && (musicPlaybackReader.current?.() || music.cue?.playing)))
  const stageReceive = useRef<((message: PeerMessage) => void) | null>(null)
  const stagePosition = useRef<KaraokePosition | undefined>(undefined)
  function applyStage(action: Record<string, unknown>, actor: string, isController: boolean, session: unknown) {
    const now = Date.now()
    const sample = stagePosition.current
    setMusic(current => current && current.session === session ? changeStage(current, action, actor, isController, now, sample) : current)
  }
  async function requestStage(action: Record<string, unknown>) {
    if (!music || !activity.ready) return false
    const change = { ...action, stage: music.karaoke?.id }
    if (!host) return activity.sendRequest('karaoke-action', { ...change, session: music.session })
    applyStage(change, sender, true, music.session)
    return true
  }
  useEffect(() => {
    if (music) sessionStorage.setItem('synq.music.currentRoom',room.id)
    sessionStorage.removeItem('synq.music.oauthRoom')
    return () => sessionStorage.removeItem('synq.music.currentRoom')
  }, [Boolean(music), room.id])
  const musicVersion = useRef(0)
  useEffect(() => {
    musicVersion.current = 0
  }, [controlEpoch])
  function applyAux(request: AuxAction, peerId: string, session: unknown, local: boolean) {
    setMusic(current => {
      if (!current || current.karaoke || current.session !== session || (request.action === 'skip' && request.id !== current.cue?.id)) return current
      const previous = current.aux ?? emptyAux
      const next = changeAux(previous, request, peerId, local)
      return next === previous ? current : { ...current, aux: next }
    })
  }
  function musicSnapshot() {
    return music?.karaoke ? { ...music, sound: undefined, aux: undefined } : music
  }
  function requestAux(request: AuxAction) {
    if (host) applyAux(request, request.action === 'skip' ? userId : sender, music?.session, true)
    else void activity.sendRequest('music-queue', { ...request, session: music?.session })
  }
  const musicTransport = useRef<((command: MusicTransport) => void) | null>(null)
  const pendingDelegateCommands = useRef(Promise.resolve())
  const soundTimer = useRef<number | undefined>(undefined)
  const soundDraft = useRef<{ session: string; sound: RoomSound; expiresAt: number } | null>(null)
  useEffect(() => () => { window.clearTimeout(soundTimer.current); soundDraft.current = null }, [music?.session, canControlMusic])
  const applyDelegatedMusic = useEffectEvent((request: PeerMessage) => {
    const { event, data, sender: actor } = request
    if (!host || !music || music.session !== data.session) return
    if (music.karaoke) {
      if (event === 'karaoke-action' && (data.action === 'transport' || data.action === 'next')) {
        const cue = music.cue
        const action = data.action === 'transport' && data.seek !== true && cue
          ? { ...data, position: musicPosition(cue, Date.now()) } : data
        applyStage(action, actor, true, data.session)
      }
      return
    }
    if (event === 'music-sound') {
      const sound = readRoomSound(data.sound)
      if (sound) setMusic(current => current && !current.karaoke && current.session === data.session ? { ...current, sound } : current)
      return
    }
    const command = readMusicTransport(data.command)
    if (event === 'music-next') musicTransport.current?.({ action: 'next' })
    else if (command && data.id === music.cue?.id) musicTransport.current?.(command)
  })
  function authorizeMusicRequest(message: PeerMessage) {
    const client = supabase
    if (!client) return
    pendingDelegateCommands.current = pendingDelegateCommands.current.then(async () => {
      const [devices, permission] = await Promise.all([
        client.rpc('read_room_crypto_devices', { room: room.id, target_peer: message.sender }),
        client.rpc('read_room_controls', { room: room.id }).maybeSingle(),
      ])
      const member = devices.data?.[0]?.user_id
      if (!member || permission.data?.controller_id !== userId) return
      const allowed = member === room.host_id || permission.data.members.some(entry => entry.id === member && entry.can_control)
      if (allowed) applyDelegatedMusic(message)
    }).catch(() => undefined)
  }
  const activity = useRoomActivity({ room: room.id, peer: sender, epoch: chatKeys.epoch, controlEpoch,
    secret: chatKeys.ready ? chatKeys.keys.get(chatKeys.epoch)?.secret : undefined,
    refreshKey: chatKeys.refreshActiveKey, refreshControl: social.reloadControls,
    receive: message => {
      if (message.scope === 'participant' && message.event === 'chat-delivered') {
        const ids = message.data.ids
        if (Array.isArray(ids)) confirmDelivered(ids.slice(0, 20).filter((id): id is string => typeof id === 'string' && isRoomId(id)))
        return
      }
      if (message.scope === 'participant' && music?.karaoke && message.data.session === music.session) {
        if (message.event === 'karaoke-action' && host) {
          if (message.data.action === 'transport' || message.data.action === 'next') authorizeMusicRequest(message)
          else applyStage(message.data, message.sender, false, music.session)
          return
        }
        if (message.event === 'karaoke-voice' && message.data.stage === music.karaoke.id) {
          const { event, data } = message.data
          if (typeof event === 'string' && data && typeof data === 'object' && !Array.isArray(data)) {
            const payload = data as Record<string, unknown>
            if (event === 'audio-lyrics') {
              const { text, id, turn } = payload
              if (host && typeof text === 'string' && text.length <= 12000 && new TextEncoder().encode(JSON.stringify(text)).length <= 12000) {
                const session = music.session
                setMusic(current => current?.session === session && current.karaoke?.singers[0]?.peer === message.sender &&
                  current.karaoke.turn === turn && current.cue?.kind === 'library' && current.cue.id === id &&
                  (!current.lyrics || current.lyrics.automatic)
                  ? { ...current, lyrics: { id: current.cue.id, text, automatic: true, kind: 'library' } } : current)
              }
            } else stageReceive.current?.({ sender: message.sender, event, data: payload })
          }
          return
        }
      }
      if ((!host || message.retained) && message.scope === 'controller' && message.event === 'tools-state' && message.data.type === 'music') {
        const version = message.data.version
        if (typeof version !== 'number' || !Number.isSafeInteger(version) || version <= musicVersion.current) return
        if (!message.retained) musicVersion.current = version
        const next = readSession(message.data.music)
        if (next?.cue) {
          const clock = clockOffsets.current.get(message.sender)
          const offset = next.karaoke ? clock?.offset : undefined
          const saved = message.retained ? liveState.current : undefined
          const latestCue = saved && !next.karaoke?.loadingTrack && saved.state.mode === (next.karaoke ? 'karaoke' : 'music') &&
            saved.state.mediaUrl === musicMediaUrl(next.cue)
          const age = message.retained ? message.ageSeconds ?? 0 : musicTransitSeconds(message.data.sentAt, clockNow(), clock)
          next.cue = latestCue ? { ...next.cue, position: projectedTime(liveVideoSnapshot(saved.state, saved.at), clockNow(), 0),
            playing: saved.state.isPlaying, at: Date.now() }
            : offset !== undefined ? { ...next.cue, at: next.cue.at - offset }
              : { ...next.cue, position: musicPosition(next.cue, version) + (next.cue.playing ? age : 0), at: Date.now() }
        }
        if (message.retained) {
          if (next) setMusic(previous => previous ?? { ...next, start: undefined, stream: undefined })
          return
        }
        const pending = soundDraft.current
        if (pending && next?.session === pending.session) {
          if (JSON.stringify(next.sound) === JSON.stringify(pending.sound) || pending.expiresAt <= Date.now()) soundDraft.current = null
          else next.sound = pending.sound
        }
        setMusic(previous => {
          if (next?.sound && previous?.sound && next.session === previous.session &&
            JSON.stringify(next.sound) === JSON.stringify(previous.sound)) {
            return { ...next, sound: previous.sound }
          }
          return next
        })
        return
      }
      if (host && message.scope === 'participant' && message.event === 'music-refresh') {
        announceMusic()
        return
      }
      if (host && message.scope === 'participant' && ['music-sound', 'music-transport', 'music-next'].includes(message.event)) {
        if (message.data.session === music?.session) authorizeMusicRequest(message)
        return
      }
      if (host && message.scope === 'participant' && message.event === 'music-play') {
        const entry = readMusicStart(message.data.entry)
        if (music && !music.karaoke && message.data.session === music.session && entry) playMusicRequest.current?.(entry)
        return
      }
      if (host && message.scope === 'participant' && message.event === 'music-queue') {
        if (message.data.action === 'skip') {
          const request = { ...message.data, action: 'skip' }
          void supabase?.rpc('read_room_crypto_devices', { room: room.id, target_peer: message.sender }).then(({ data }) => {
            const voter = data?.[0]?.user_id
            if (voter) applyAux(request, voter, message.data.session, false)
          })
        } else if (typeof message.data.action === 'string') {
          applyAux({ ...message.data, action: message.data.action }, message.sender, message.data.session, false)
        }
        return
      }
      if (message.scope === 'pointer') laser.receive(message)
      if (message.scope === 'participant') tools.receiveRequest(message)
      if (message.scope === 'controller' && message.event === 'tools-state') tools.receiveState(message.data)
    },
  })
  const laser = useLaser(sender, profile.name, screenShare.share?.id ?? null, activity.ready, activity.sendPointer)
  const [effects, setEffects] = useState(defaultEffects)
  const pip = useDocumentPip()
  const [stageContainer] = useState(() => {
    const container = document.createElement('div')
    container.className = 'stage-container'
    container.tabIndex = -1
    return container
  })
  const [nativeFullscreen, setFullscreen] = useState(false)
  const [immersive, setImmersive] = useState(false)
  const fullscreen = nativeFullscreen || immersive
  const [fullscreenPanel, setFullscreenPanel] = useState<'chat' | 'voice' | 'queue' | null>(null)
  const [fullscreenError, setFullscreenError] = useState('')
  const fullscreenChatButton = useRef<HTMLButtonElement>(null)
  const fullscreenQueueButton = useRef<HTMLButtonElement>(null)
  const fullscreenVoiceButton = useRef<HTMLButtonElement>(null)
  const stageHome = useRef<HTMLDivElement>(null)
  const proReceive = useRef<(payload: unknown) => void>(() => undefined)
  const overlayStage = Boolean(music || watchParty.url || screenShare.share || exhibition.state)
  const canPip = !overlayStage && Boolean(source?.kind === 'direct' || source?.kind === 'hls' || playableFile)
  const currentMode: StageMode | null = music ? (music.karaoke ? 'karaoke' : 'music') : exhibition.state ? 'exhibition' : screenShare.share
    ? screenShare.share.movie ? 'movie' : 'screen' : source ? 'video' : null
  const showVideoPreview = (host || !tvMode) && currentMode === 'video' && modeChooser === 'video-preview'
  const showModeChooser = !watchParty.url && (!currentMode || showVideoPreview || (!overlayStage && modeChooser === 'empty'))
  const showingMedia = !watchParty.url && !showModeChooser && (exhibition.state ? Boolean(exhibition.url)
    : screenShare.share ? Boolean(screenShare.stream || screenShare.movie)
      : Boolean(source && (source.kind !== 'local' || playableFile || privateVideo.url)))
  const fullscreenYouTube = fullscreen && !tvMode && !showModeChooser && !overlayStage && source?.kind === 'youtube'
  const overlayFullscreenControls = !showModeChooser && (overlayStage || (source?.kind !== 'vimeo' && source?.kind !== 'twitch'))
  const canStamp = !overlayStage && modeChooser !== 'empty' && Boolean(source) && source?.kind !== 'twitch'
  const exhibitionOnline = peer.active && !screenShare.share
  const canAddImage = exhibitionOnline && exhibition.unlocked && !exhibition.busy && (exhibition.state?.count ?? 0) < 24
  useEffect(() => { if (overlayStage) setVideoToolsOpen(false) }, [overlayStage])
  useEffect(() => { if (showModeChooser) setTheater(false) }, [showModeChooser])
  const bookmarkKey = overlayStage || modeChooser === 'empty' ? '' : key

  const { clockOffsets, broadcast, connection, showOutage, reconnect, viewers, joinNotices, trackTyping, trackVoice, latency, answerPing, broadcastTools } =
    useRoomChannel(room.id, userId, profile, controllerId, controlEpoch, sender, peer.active, peer.send, snapshot => {
      if (host) return
      realtimeVideoAt.current = clockNow()
      if (snapshot.event === 'VIDEO') {
        setModeChooser(null)
        setSearchOpen(false)
      }
      if (snapshot.source || snapshot.event === 'VIDEO') {
        savedSelection.current = { key: sourceKey(snapshot.source), item: snapshot.queueItemId ?? null }
      }
      if (sourceKey(snapshot.source) !== key) currentTime.current = null
      setSource(previous => sourceKey(previous) === sourceKey(snapshot.source) ? previous : snapshot.source)
      if (snapshot.queueItemId !== undefined) setQueueItemId(snapshot.queueItemId)
      setRemote(snapshot)
    }, payload => proReceive.current(payload), payload => {
      if (!host || overlayStage || !payload || typeof payload !== 'object') return
      const request = payload as Record<string, unknown>
      if (request.source !== (key || null) || request.queueItemId !== queueItemId) return
      if (request.command === 'queue') {
        if (request.item === null || typeof request.item === 'string') void advance(request.item ?? undefined)
      } else if (request.command === 'play' || request.command === 'pause') {
        playerCommand.current(request.command)
      } else if ((request.command === 'seek' || request.command === 'rate') &&
        typeof request.value === 'number' && Number.isFinite(request.value)) {
        playerCommand.current(request.command, request.value)
      }
    })
  const chatTimeline = useMemo(() => joinNotices.length
    ? [...chatMessages, ...joinNotices].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    : chatMessages, [chatMessages, joinNotices])
  useEffect(() => { trackVoice(voice.joined && !music?.karaoke) }, [trackVoice, voice.joined, Boolean(music?.karaoke)])
  const receiptsSent = useRef(new Set<string>())
  const sendingReceipts = useRef(false)
  const flushReceipts = useEffectEvent(async () => {
    if (!supabase || !navigator.onLine || sendingReceipts.current) return
    const ids = chatMessages.filter(message => message.user_id && message.user_id !== userId && message.key_epoch && !message.locked &&
      message.entry_kind === 'message' && !receiptsSent.current.has(message.id)).slice(-20).map(message => message.id)
    if (!ids.length) return
    sendingReceipts.current = true
    const request = new AbortController()
    const timeout = window.setTimeout(() => request.abort(), 12_000)
    try {
      const { error } = await supabase.rpc('confirm_room_chat_delivery', { room: room.id, message_ids: ids })
        .abortSignal(request.signal)
      if (request.signal.aborted) return
      const sent = !error || (error.code === 'PGRST202' && await activity.sendRequest('chat-delivered', { ids }))
      if (sent) {
        ids.forEach(id => receiptsSent.current.add(id))
        if (receiptsSent.current.size > 300) receiptsSent.current = new Set([...receiptsSent.current].slice(-200))
      }
    } catch { /* Recheck when the connection is back. */ }
    finally { window.clearTimeout(timeout); sendingReceipts.current = false }
  })
  useEffect(() => { void flushReceipts() }, [chatMessages])
  useEffect(() => {
    const retry = () => { if (!document.hidden) void flushReceipts() }
    const timer = window.setInterval(retry, 4000)
    window.addEventListener('online', retry)
    window.addEventListener('pageshow', retry)
    document.addEventListener('visibilitychange', retry)
    return () => {
      window.removeEventListener('online', retry)
      window.removeEventListener('pageshow', retry)
      document.removeEventListener('visibilitychange', retry)
      window.clearInterval(timer)
    }
  }, [])
  const lastSentAt = chatMessages.filter(message => message.user_id === userId && message.delivery === 'sent').at(-1)?.created_at
  const reloadChat = social.reloadChat
  useEffect(() => {
    if (!lastSentAt) return
    const remaining = Date.parse(lastSentAt) + 60_000 - Date.now()
    if (!(remaining > 0)) return
    // Reconcile recent receipts if this device misses their realtime notification.
    const check = window.setInterval(() => {
      if (navigator.onLine && !document.hidden) reloadChat()
    }, 6000)
    const stop = window.setTimeout(() => window.clearInterval(check), Math.min(remaining, 60_000))
    return () => { window.clearInterval(check); window.clearTimeout(stop) }
  }, [lastSentAt, reloadChat])
  const streamOfferTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(streamOfferTimer.current), [])
  function offerLibraryStream(trackId: string, url: string) {
    const id = randomId()
    window.clearTimeout(streamOfferTimer.current)
    setMusic(current => current && !current.karaoke ? { ...current, start: undefined, stream: { id, trackId, url } } : current)
    streamOfferTimer.current = window.setTimeout(() => {
      setMusic(current => current?.stream?.id === id ? { ...current, stream: undefined } : current)
    }, 12_000)
  }
  const privateManifest = host ? privateVideo.manifest : undefined
  useEffect(() => {
    if (!host || connection !== 'connected') return
    const announce = () => { void broadcastTools({ type: 'private-video', manifest: privateManifest ?? null }) }
    announce()
    if (!privateManifest) return
    const timer = window.setInterval(announce, 4000)
    return () => window.clearInterval(timer)
  }, [host, connection, broadcastTools, privateManifest])

  const galleryAnnouncement = exhibition.localState
  useEffect(() => {
    if (!host || connection !== 'connected') return
    const announce = () => { void broadcastTools({ type: 'exhibit-state', exhibit: galleryAnnouncement }) }
    announce()
    if (!galleryAnnouncement) return
    const timer = window.setInterval(announce, 4000)
    return () => window.clearInterval(timer)
  }, [host, connection, broadcastTools, galleryAnnouncement])
  useEffect(() => {
    if (!host && peer.active && connection === 'connected') peer.send('exhibit-request', {})
  }, [host, peer.active, peer.send, connection, controlEpoch])
  const galleryExpiry = useRef(0)
  useEffect(() => {
    if (!host) exhibition.setRemoteState(null)
    return () => window.clearTimeout(galleryExpiry.current)
  }, [host, controlEpoch, exhibition.setRemoteState])

  const toolsOnline = activity.ready && connection === 'connected'
  const tools = useWatchTools(host, sender, profile.name, toolsOnline, activity.sendRequest, activity.publishTools)
  const musicSessionId = music?.session
  const absentSince = useRef(new Map<string, number>())
  const pruneStage = useEffectEvent(() => {
    if (!music?.karaoke || !viewers.length) return
    const present = new Set(viewers.flatMap(v => v.peers))
    present.add(sender)
    const lineup = [...music.karaoke.singers, ...music.karaoke.waiting]
    for (const id of absentSince.current.keys()) {
      if (present.has(id) || !lineup.some(s => s.peer === id)) absentSince.current.delete(id)
    }
    for (const { peer: id } of lineup) {
      if (present.has(id)) continue
      const since = absentSince.current.get(id) ?? Date.now()
      absentSince.current.set(id, since)
      if (Date.now() - since > 10000) applyStage({ action: 'leave', stage: music.karaoke.id }, id, false, music.session)
    }
  })
  useEffect(() => {
    if (!host || !toolsOnline || !music?.karaoke) return
    const timer = window.setInterval(pruneStage, 2500)
    return () => { window.clearInterval(timer); absentSince.current.clear() }
  }, [host, toolsOnline, Boolean(music?.karaoke), musicSessionId])
  const scheduledMusicUpdate = useRef<number | undefined>(undefined)
  const announcedTransport = useRef('')
  const musicSending = useRef(false)
  const musicDirty = useRef(false)
  const hadMusic = useRef(false)
  const announceMusic = useEffectEvent(() => {
    if (!host || !activity.ready || !activity.musicRestored || (!music && !hadMusic.current)) return
    if (musicSending.current) {
      musicDirty.current = true
      return
    }
    musicSending.current = true
    musicDirty.current = false
    const snapshot = musicSnapshot()
    if (snapshot) hadMusic.current = true
    const version = Math.max(Date.now(), musicVersion.current + 1)
    musicVersion.current = version
    void activity.publishTools({ type: 'music', music: snapshot, version, sentAt: clockNow() }).then(sent => {
      if (sent && !snapshot) hadMusic.current = false
    }).finally(() => {
      musicSending.current = false
      if (musicDirty.current) announceMusic()
    })
  })
  useEffect(() => () => { musicDirty.current = false }, [])
  useEffect(() => {
    if (!host || !activity.ready || !musicSessionId || !music?.karaoke) return
    const heartbeat = window.setInterval(() => announceMusic(), 3500)
    return () => {
      window.clearInterval(heartbeat)
      window.clearTimeout(scheduledMusicUpdate.current)
      scheduledMusicUpdate.current = undefined
    }
  }, [host, activity.ready, activity.musicRestored, musicSessionId, Boolean(music?.karaoke), activity.publishTools])
  useEffect(() => () => window.clearTimeout(scheduledMusicUpdate.current), [])
  useEffect(() => {
    if (!host || !activity.ready) return
    const cue = music?.cue
    const transport = JSON.stringify([music?.session, music?.stream?.id, cue?.kind, cue?.id, cue?.playing, cue?.seekVersion])
    if (!music || announcedTransport.current !== transport) {
      announcedTransport.current = transport
      window.clearTimeout(scheduledMusicUpdate.current)
      scheduledMusicUpdate.current = undefined
      announceMusic()
      return
    }
    if (scheduledMusicUpdate.current !== undefined) return
    scheduledMusicUpdate.current = window.setTimeout(() => {
      scheduledMusicUpdate.current = undefined
      announceMusic()
    }, 90)
  }, [host, activity.ready, activity.musicRestored, music])

  useEffect(() => {
    if (host || !activity.ready) return
    const refresh = () => { if (!document.hidden) void activity.sendRequest('music-refresh', {}) }
    refresh()
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pageshow', refresh)
    return () => { document.removeEventListener('visibilitychange', refresh); window.removeEventListener('pageshow', refresh) }
  }, [host, activity.ready, activity.sendRequest])
  const activityStatus = activity.error || (chatKeys.ready ? 'Connecting to encrypted room tools…' : keyStatus)

  useEffect(() => {
    const now = performance.now()
    const cutoff = now - 4000
    for (const [id, at] of seenReactions.current) if (at < cutoff) seenReactions.current.delete(id)
    for (const entry of chatMessages) {
      if (entry.entry_kind !== 'reaction' || !entry.key_epoch || entry.locked ||
        !emojis.includes(entry.body) || seenReactions.current.has(entry.id)) continue
      const at = social.liveReactions.current.get(entry.id)
      const age = Date.now() - Date.parse(entry.created_at)
      if ((at !== undefined && at >= cutoff) || (age >= -1000 && age < 4000)) {
        seenReactions.current.set(entry.id, now)
        displayReaction.current(entry.body)
      }
    }
  }, [chatMessages, social.liveReactions])

  async function sendReaction(emoji: string) {
    if (!chatAccess.ready || !emojis.includes(emoji) || performance.now() - lastReaction.current < 750) return
    lastReaction.current = performance.now()
    const id = randomId()
    seenReactions.current.set(id, lastReaction.current)
    setReactionError('')
    displayReaction.current(emoji)
    try {
      await chatAccess.send({ id, body: emoji, videoId: null, videoTime: null, kind: 'reaction' })
      seenReactions.current.set(id, performance.now())
    } catch {
      setReactionError('Could not send the reaction. Try again.')
    }
  }

  async function sendPlaybackCommand(command: PlaybackCommand, value?: number, item?: string) {
    if (!supabase || !delegatedPlayback || connection !== 'connected' || overlayStage) return
    setControlError('')
    try {
      const { error } = await supabase.rpc('send_room_playback_command', {
        room: room.id, expected_source: key || null, expected_item: queueItemId,
        command, value, queue_item: item,
      })
      if (error) throw error
    } catch {
      setControlError('Could not send the playback command. Try again.')
    }
  }

  function requestSeek(position: number) {
    if (host) setSeekRequest({ position })
    else void sendPlaybackCommand('seek', position)
  }

  function playQueueItem(item?: string) {
    if (mobile && mobileView === 'Queue') setMobileView('stage')
    if (host) void advance(item)
    else void sendPlaybackCommand('queue', undefined, item)
  }

  useEffect(() => {
    proReceive.current = payload => {
      if (payload && typeof payload === 'object' && 'type' in payload) {
        if (payload.type === 'streaming-playback' && 'link' in payload && 'playback' in payload) {
          const playback = readPartyPlayback(payload.playback)
          const link = watchParty.url
          if (link && payload.link === link && playback) {
            setPartyPlayback(current => current?.link === link && current.playback.sampledAt > playback.sampledAt
              ? current : { link, playback })
          }
          return
        }
        if (payload.type === 'private-video' && 'manifest' in payload) {
          if (!host) privateVideo.announce(payload.manifest)
          return
        }
        if (!host && (payload.type === 'exhibit-state' || payload.type === 'state') && 'exhibit' in payload) {
          if ('to' in payload && payload.to !== sender) return
          const gallery = readExhibit(payload.exhibit)
          window.clearTimeout(galleryExpiry.current)
          exhibition.setRemoteState(gallery)
          if (gallery) galleryExpiry.current = window.setTimeout(() => exhibition.setRemoteState(null), 14000)
          return
        }
        if (payload.type === 'history-refresh') { setHistoryRevision(value => value + 1); return }
        if (payload.type === 'stop-share' && 'session' in payload && typeof payload.session === 'string'
          && /^[a-f0-9-]{36}$/i.test(payload.session)) {
          screenShare.stopSession(payload.session)
          return
        }
      }
    }
  }, [screenShare.stopSession, watchParty.url, host, sender, privateVideo.announce, exhibition.setRemoteState])
  useEffect(() => { if (!host) setModeChooser(value => value === 'video-preview' ? null : value) }, [host])
  useLayoutEffect(() => { stageHome.current?.append(stageContainer) }, [stageContainer])
  const toggleFullscreen = useCallback(async () => {
    const doc = stageContainer.ownerDocument
    setFullscreenError('')
    if (immersive) { setImmersive(false); setFullscreenPanel(null); return }
    try {
      if (doc.fullscreenElement === stageContainer) await doc.exitFullscreen()
      else if (doc === document && doc.fullscreenEnabled) {
        await stageContainer.requestFullscreen()
        if (phone && source && !overlayStage) {
          const orientation = window.screen.orientation as ScreenOrientation & { lock?: (value: string) => Promise<void> }
          void orientation?.lock?.('landscape').catch(() => undefined)
        }
      }
      else if (mobile && doc === document) setImmersive(true)
      else setFullscreenError('Fullscreen is unavailable in this browser.')
    } catch {
      if (mobile && doc === document) setImmersive(true)
      else setFullscreenError('Could not switch fullscreen.')
    }
  }, [stageContainer, mobile, immersive, phone, source, overlayStage])
  useEffect(() => {
    if (!immersive) return
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape' && !document.querySelector('dialog[open]')) { setImmersive(false); setFullscreenPanel(null) } }
    window.addEventListener('keydown', escape)
    if (!showingMedia) { setImmersive(false); setFullscreenPanel(null) }
    return () => window.removeEventListener('keydown', escape)
  }, [immersive, showingMedia])
  const restorePreview = useCallback(() => {
    setModeChooser(null)
    setSearchOpen(false)
    setTheater(false)
    if (document.fullscreenElement === stageContainer) void toggleFullscreen()
  }, [stageContainer, toggleFullscreen])
  const previewControls = showVideoPreview ? restorePreview : undefined
  const playbackKey = `${key}:${queueItemId ?? ''}`
  const failedEmbed = host && !overlayStage && embedFailure?.key === playbackKey ? embedFailure : null
  const sidebarPreview = showVideoPreview && !failedEmbed && !mobile && !tvMode && !fullscreen && !theater && !pip.windowTarget
  const layoutRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const layout = layoutRef.current
    if (!sidebarPreview || !layout) return
    const composer = layout.querySelector<HTMLElement>('.chat-form')
    const preview = layout.querySelector<HTMLElement>('.active-stage[data-minimized=true]')
    if (!composer || !preview) return
    const positionPreview = () => {
      if (!composer.getClientRects().length) return
      const inset = layout.getBoundingClientRect().bottom - composer.getBoundingClientRect().top
      layout.style.setProperty('--watch-composer-inset', Math.max(0, inset) + 'px')
      layout.style.setProperty('--watch-preview-height', preview.offsetHeight + 'px')
    }
    positionPreview()
    const observer = new ResizeObserver(positionPreview)
    for (const element of [layout, composer, preview]) observer.observe(element)
    return () => {
      observer.disconnect()
      layout.style.removeProperty('--watch-composer-inset')
      layout.style.removeProperty('--watch-preview-height')
    }
  }, [sidebarPreview])
  const recoverEmbed = useEffectEvent(() => { void endFailedEmbed() })
  useEffect(() => {
    if (!failedEmbed) return
    const deadline = Date.now() + 5000
    setReturnSeconds(5)
    const timer = window.setInterval(() => {
      setReturnSeconds(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)))
    }, 250)
    const finish = window.setTimeout(() => {
      window.clearInterval(timer)
      setReturnSeconds(0)
      recoverEmbed()
    }, 5000)
    return () => {
      window.clearInterval(timer)
      window.clearTimeout(finish)
    }
  }, [failedEmbed])
  useEffect(() => {
    if (embedFailure && embedFailure.key !== playbackKey) setEmbedFailure(null)
  }, [embedFailure, playbackKey])
  useEffect(() => {
    function update() {
      const active = document.fullscreenElement === stageContainer
      setFullscreen(active)
      if (active) stageContainer.focus({ preventScroll: true })
      else setFullscreenPanel(null)
    }
    function shortcut(event: KeyboardEvent) {
      if (event.code !== 'KeyF' || !isRoomShortcut(event) || stageContainer.ownerDocument !== document) return
      if (!showingMedia && document.fullscreenElement !== stageContainer) return
      event.preventDefault()
      void toggleFullscreen()
    }
    document.addEventListener('fullscreenchange', update)
    window.addEventListener('keydown', shortcut)
    return () => {
      document.removeEventListener('fullscreenchange', update)
      window.removeEventListener('keydown', shortcut)
    }
  }, [stageContainer, toggleFullscreen, showingMedia])
  useEffect(() => {
    if (!fullscreen) return
    let timeout: number | undefined
    const revealControls = () => {
      stageContainer.dataset.controlsVisible = 'true'
      window.clearTimeout(timeout)
      timeout = window.setTimeout(() => delete stageContainer.dataset.controlsVisible, stageContainer.querySelector('.phone-fullscreen-title') ? 3000 : 2500)
    }
    const tapControls = (event: PointerEvent) => {
      if (stageContainer.querySelector('.phone-fullscreen-title') && event.target instanceof Element &&
          event.target.closest('.watch-screen') && stageContainer.dataset.controlsVisible) {
        window.clearTimeout(timeout)
        delete stageContainer.dataset.controlsVisible
      } else revealControls()
    }
    const focusControls = (event: FocusEvent) => {
      if (event.target instanceof Element && event.target.matches(':focus-visible')) revealControls()
    }
    revealControls()
    stageContainer.addEventListener('pointermove', revealControls)
    stageContainer.addEventListener('pointerdown', tapControls)
    stageContainer.addEventListener('focusin', focusControls)
    document.addEventListener('keydown', revealControls)
    return () => {
      window.clearTimeout(timeout)
      delete stageContainer.dataset.controlsVisible
      stageContainer.removeEventListener('pointermove', revealControls)
      stageContainer.removeEventListener('pointerdown', tapControls)
      stageContainer.removeEventListener('focusin', focusControls)
      document.removeEventListener('keydown', revealControls)
    }
  }, [fullscreen, stageContainer])
  useEffect(() => {
    if (!canPip && pip.windowTarget) pip.close()
  }, [canPip, pip.windowTarget, pip.close])
  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.code !== 'KeyB' || !isRoomShortcut(event)) return
      const time = currentTime.current
      if (time === null || !bookmarkKey || !toolsOnline) return
      event.preventDefault()
      tools.bookmark(bookmarkKey, time, '')
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [bookmarkKey, toolsOnline, tools.bookmark])

  useEffect(() => {
    peerReceive.current = message => {
      if (message.event === 'clock-ping') answerPing(message.data, message.sender)
      if (host && message.event === 'state-request') setAnchorRequest(value => value + 1)
      if (host && message.event === 'exhibit-request' && galleryAnnouncement) {
        void broadcastTools({ type: 'exhibit-state', to: message.sender, exhibit: galleryAnnouncement })
      }
      void screenShare.receive(message)
      voice.receive(message)
      void exhibition.receive(message)
      void privateVideo.receiveSignal(message)
      void devices.receive(message)
    }
  }, [answerPing, screenShare.receive, voice.receive, exhibition.receive, privateVideo.receiveSignal,
    devices.receive, host, galleryAnnouncement, broadcastTools])

  const publish = useCallback((event: PlaybackEvent, state: Playback, item = queueItemId) => {
    if (host && playbackId && state.source && sourceKey(state.source) === key && item === queueItemId && event !== 'VIDEO') {
      savePlaybackPosition(resumeKey, playbackId, state)
    }
    if (host && liveReady && !overlayStage && event !== 'BUFFER_WAIT') {
      void publishLive(controlEpoch, { mode: state.source ? 'video' : 'idle', url: state.source && (sourceLink(state.source) || sourceKey(state.source)),
        videoKey: sourceKey(state.source), queueItemId: item, playing: state.playing, rate: state.rate, time: state.time,
        force: event === 'SEEK' || event === 'VIDEO' })
    }
    void broadcast(event, state, item)
  }, [broadcast, host, key, playbackId, queueItemId, resumeKey, controlEpoch, liveReady, overlayStage, publishLive])

  useEffect(() => {
    if (connection !== 'connected' || !host || !liveReady || source || overlayStage) return
    const lastMode = liveState.current?.state.mode
    if ((lastMode === 'music' || lastMode === 'karaoke') && !activity.musicRestored) return
    publish('HEARTBEAT', initialPlayback(null))
  }, [connection, host, liveReady, source, overlayStage, publish, anchorRequest, activity.musicRestored])

  const recordLiveMode = useEffectEvent((force = false) => {
    if (music) {
      const cue = music.cue
      void publishLive(controlEpoch, { mode: music.karaoke ? 'karaoke' : 'music', url: cue && musicMediaUrl(cue),
        playing: Boolean(cue?.playing), time: cue ? musicPosition(cue, Date.now()) : 0, rate: 1, force })
    } else if (watchParty.url) {
      const sample = partyPlayback?.playback
      void publishLive(controlEpoch, { mode: 'watch-party', url: watchParty.url,
        playing: Boolean(sample?.playing), time: sample?.position ?? 0, rate: sample?.rate ?? 1, duration: sample?.duration })
    } else if (exhibition.state) {
      void publishLive(controlEpoch, { mode: 'exhibition', url: `synq:exhibition:${exhibition.state.session}`, playing: false, time: 0, rate: 1 })
    } else if (screenShare.share) {
      const share = screenShare.share
      void publishLive(controlEpoch, { mode: share.movie ? 'movie' : 'screen', url: `synq:screen:${share.session}`,
        playing: !share.finished && !screenShare.movie?.paused, time: screenShare.movie?.currentTime ?? 0, rate: 1 })
    }
  })
  useEffect(() => {
    if (!host || !liveReady || !overlayStage) return
    recordLiveMode(true)
    const timer = window.setInterval(() => recordLiveMode(), 20_000)
    return () => window.clearInterval(timer)
  }, [host, liveReady, overlayStage, controlEpoch, music?.session, music?.cue?.id, music?.cue?.playing,
    music?.cue?.seekVersion, watchParty.url, partyPlayback?.playback.playing, partyPlayback?.playback.seekVersion,
    exhibition.state?.session, screenShare.share?.session, screenShare.share?.finished])

  async function recordPlayback() {
    if (!supabase || !host || !source || !key) return
    const identity = JSON.stringify([key, queueItemId])
    if (recorded.current === identity || historyPending.current === identity) return
    historyPending.current = identity
    try {
      const { data, error } = await supabase.rpc('record_room_play', {
        room: room.id, expected_source: key, expected_item: queueItemId, media_title: historyTitle(source),
      })
      if (error || !data) return
      if (historyPending.current === identity) recorded.current = identity
      setHistoryRevision(value => value + 1)
      broadcastTools({ type: 'history-refresh' })
      social.reload()
    } catch {
      // History is best-effort and must never interrupt playback.
    } finally {
      if (historyPending.current === identity) historyPending.current = null
    }
  }

  async function selectSource(next: MediaSource | null, start = false) {
    if (!supabase) return 'Could not update the room video. Try again.'
    const { data, error } = await supabase.from('rooms').update({
      video_id: next?.kind === 'youtube' ? next.id : null, media_source: next, queue_item_id: null,
    }).eq('id', room.id).select('playback_id').single()
    if (error) throw error
    savedSelection.current = { key: sourceKey(next), item: null }
    currentTime.current = null
    setSeekRequest(null)
    setQueueItemId(null)
    setPlaybackId(data?.playback_id)
    setAutoPlay(start)
    recorded.current = null
    setSource(next)
    publish('VIDEO', initialPlayback(next), null)
    return null
  }

  async function stopVideo() {
    if (!host || !source || changing.current || screenShare.starting) return false
    setMediaError('')
    changing.current = true
    setSaving(true)
    try {
      const problem = await selectSource(null)
      if (problem) { setMediaError(problem); return false }
      setLocalFile(null)
      setModeChooser(null)
      return true
    } catch {
      setMediaError('Could not close the room video. Try again.')
      return false
    } finally {
      changing.current = false
      setSaving(false)
    }
  }

  async function endFailedEmbed() {
    if (!failedEmbed) return
    setEndingMode(null)
    if (await stopVideo()) setSearchOpen(true)
  }

  function endSharedSession(session: string) {
    screenShare.stopSession(session)
    broadcastTools({ type: 'stop-share', session })
  }

  async function startMusicMode(karaoke = false) {
    if (!host || (source && !await stopVideo())) return
    setSearchOpen(false)
    setModeChooser(null)
    setMusic({ session: crypto.randomUUID(), cue: null, karaoke: karaoke ? createKaraoke() : undefined })
  }

  function endMusicSession(session: string) {
    if (!host || music?.session !== session) return
    setMusic(null)
    setModeChooser('empty')
  }

  function openModes() {
    if (!currentMode) return
    if ((currentMode === 'karaoke' || currentMode === 'music') && music) {
      if (!host) return
      if (liveKaraokeSession === music.session) {
        setEndingMode({ mode: 'karaoke', session: music.session })
      } else endMusicSession(music.session)
      return
    }
    if (currentMode === 'video') {
      if (host) setModeChooser('video-preview')
      return
    }
    if (currentMode === 'exhibition') {
      const gallery = exhibition.state
      if (!host || !gallery) return
      exhibition.end()
      returnFromShare()
      return
    }
    const session = screenShare.share?.session
    if (session && (host || screenShare.sharing)) {
      endSharedSession(session)
      returnFromShare(currentMode === 'movie' && !requestedActivity)
    }
  }

  function returnFromShare(movie = false) {
    if (movie && host) {
      setModeChooser(source ? 'video-preview' : 'empty')
      setShowUploadFirst(true)
      setSearchOpen(true)
      return
    }
    setModeChooser('empty')
    if (host && source) void stopVideo()
  }

  function confirmEndMode() {
    if (!endingMode) return
    setEndingMode(null)
    endMusicSession(endingMode.session)
  }

  function openVideoMode() {
    if (screenShare.share) endSharedSession(screenShare.share.session)
    if (exhibition.state) exhibition.end()
    setModeChooser(null)
  }

  async function startExhibition() {
    if (!host || !peer.active || connection !== 'connected' || changing.current || screenShare.starting) return
    if (!await exhibition.start()) return
    if (screenShare.share) endSharedSession(screenShare.share.session)
    setModeChooser(null)
  }

  async function startSharedMode(file?: File, quality: ScreenShareQuality = 'detail') {
    if (!host || !peer.active || connection !== 'connected' || changing.current || screenShare.starting) return
    const previous = screenShare.share?.session
    const started = file ? await screenShare.startMovie(file) : await screenShare.start(quality)
    if (!started) return
    if (previous) endSharedSession(previous)
    if (exhibition.state) exhibition.end()
    setModeChooser(null)
    setSearchOpen(false)
  }

  async function controlWatchParty(action: 'start' | 'end') {
    if (!watchParty.url) return
    const problem = await updateWatchParty(action, watchParty.url)
    setWatchPartyError(problem ?? '')
  }

  async function selectVideoLink(link: string) {
    const service = streamingWatchLink(link)
    if (!service) return changeSource(link, true)
    if (changing.current || screenShare.starting) return 'Wait for the current mode change to finish.'
    const problem = await updateWatchParty('set', service.url)
    if (!problem) openVideoMode()
    return problem
  }

  async function changeSource(input: RemoteSource | string, start = false) {
    if (!host || connection !== 'connected') return 'Reconnect before selecting a new room video.'
    if (changing.current || screenShare.starting) return 'Wait for the current mode change to finish.'
    setMediaError('')
    changing.current = true
    setSaving(true)
    try {
      const resolved = typeof input === 'string' ? await resolveMediaLink(input, room.id) : { source: input }
      if ('error' in resolved) return resolved.error
      if (resolved.source.kind === 'youtube' && await checkYouTubeEmbedding(resolved.source.id) === false) {
        return 'This video is unavailable for embedded playback. Choose another video.'
      }
      const sameSource = sourceKey(resolved.source) === key
      const problem = sameSource ? null : await selectSource(resolved.source, start)
      if (sameSource && start && modeChooser === 'empty') setAutoPlay(true)
      if (!problem) {
        openVideoMode()
        if (mobile) stageHome.current?.scrollTo({ top: 0 })
      }
      return problem
    } catch {
      return 'Could not update the room video. Try again.'
    } finally {
      changing.current = false
      setSaving(false)
    }
  }

  async function startPrivateVideo(file: File) {
    if (!host || !peer.active || connection !== 'connected' || changing.current || screenShare.starting) return
    changing.current = true
    setSaving(true)
    setMediaError('')
    try {
      const prepared = await preparePrivateVideo(room.id, sender, file)
      const problem = await selectSource(prepared.source)
      if (problem) { setMediaError(problem); return }
      setLocalFile({ digest: prepared.source.digest, file: prepared.video.file })
      privateVideo.serve(prepared.video)
      openVideoMode()
      setSearchOpen(false)
    } catch (cause) {
      setMediaError(cause instanceof Error && cause.message.startsWith('Choose an MP4') ? cause.message
        : 'Could not prepare the encrypted video. Check browser support and try again.')
    } finally {
      changing.current = false
      setSaving(false)
    }
  }

  async function loadFile(file?: File) {
    if (!file || changing.current || screenShare.starting) return
    if (file.size === 0 || (!file.type.startsWith('video/') && !/\.(mp4|webm|mkv)$/i.test(file.name))) {
      setMediaError('Select a nonempty video file.')
      return
    }
    changing.current = true
    setSaving(true)
    setMediaError('')
    try {
      const next = await localSource(file)
      if (!host && (source?.kind !== 'local' || source.privateFile || next.digest !== source.digest)) {
        setMediaError('This file differs from the host’s file. Select the same copy.')
        return
      }
      if (host && (connection !== 'connected')) {
        setMediaError('Reconnect before selecting a new room source.')
        return
      }
      if (host) {
        if (sourceKey(next) !== key) await selectSource(next)
        openVideoMode()
      }
      setLocalFile({ digest: next.digest, file })
    } catch {
      setMediaError('Could not verify or load the local file.')
    } finally {
      changing.current = false
      setSaving(false)
    }
  }

  async function advance(item?: string, restoreStage = true) {
    if (!supabase || !host || !videoQueueVisible || (!restoreStage && showModeChooser) ||
      changing.current || screenShare.starting || overlayStage || connection !== 'connected') return
    changing.current = true
    setSaving(true)
    setMediaError('')
    try {
      const expected = { room: room.id, expected_source: savedSelection.current.key || null, expected_item: savedSelection.current.item }
      const request = item
        ? supabase.rpc('play_room_queue_item', { ...expected, selected_item: item })
        : supabase.rpc('advance_media_queue', expected)
      const { data, error } = await request.maybeSingle()
      if (error) throw error
      const next = data && storedSource(data.media_source, data.video_id)
      if (data && next && data.queue_item_id !== expected.expected_item) {
        currentTime.current = null
        setSeekRequest(null)
        setQueueItemId(data.queue_item_id)
        setPlaybackId(data.playback_id)
        setAutoPlay(true)
        recorded.current = null
        savedSelection.current = { key: sourceKey(next), item: data.queue_item_id }
        setSource(next)
        publish('VIDEO', initialPlayback(next), data.queue_item_id)
        if (restoreStage) { setModeChooser(null); setSearchOpen(false) }
      }
      social.reload()
    } catch {
      setMediaError('Could not advance the queue. Click Play next to retry.')
    } finally {
      changing.current = false
      setSaving(false)
    }
  }

  const onlineCount = viewers.filter(viewer => viewer.id !== userId).length
  const canChooseModes = Boolean(!watchParty.url && currentMode && !showModeChooser && !pip.windowTarget
    && (host || (screenShare.sharing && currentMode !== 'exhibition')))
  const connectionLabel = showOutage ? 'Reconnecting…' : connection === 'connected' || viewers.length
    ? `${onlineCount} online` : 'Connecting…'

  const watchCinema = !tvMode && !overlayStage && Boolean(source && (source.kind !== 'local' || source.privateFile))
  const [landscapeQuery] = useState(() => matchMedia('(orientation: landscape) and (max-height: 500px) and (max-width: 980px)'))
  const [compactLandscape, setCompactLandscape] = useState(landscapeQuery.matches)
  useEffect(() => {
    const change = () => setCompactLandscape(landscapeQuery.matches)
    landscapeQuery.addEventListener('change', change)
    return () => landscapeQuery.removeEventListener('change', change)
  }, [landscapeQuery])
  useEffect(() => {
    if (compactLandscape && watchCinema && showingMedia && !tvMode && !document.fullscreenElement) {
      setImmersive(true)
      return () => { setImmersive(false); setFullscreenPanel(null) }
    }
  }, [compactLandscape, watchCinema, showingMedia, tvMode])
  const phoneWatch = (phone || compactLandscape) && !tvMode && watchCinema
  const youtubeId = source?.kind === 'youtube' ? source.id : null
  const [videoInfo, setVideoInfo] = useState<{id: string; title: string; channel: string | null} | null>(null)
  const [playingEntry, setPlayingEntry] = useState<{id: string; title: string; channel_name: string | null; queued_by: string | null} | null>(null)
  useEffect(() => {
    if (!phoneWatch || !queueItemId || !supabase) return
    const abort = new AbortController()
    void Promise.resolve(supabase.from('room_queue').select('id,title,channel_name,queued_by').eq('room_id',room.id).eq('id',queueItemId).abortSignal(abort.signal).maybeSingle()).then(({data}) => {
      if (!abort.signal.aborted) setPlayingEntry(data)
    })
    return () => abort.abort()
  }, [phoneWatch, queueItemId, room.id])
  const [copiedLink, setCopiedLink] = useState('')
  useEffect(() => {
    if (!phoneWatch || !youtubeId) return
    let active = true
    void videoMetadata(youtubeId).then(info => { if (active) setVideoInfo({ ...info, id: youtubeId }) })
    return () => { active = false }
  }, [phoneWatch, youtubeId])
  const currentQueueItem = social.queue.find(item => item.id === queueItemId) ?? (playingEntry?.id === queueItemId ? playingEntry : null)
  const currentInfo = videoInfo?.id === youtubeId ? videoInfo : null
  const videoTitle = currentQueueItem?.title || currentInfo?.title || (source?.kind === 'local' ? source.name : 'Room video')
  const videoChannel = currentQueueItem?.channel_name || currentInfo?.channel
  const upcoming = social.queue.filter(item => item.id !== queueItemId)
  const attribution = currentQueueItem?.queued_by
  const syncLabel = connection === 'connected' ? 'Synced' : 'Connecting'
  function browseVideos() {
    setModeChooser('video-preview')
    setSearchOpen(true)
  }
  const showVideoPicker = (host || phoneWatch) && searchOpen && showModeChooser
  const offlineVideo = source?.kind === 'local' && !source.privateFile
  const videoQueueVisible = !watchParty.url && (showVideoPicker || currentMode === 'movie' ||
    (currentMode === 'video' && !showModeChooser && !offlineVideo))
  const canPlayVideoQueue = videoQueueVisible && canControlPlayback && !saving && !screenShare.starting &&
    !overlayStage && connection === 'connected'
  const canPlayNext = videoQueueVisible && !showModeChooser && !overlayStage && canControlPlayback && social.queue.length > 0
  const sidebarQueue = music?.karaoke && !watchParty.url ? {
    kind: 'karaoke' as const,
    count: music.karaoke.songs.length,
    content: <div className="social-scroll" ref={setKaraokeQueueTarget} />,
  } : music && !watchParty.url ? {
    kind: 'music' as const,
    count: music.aux?.tracks.length ?? 0,
    content: <section className="social-scroll music-queue-pane" aria-label="Music queue">
      <div ref={setMusicQueueTarget} />
      <div className="music-queue-lineup">
        {music.aux?.tracks.length ? <>
          <h3>Up next</h3>
          <QueueList rows={ranked(music.aux).map(track => ({
            id: track.id, title: track.title, detail: `Queued by ${track.name}`, votes: track.votes.length, voted: track.votes.includes(sender),
            art: <span className="queue-thumb queue-media-icon"><Disc3 size={18} aria-hidden="true" /></span>,
          }))} vote={id => requestAux({ action: 'vote', id, voted: !music.aux?.tracks.find(track => track.id === id)?.votes.includes(sender) })} />
        </> : <div className="music-queue-empty">
          <ListVideo size={22} aria-hidden="true" /><strong>The queue is empty</strong><p>Add a track from the shared library.</p>
        </div>}
      </div>
    </section>,
  } : videoQueueVisible ? {
    kind: 'video' as const,
    items: social.queue,
    play: canControlPlayback ? playQueueItem : undefined,
    canPlay: canPlayVideoQueue,
  } : undefined
  const roomView = mobileView === 'Queue' && !sidebarQueue ? 'Chat' : mobileView
  const hasSidebarQueue = Boolean(sidebarQueue)
  useEffect(() => {
    if (!hasSidebarQueue) setMobileView(current => current === 'Queue' ? 'Chat' : current)
  }, [hasSidebarQueue])
  const splitWatch = mobile && !fullscreen && watchCinema && !showModeChooser && roomView === 'Chat'
  const mobileActivity = mobile && roomView !== 'stage'
  const [mobilePreview, setMobilePreview] = useState(0)
  const [mobileUnread, setMobileUnread] = useState(false)
  const dockTrigger = useRef<HTMLElement | null>(null)
  function openCommunication(view: Exclude<MobileRoomView, 'stage'>) {
    if (!mobileActivity && document.activeElement instanceof HTMLElement) dockTrigger.current = document.activeElement
    setMobileView(view)
  }
  function closeCommunication() {
    setMobileView('stage')
    requestAnimationFrame(() => dockTrigger.current?.focus({ preventScroll: true }))
  }
  function closeVideoPicker() {
    setSearchOpen(false)
    setShowUploadFirst(false)
  }
  const showModesBack = showVideoPicker || canChooseModes
  const modesBack = showModesBack && <button type="button" className="button button-outline mode-back" data-tv-back
    aria-label="Back to modes" title="Back to modes"
    disabled={showVideoPicker && (saving || screenShare.starting)}
    onClick={showVideoPicker ? closeVideoPicker : openModes}>
    <ArrowLeft size={16} aria-hidden="true" />{phone && showVideoPicker && "Stage"}
  </button>
  const navTarget = !mobile && !tvMode ? document.querySelector('.site-header .header-inner') : null
  const stageModesBack = fullscreen || (navTarget && !pip.windowTarget) ? null : modesBack
  const peopleTab = useRef<HTMLButtonElement>(null)
  const [requestedActivity, requestActivity] = useState<NavActivity | null>(null)
  const [screenSetup, setScreenSetup] = useState(false)
  const choosingScreen = showModeChooser && screenSetup
  const navReady = peer.active && connection === 'connected'
  const navBusy = saving || screenShare.starting || exhibition.preparing
  const goToStage = choosingScreen ? () => setScreenSetup(false) : showVideoPicker ? closeVideoPicker : openModes
  const navActivity: NavActivity | null = showVideoPicker ? 'video' : choosingScreen ? 'screen' : showModeChooser ? null : currentMode === 'exhibition' ? 'gallery'
    : currentMode === 'movie' || offlineVideo ? 'offline' : currentMode
  function switchActivity(mode: NavActivity) {
    if (!host || navBusy || watchParty.url || pip.windowTarget) return
    setScreenSetup(false)
    if (mode === 'offline' && showModeChooser && !showVideoPicker && navReady) { fileInput.current?.click(); return }
    requestActivity(mode)
    if (showVideoPicker) closeVideoPicker()
    else if (!showModeChooser) openModes()
  }

  const backToRooms = (
    <a className="button button-outline room-back" aria-label={guest ? 'Disconnect' : 'Back to rooms'} href={guest ? deviceJoinUrl() : inviteUrl()} onClick={event => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      event.preventDefault()
      back()
    }}><ArrowLeft size={16} aria-hidden="true" /> <span>{guest ? 'Disconnect' : 'Back to rooms'}</span></a>
  )
  const roomDetails = (
    <div className="room-activity-identity">
      <RoomPicture picture={roomCover(picture)} previewName={room.name} />
      <div className="room-activity-title">
        <h1 title={room.name}>{room.name}</h1>
        <div className="screening-badges">
          {(owner || host) && <span className="screening-role">
            {owner ? 'Host' : 'Controlling playback'}
          </span>}
          <span className="screening-connection" data-state={connection} role="status">
            <i aria-hidden="true" /> {connectionLabel}
            {connection === 'connected' && latency !== null && <small>{latency} ms RTT</small>}
          </span>
        </div>
      </div>
    </div>
  )

  const privateFilePrompt = privateSource ? (
    <StagePrompt icon={Clapperboard} title={host ? 'Private video unavailable' : 'Encrypted original video'}
      description={host ? 'Start a new encrypted share from Upload.'
        : !privateVideo.available ? 'Waiting for the host’s encrypted share.'
        : !privateVideo.unlocked ? mediaKeyStatus
        : privateVideo.progressive ? 'This device streams the original file as playback needs it.'
        : 'The original file buffers on this device before synchronized playback.'}>
      {!host && privateVideo.available && privateVideo.unlocked && (privateVideo.progress !== null
          ? <span role="status">{privateVideo.progressive ? 'Connecting for encrypted playback…' : `Receiving original video… ${privateVideo.progress}%`}</span>
          : <button className="button button-primary" onClick={() => void privateVideo.download()}>Receive video</button>)}
      {privateVideo.error && <p className="notice" role="alert">{privateVideo.error}</p>}
    </StagePrompt>
  ) : undefined

  const reactionFlood = <RoomReactionFlood receiver={displayReaction} simple={mobile}
    target={pip.windowTarget?.document ?? document} inActivity={!fullscreen && (mobile ? mobileActivity : showModeChooser && !showVideoPicker)}
    activityTarget={reactionActivity} />
  const reactionPicker = <ReactionPicker online={chatAccess.ready}
    react={emoji => void sendReaction(emoji)} />
  const playNextButton = canPlayNext && <button type="button" className="utility-button"
    disabled={!canPlayVideoQueue} onClick={() => playQueueItem()}>
    <SkipForward size={16} /> <span>Play next</span>
  </button>

  const useVideoTransport = !fullscreen && Boolean(source) && !overlayStage && !showModeChooser
  const stageViewControls = !fullscreen && !showModeChooser && (showingMedia || theater || useVideoTransport) && <>
    {useVideoTransport && <button type="button" className="icon-button room-toggle video-tools-action"
      aria-label="Video tools" title="Video tools" onClick={() => setVideoToolsOpen(true)}><SlidersHorizontal size={16} /></button>}
    {!mobile && (showingMedia || theater) && <button type="button" className="icon-button room-toggle theater-action" aria-pressed={theater}
      aria-label={theater ? 'Exit theater' : 'Theater'} title={theater ? 'Exit theater' : 'Theater'}
      onClick={() => setTheater(value => !value)}>
      {theater ? <Shrink size={16} /> : <Expand size={16} />}
    </button>}
    {watchCinema && !phone && !pip.windowTarget && <button type="button" className="icon-button room-toggle"
      aria-label="Mini-player" title="Mini-player" onClick={() => { setTheater(false); setModeChooser('video-preview') }}>
      <PictureInPicture2 size={16} />
    </button>}
    {!mobile && pip.supported && canPip && <button type="button" className="icon-button room-toggle"
      aria-label={pip.windowTarget ? 'Close floating window' : 'Open floating window'} title={pip.windowTarget ? 'Close floating window' : 'Open floating window'}
      onClick={() => pip.windowTarget ? pip.close() : void pip.open(stageContainer)}>
      <ExternalLink size={16} />
    </button>}
    {showingMedia && !pip.windowTarget && (!mobile || document.fullscreenEnabled || watchCinema) && <button type="button" className="icon-button room-toggle"
      aria-label="Fullscreen" title="Fullscreen (F)" onClick={() => void toggleFullscreen()}><Maximize size={17} /></button>}
  </>

  async function changeMembership(action: RoomMembershipAction) {
    if (!supabase) throw new Error('The room service is unavailable.')
    const { data, error } = await supabase.rpc(action === 'delete' ? 'delete_room' : 'leave_room', { room: room.id })
    if (error?.code === 'PGRST202') throw new Error('Apply the leave and delete rooms migration in Supabase.')
    if (error || data !== true) throw new Error(action === 'delete' ? 'Could not delete the room. Try again.' : 'Could not leave the room. Try again.')
    onExit()
  }

  function settingsMenu(clearChat?: () => void) {
    return <RoomMenu label="Room options" className="room-options-menu" content={close => <>
        {mobile && renderThemeToggle(close)}
        {owner && <button type="button" disabled={pictureBusy} onClick={() => {
          close()
          setPictureError('')
          coverDialog.current?.showModal()
        }}><Images size={16} /> Change room cover</button>}
        {owner && <button type="button" onClick={() => { close(); setControlOpen(true) }}><ShieldCheck size={16} /> Room control</button>}
        <button type="button" onClick={() => { close(); setHistoryOpen(true) }}><History size={16} /> Watch history</button>
        {clearChat && <button type="button" className="room-menu-danger" onClick={() => { close(); clearChat() }}>
          <Trash2 size={16} aria-hidden="true" /> Delete chat
        </button>}
        <button type="button" className="room-menu-danger" onClick={() => { close(); setMembershipAction(owner ? 'delete' : 'leave') }}>
          {owner ? <><Trash2 size={16} /> Delete this room</> : <><LogOut size={16} /> Leave room</>}
        </button>
      </>}>
        {navTarget || mobile ? <Settings size={21} /> : <Ellipsis size={20} aria-hidden="true" />}
      </RoomMenu>
  }

  function roomActions(clearChat?: () => void) {
    return <>
      {owner && <JoinRequests roomId={room.id} />}
      {!navTarget && <button type="button" className="button button-outline room-invite-action" aria-label="Invite people" title="Invite people"
        onClick={() => setInvite(true)}><UserPlus size={17} aria-hidden="true" /></button>}
      {!navTarget && settingsMenu(clearChat)}
    </>
  }

  const mobileActivityId = watchParty.url || currentMode === 'movie' ? 'video' : navActivity
  const contextActivity = portals.find(activity => activity.id === mobileActivityId) ?? portals[mobilePreview]!
  let contextTitle: string | undefined
  if (watchParty.url) contextTitle = 'Watch party'
  else if (!showModeChooser) {
    if (screenShare.share?.movie) contextTitle = screenShare.share.movie
    else if (navActivity === 'karaoke') contextTitle = music?.karaoke?.current?.title
    else if (navActivity === 'music') contextTitle = music?.aux?.tracks.find(track => track.id === music?.cue?.id)?.title
    else if (source?.kind === 'local' && (navActivity === 'offline' || navActivity === 'video')) contextTitle = source.name
    else if (navActivity === 'video') contextTitle = social.queue.find(item => item.id === queueItemId)?.title
  }
  const contextStatus = watchParty.url || (navActivity && !showModeChooser)
    ? 'Active on stage' : navActivity ? 'Setting up' : 'Activity preview'
  const phoneListening = Boolean(mobile && phone && music && !music.karaoke && !fullscreen)
  const phoneLibraryVisible = phoneListening && navActivity === 'music' && !watchParty.url
  const listeningPresence = { controller: host ? profile.name : viewers.find(v => v.id === controllerId)?.name, connected: activity.ready }
  const navigation = <RoomNavigation modeTarget={modeTarget} listeningTools={phoneLibraryVisible ? <div className="phone-music-tools" ref={setPhoneMusicTools}/> : undefined}
        listeningStatus={phoneLibraryVisible ? [activity.ready ? `${onlineCount + 1} in room` : 'Connecting…', listeningPresence.controller && listeningPresence.controller + ' controlling'].filter(Boolean).join(' · ') : undefined}
        phone={phone} mobileBack={mobile ? backToRooms : undefined} communicationOpen={mobileActivity}
        previewIndex={mobile && !navActivity && !watchParty.url ? mobilePreview : undefined} name={room.name} code={room.invite_code}
        hostName={owner ? profile.name : viewers.find(v => v.id === room.host_id)?.name}
        role={owner ? 'Owner' : host ? 'Controlling playback' : 'Member'} status={connectionLabel}
        viewers={viewers.some(v => v.id === userId) ? viewers : [{ id: userId, ...profile }, ...viewers]}
        activity={mobile && currentMode === 'movie' ? 'video' : navActivity} title={watchParty.url ? 'Watch Party' : currentMode === 'movie' ? 'Shared Video' : undefined}
        online={connection === 'connected'} canSwitch={host && !watchParty.url && !pip.windowTarget}
        disabled={id => navBusy || (!navReady && id !== 'music') || (id === 'screen' && Boolean(screenShare.screenUnavailable))}
        choose={switchActivity} stage={(choosingScreen || showModesBack) && !navBusy ? goToStage : undefined}
        people={() => mobile ? openCommunication('People') : peopleTab.current?.click()} invite={() => setInvite(true)} requests={owner && <JoinRequests roomId={room.id} />} settings={settingsMenu(owner && chatTimeline.length ? () => { setTheater(false); if (mobile) openCommunication('Chat'); requestChatDeletion(true) } : undefined)} />

  return (
    <main ref={roomFrame} className={`frame screening watch-room${theater && !mobile ? ' theater' : ''}`}
      data-watch-immersive={immersive || undefined} data-watch-split={splitWatch || undefined} data-mobile-karaoke={mobile && phone && navActivity === 'karaoke' && !fullscreen || undefined} data-mobile-listening={phoneLibraryVisible || undefined} data-mobile-room={mobile || undefined} data-mobile-view={mobile ? roomView : undefined} aria-label={room.name}>
      {mobile ? navigation : navTarget && createPortal(navigation, navTarget)}
      {owner && <dialog ref={coverDialog} className="invite-dialog" aria-label="Change room cover" onClick={dismissDialogBackdrop}>
        <button type="button" className="icon-button dialog-close" aria-label="Close" onClick={() => coverDialog.current?.close()}><X size={16}/></button>
        <h2>Change room cover</h2>
        <RoomCoverPicker value={picture} change={savePicture} disabled={pictureBusy}/>
        {pictureError && <p className="notice" role="alert">{pictureError}</p>}
      </dialog>}
      <input type="file" ref={movieInput} hidden accept="video/*,.mp4,.webm,.mkv,.mov" aria-label="Choose movie file to share"
        onChange={event => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) setMovieFile(file)
        }} />
      {showOutage && <div className="screening-alert" role="status">
        <CircleAlert size={17} /><p>Reconnecting to the room. Playback can continue on this device.</p>
        <button className="button button-outline" onClick={() => void reconnect()}>Reconnect</button>
      </div>}
      {controlError && <p className="notice mb-3" role="alert">{controlError}</p>}
      {pip.error && <p className="notice" role="alert">{pip.error}</p>}
      <div ref={layoutRef} className="screening-layout" data-sidebar-preview={sidebarPreview || undefined}>
        <div className="screening-stage" ref={stageHome} inert={mobileActivity && !fullscreen && !splitWatch}>
          {pip.windowTarget && <p className="screen-loading">The stage is open in the mini-player.</p>}
        </div>
        {createPortal(<>
          {fullscreenYouTube && <div className="fullscreen-reveal-edges" aria-hidden="true">
            <span /><span /><span /><span />
          </div>}
          {fullscreen && <div className="fullscreen-toolbar" role="group" aria-label="Fullscreen room controls">
            <nav className="fullscreen-navigation" aria-label="Room navigation">{phoneWatch ? <button onClick={() => void toggleFullscreen()}>← Exit fullscreen</button> : <>{backToRooms}{modesBack}</>}</nav>
            {phoneWatch && <div className="phone-fullscreen-title"><strong>{videoTitle}</strong><small>● {syncLabel} · {onlineCount + 1} watching</small></div>}
            {!phoneWatch && !fullscreenYouTube && <div className="fullscreen-identity">
              <span className="fullscreen-room-icon">{exhibition.state ? <Images size={17} /> : screenShare.share ? <MonitorUp size={17} /> : <Clapperboard size={17} />}</span>
              <strong>{room.name}</strong>
            </div>}
            {fullscreenYouTube && !phoneWatch && playNextButton}
            {controlError && <span role="alert">{controlError}</span>}
            <div className="fullscreen-social-buttons">
              {phoneWatch && <button ref={fullscreenQueueButton} className="icon-button" aria-label="Fullscreen queue" aria-pressed={fullscreenPanel === 'queue'} onClick={() => setFullscreenPanel(value => value === 'queue' ? null : 'queue')}><ListVideo size={17}/></button>}
              {watchCinema && !phoneWatch && <button type="button" className="icon-button" aria-label="Video tools" title="Video tools"
                onClick={() => setVideoToolsOpen(true)}><SlidersHorizontal size={17} /></button>}
              <button type="button" ref={fullscreenChatButton} className="icon-button room-toggle" aria-label="Fullscreen chat" title="Chat"
                aria-pressed={fullscreenPanel === 'chat'} onClick={() => setFullscreenPanel(panel => panel === 'chat' ? null : 'chat')}>
                <MessageCircle size={17} />{phoneWatch && mobileUnread && <span className="fullscreen-voice-indicator" aria-label="Unread messages" />}
              </button>
              <button type="button" ref={fullscreenVoiceButton} className="icon-button room-toggle" aria-label="Fullscreen voice chat" title="Voice chat"
                aria-pressed={fullscreenPanel === 'voice'} onClick={() => setFullscreenPanel(panel => panel === 'voice' ? null : 'voice')}>
                <Headphones size={17} />{voice.joined && <span className="fullscreen-voice-indicator" aria-hidden="true" />}
              </button>
            </div>
            {!phoneWatch && <button type="button" className="icon-button" aria-label="Exit fullscreen" title="Exit fullscreen" onClick={() => void toggleFullscreen()}>
              <Minimize size={17} />
            </button>}
          </div>}
          <div className="stage-area" data-overlay-controls={overlayFullscreenControls} data-fullscreen-youtube={fullscreenYouTube}>
            <div className={`stage-tools-frame${effects.ambient ? ' ambient-stage' : ''}`}>
              {effects.ambient && source?.kind === 'youtube' && <div className="ambient-thumbnail" aria-hidden="true"
                style={{ backgroundImage: `url("https://i.ytimg.com/vi/${source.id}/mqdefault.jpg")` }} />}
              {effects.sharpness > 0 && <svg width="0" height="0" aria-hidden="true" className="sharpness-filter">
                <filter id="synq-sharpness" colorInterpolationFilters="sRGB"><feConvolveMatrix order="3" preserveAlpha
                  kernelMatrix={`0 ${-effects.sharpness / 100} 0 ${-effects.sharpness / 100} ${1 + 4 * effects.sharpness / 100} ${-effects.sharpness / 100} 0 ${-effects.sharpness / 100} 0`} /></filter>
              </svg>}
              <div className="stage-presentation" data-choosing={showModeChooser && !showVideoPicker} data-preview={showVideoPreview} data-video-picker={showVideoPicker}>
                {watchParty.url && <StreamingWatchParty key={watchParty.url} link={watchParty.url} startsAt={watchParty.startsAt}
                  busy={watchPartyBusy} error={watchPartyError} host={host}
                  remote={partyPlayback && partyPlayback.link === watchParty.url ? partyPlayback.playback : null}
                  onPlayback={playback => {
                    if (watchParty.url) setPartyPlayback({ link: watchParty.url, playback })
                    void broadcastTools({ type: 'streaming-playback', link: watchParty.url, playback })
                  }}
                  start={owner ? () => void controlWatchParty('start') : undefined}
                  end={owner ? () => void controlWatchParty('end') : undefined} />}
                {currentMode && <div className="active-stage" data-minimized={showVideoPreview && !failedEmbed} hidden={Boolean(watchParty.url) || (showModeChooser && (!showVideoPreview || Boolean(failedEmbed)))}>
                  {exhibition.state && (!tvMode && (!mobile || phone) ? <GalleryStage phone={mobile && phone} online={exhibitionOnline} key={exhibition.state.session} gallery={exhibition} host={host} canAdd={canAddImage}
                    connectionText={mediaKeyStatus} contributor={peerId => peerId === sender ? profile.name : viewers.find(viewer => viewer.peers.includes(peerId))?.name}
                    end={openModes} fullscreen={fullscreen} toggleFullscreen={showingMedia && !pip.windowTarget && document.fullscreenEnabled ? toggleFullscreen : undefined}/>
                    : <div className="screen-shell exhibition-shell stage-mode-panel">
                    {!fullscreen && <StageModeHeading icon={Images} title="Photo gallery" back={stageModesBack} />}
                    <div className="watch-screen exhibition-stage" data-empty={!exhibition.url}>
                      {!host && !exhibition.unlocked ? <StagePrompt icon={Images} title="Connecting to photo gallery"
                        description={mediaKeyStatus} role="status" />
                        : exhibition.url ? <ProgressiveImage src={exhibition.url} alt="Current gallery image" />
                        : exhibition.state.current ? <StagePrompt icon={Images} role="status"
                          title={exhibition.error ? 'Image unavailable' : 'Receiving image…'} />
                        : <div className="gallery-welcome">
                          <ProgressiveImage src="/cinema/gallery-table.webp" alt="" />
                          <div>
                            <h3>{exhibition.state.count ? 'Photos ready to share' : 'Add the first photo'}</h3>
                            <p>{exhibition.state.count
                              ? host ? 'Show the next photo when you’re ready.' : 'The room controller will show the next photo.'
                              : 'Everyone in the room can add photos.'}</p>
                            <button className="button button-primary" disabled={!canAddImage} onClick={() => imageInput.current?.click()}>
                              <ImagePlus size={16} aria-hidden="true" /> {exhibition.busy ? 'Transferring…' : 'Add photo'}
                            </button>
                          </div>
                        </div>}
                    </div>
                    <input type="file" ref={imageInput} hidden aria-label="Choose gallery image"
                      accept="image/jpeg,image/png,image/webp,image/gif,image/avif" onChange={event => {
                        exhibition.submit(event.currentTarget.files?.[0])
                        event.currentTarget.value = ''
                      }} />
                    <div className="transport mode-transport">
                      <div className="mode-transport-info">
                        <span className="mode-transport-icon"><Images size={19} aria-hidden="true" /></span>
                        <div>{fullscreen && <strong>Photo gallery</strong>}<small role="status">{exhibition.state.count} queued</small></div>
                      </div>
                      <div className="mode-transport-actions">
                        {exhibition.state.current && <button className="icon-button room-toggle" disabled={!canAddImage}
                          aria-label={exhibition.busy ? 'Transferring image' : 'Add image'} title="Add image" onClick={() => imageInput.current?.click()}>
                          <ImagePlus size={17} />
                        </button>}
                        {host && exhibition.canGoBack && <button className="button button-outline" onClick={exhibition.previous}><ArrowLeft size={15} /> Previous image</button>}
                        {host && exhibition.canGoNext && <button className="button button-primary" onClick={exhibition.next}>Next image <ArrowRight size={15} /></button>}
                        {host && <button className="button button-outline mode-stop" onClick={openModes}>End photo gallery</button>}
                        {!host && exhibition.unlocked && exhibition.error && exhibition.state.current && <button className="button button-outline" onClick={exhibition.retry}>Retry image</button>}
                      </div>
                    </div>
                    {exhibition.error && <p className="notice exhibition-feedback" role="alert">{exhibition.error}</p>}
                  </div>)}
                  {!fullscreen && !showModeChooser && !watchCinema && (currentMode === 'video' || currentMode === 'screen' || currentMode === 'movie') &&
                    <div className="playing-stage-heading">
                      <StageModeHeading icon={currentMode === 'screen' ? MonitorUp : Clapperboard}
                        title={currentMode === 'screen' ? 'Share screen' : currentMode === 'movie' ? 'Shared video' :
                          source?.kind === 'local' && !source.privateFile ? 'Sync offline video' : 'Watch a video'}
                        back={stageModesBack} />
                    </div>}
                  {!exhibition.state && screenShare.share && <ScreenShareView stream={screenShare.stream} name={screenShare.share.name}
                    local={screenShare.sharing} movie={screenShare.movie} movieTitle={screenShare.share.movie} finished={screenShare.share.finished ?? false} relay={screenShare.share.mode === 'relay'}
                    stop={screenShare.sharing ? () => {
                      const share = screenShare.share
                      if (!share) return
                      endSharedSession(share.session)
                      returnFromShare(Boolean(share.movie))
                    } : undefined}
                    ducking={voice.ducking} error={screenShare.error} retry={screenShare.retry} laser={laser} laserStatus={activityStatus} />}
                  {music && <Suspense fallback={<div className="room-mode-loading" data-mode={music.karaoke ? 'karaoke' : 'music'}>
                    <LoadingStatus>{music.karaoke ? 'Opening Karaoke…' : 'Opening Listen Together…'}</LoadingStatus>
                  </div>}><section className="music-stage" data-listen-phone={phoneListening || undefined} data-listen-desktop={!mobile && !tvMode && !music.karaoke || undefined} data-karaoke={Boolean(music.karaoke) || undefined}>{!phoneListening && <StageModeHeading icon={music.karaoke ? Mic2 : Headphones} title={music.karaoke ? 'Karaoke' : 'synq · listen together'} back={stageModesBack}
                    actions={!music.karaoke && <div className="music-heading-controls" ref={setMusicControlsTarget} />} />}
                    {!activity.ready && <p className="music-sync-status" role="status">{chatKeys.recovering ? 'Music sync will start when the chat key is ready.' : activity.error || 'Connecting room music sync…'}</p>}
                    {music.karaoke ? <KaraokeStage phone={mobile && phone && !fullscreen} key={music.karaoke.id + ':' + chatKeys.epoch + ':' + controlEpoch} music={music} queueTarget={karaokeQueueTarget} peer={sender} name={profile.name}
                      viewers={viewers} audienceSize={viewers.reduce((n, v) => n + v.peers.length, 0)} host={host} canControl={canControlMusic} online={activity.ready}
                      end={openModes} act={requestStage} send={activity.sendRequest} receive={stageReceive}
                      signalingClock={id => clockOffsets.current.get(id)}
                      reportPosition={sample => { stagePosition.current = sample }}
                      shareLyrics={(id, text, automatic) => {
                        if (host) setMusic(current => {
                          if (!current?.karaoke || current.karaoke.id !== music.karaoke?.id ||
                            current.karaoke.turn !== music.karaoke?.turn || current.cue?.id !== id) return current
                          if (automatic && current.lyrics?.id === id && !current.lyrics.automatic) return current
                          return { ...current, lyrics: { id, kind: current.cue.kind === 'library' ? 'library' : 'audio', text, automatic } }
                        })
                      }} /> : <>
                    <RoomMusic desktopStage={!mobile && !tvMode ? listeningPresence : undefined}
                      phoneStage={phoneListening ? listeningPresence : undefined} offerLibraryStream={offerLibraryStream}
                      controlsTarget={phoneListening ? phoneMusicTools : musicControlsTarget}
                      mobileStageVisible={roomView === 'stage'} openMusicStage={() => { if (mobile) setMobileView('stage') }}
                      mobilePlayerTarget={mobile && !fullscreen ? mobileMusicTarget : undefined} canControlSound={canControlMusic} transportRequest={musicTransport}
                      requestTransport={command => void activity.sendRequest('music-transport', { session: music.session, id: music.cue?.id, command }).then(sent => {
                        if (!sent) setControlError('Could not send the music control. Try again.')
                      })}
                      playRequest={playMusicRequest} requestPlayback={entry =>
                        activity.sendRequest('music-play', { entry, session: music.session })}
                      playbackReader={musicPlaybackReader} roomId={room.id} updateSound={updateSound => {
                        if (!canControlMusic) return
                        if (!host) {
                          const draft = soundDraft.current
                          const sound = updateSound(draft?.session === music.session ? draft.sound : music.sound)
                          soundDraft.current = { session: music.session, sound, expiresAt: Date.now() + 3500 }
                          setMusic(current => current && current.session === music.session ? { ...current, sound } : current)
                          window.clearTimeout(soundTimer.current)
                          soundTimer.current = window.setTimeout(() => {
                            void activity.sendRequest('music-sound', { session: music.session, sound }).then(sent => {
                              if (!sent && soundDraft.current?.sound === sound) {
                                soundDraft.current = null
                                setControlError('Could not share the sound change. Try again.')
                              }
                            })
                          }, 150)
                          return
                        }
                        setMusic(current => {
                          if (!current || current.karaoke || current.session !== music.session) return current
                          const sound = updateSound(current.sound)
                          return sound === current.sound ? current : { ...current, sound }
                        })
                      }} userId={userId} activeVoters={[...new Set([userId, ...viewers.map(viewer => viewer.id)])]}
                      queueTarget={musicQueueTarget} shareLyrics={lyrics => {
                        if (!host) return
                        setMusic(current => {
                          if (!current || current.karaoke || lyrics?.id !== current.cue?.id) return current
                          if (lyrics?.automatic && current.lyrics?.id === lyrics.id && !current.lyrics.automatic) return current
                          return { ...current, lyrics }
                        })
                      }} peer={sender} name={profile.name} request={requestAux} ducking={voice.ducking} host={host}
                      music={music} setNextTrack={setNextTrack} update={cue => setMusic(current => current && !current.karaoke && current.session === music.session ? ({
                        ...current, cue,
                        start: current.start && cue.kind === 'library' && cue.id === current.start.trackId && cue.playing ? undefined : current.start,
                        aux: current.aux && current.aux.skip && (current.cue?.kind !== cue.kind || current.cue.id !== cue.id)
                          ? { ...current.aux, skip: undefined } : current.aux,
                      }) : current)} /></>}
                  </section></Suspense>}
                  <div className="media-stage" data-watch-cinema={watchCinema || undefined} hidden={overlayStage}>
                    {phoneWatch && !fullscreen && !showModeChooser && !mobileActivity && <div className="watch-context-line">
                      <button onClick={browseVideos}>⌄ Back to search</button><span>● {syncLabel} · {onlineCount + 1} watching</span>
                    </div>}
                    {source && (!host || liveReady) && <PlaybackScreen mobileWatch={phoneWatch} videoTitle={videoTitle} watchCinema={watchCinema} key={playbackKey} source={source} file={playableFile} localUrl={privateVideo.url} host={host} fullscreen={fullscreen} tvMode={tvMode} suspended={overlayStage || modeChooser === 'empty'} restorePreview={previewControls} closePreview={() => { if (host && showVideoPreview) void stopVideo() }} closingPreview={saving}
                      recoveringEmbed={Boolean(failedEmbed)}
                      searchAgain={host ? () => { openModes(); setSearchOpen(true) } : undefined}
                      onEmbedUnavailable={host ? message => setEmbedFailure(current =>
                        current?.key === playbackKey ? current : { key: playbackKey, message }) : undefined}
                      roomControls={phoneWatch && fullscreen ? <>
                        <button className="icon-button" aria-label="Video tools" onClick={() => setVideoToolsOpen(true)}><SlidersHorizontal size={17}/></button>
                        <button className="icon-button" aria-label="Exit fullscreen" onClick={() => void toggleFullscreen()}><Minimize size={17}/></button>
                      </> : useVideoTransport ? <>{playNextButton}{stageViewControls}</> : undefined} ducking={voice.ducking} effects={effects} track={tools.track}
                      anchorRequest={anchorRequest}
                      connected={connection === 'connected'} remote={remote} publish={publish} updateTime={updateTime}
                      onEnd={() => void advance(undefined, false)}
                      seekRequest={seekRequest} playerCommand={playerCommand}
                      sendCommand={delegatedPlayback ? sendPlaybackCommand : undefined} resumePosition={resumePosition} autoPlay={autoPlay} onStarted={() => { setAutoPlay(false); void recordPlayback() }}
                      localFilePrompt={privateFilePrompt} chooseLocalFile={() => fileInput.current?.click()} choosingLocalFile={saving} />}
                    {phoneWatch && source && !fullscreen && !showModeChooser && !mobileActivity && <section className="watch-details">
                      <h2>{videoTitle}</h2><small>{[videoChannel,attribution && 'Queued by '+attribution].filter(Boolean).join(' · ')}</small>
                      <div className="watch-detail-actions">{sourceLink(source) && <button onClick={async () => {
                        const url = sourceLink(source)!
                        try { await navigator.clipboard.writeText(url); setCopiedLink(url) } catch { window.prompt('Copy video link', url) }
                      }}>{copiedLink === sourceLink(source) ? 'Copied ✓' : 'Copy link'}</button>}<button onClick={browseVideos}>Queue more</button></div>
                      {upcoming.length > 0 && <header className="watch-next-heading"><h3>Up next in room ({upcoming.length})</h3><button onClick={browseVideos}>+ Add</button></header>}
                      {!upcoming.length && <button onClick={browseVideos}>Queue is empty · Search to add the next video</button>}
                      {upcoming.slice(0,3).map((item,index) => <div className="watch-up-next" key={item.id}>
                        {item.video_id && <ProgressiveImage alt="" src={'https://i.ytimg.com/vi/'+item.video_id+'/mqdefault.jpg'}/>}
                        <small>{String(index+1).padStart(2,'0')}</small><span>{item.title}{item.duration ? ' · '+formatTime(item.duration) : ''}{item.queued_by && <small>{item.queued_by}</small>}</span>
                        {canPlayVideoQueue && <RoomMenu label={'Options for '+item.title} content={close => <>
                          <button onClick={() => { close(); playQueueItem(item.id) }}>Play now</button>
                          {host && <button onClick={async () => {
                            close()
                            const result = await supabase?.rpc('remove_watch_queue_item',{room:room.id,item:item.id})
                            if (result?.error) setMediaError('Could not remove the queued video.')
                            else social.reload()
                          }}>Remove</button>}
                        </>}><Ellipsis size={18}/></RoomMenu>}
                      </div>)}
                    </section>}
                  </div>
                </div>}
                {(showVideoPicker || phoneWatch) && <VideoSearchDialog roomId={room.id} mode="play"
                  currentId={phoneWatch ? youtubeId ?? undefined : undefined} queued={phoneWatch || phone ? upcoming : undefined}
                  onQueued={social.reload} desktopCue={!tvMode ? { phone, hidden: !showVideoPicker, queueOnly: !host, file: movieFile, pick: setMovieFile, connected: connection === 'connected', fileReady: peer.active } : undefined}
                  select={async result => {
                    const problem = await changeSource({ kind: 'youtube', id: result.id }, true)
                    if (phone && !problem) setVideoInfo({ id: result.id, title: result.title, channel: result.channel })
                    return problem
                  }}
                  selectLink={selectVideoLink} close={closeVideoPicker} back={stageModesBack}
                  upload={{
                    choose: () => movieInput.current?.click(),
                    share: () => { if (movieFile) void startSharedMode(movieFile) },
                    sharePrivate: () => { if (movieFile) void startPrivateVideo(movieFile) },
                    filename: movieFile?.name, initiallyOpen: showUploadFirst,
                    busy: screenShare.starting || saving, error: mediaError || screenShare.error,
                  }} />}
                <AnimatePresence initial={false}>{!showVideoPicker && showModeChooser && (host || !tvMode) && <StageModeChooser mobileDeck={mobile ? { selected: mobilePreview, preview: setMobilePreview } : undefined} screenSetup={screenSetup} setScreenSetup={setScreenSetup} desktop={!mobile && !tvMode} canLaunch={host} request={requestedActivity} clearRequest={() => requestActivity(null)}
                    ready={peer.active && connection === 'connected'} busy={saving || screenShare.starting || exhibition.preparing}
                    transport={screenShare.sfuEnabled ? screenShare : undefined} sharingError={exhibition.startError || screenShare.error} screenUnavailable={screenShare.screenUnavailable}
                    onMusic={() => void startMusicMode()} onKaraoke={() => void startMusicMode(true)} onVideo={() => { setShowUploadFirst(false); setSearchOpen(true) }} onExhibition={() => void startExhibition()}
                    onScreen={quality => void startSharedMode(undefined, quality)} onSyncFile={() => fileInput.current?.click()} />}</AnimatePresence>
                {!showVideoPicker && showModeChooser && !host && tvMode && <section className="screen-idle waiting-stage stage-view-enter" aria-labelledby="waiting-stage-title">
                      <div><span className="stage-icon"><Clapperboard size={24} aria-hidden="true" /></span>
                        <h2 id="waiting-stage-title">Waiting for the host to start</h2>
                        <p>The room’s video, screen share, photo gallery, or music will appear here when it’s ready.</p>
                      </div>
                    </section>}
                {failedEmbed && <div className="embed-recovery">
                  <StagePrompt icon={CircleAlert} title="Video unavailable" description={failedEmbed.message}>
                    {returnSeconds > 0 || saving
                      ? <p className="embed-recovery-status" role="status">{returnSeconds > 0
                        ? `Returning to video search in ${returnSeconds}s…`
                        : 'Ending the room video…'}</p>
                      : <button type="button" className="button button-primary" onClick={() => void endFailedEmbed()}>
                        End video and return to search
                      </button>}
                    {mediaError && <p role="alert">{mediaError}</p>}
                  </StagePrompt>
                </div>}
              </div>
              <input ref={fileInput} type="file" hidden accept="video/*,.mp4,.webm,.mkv" onChange={event => {
                const file = event.currentTarget.files?.[0]
                event.currentTarget.value = ''
                void loadFile(file)
              }} />
              {mediaError && !failedEmbed && <p className="notice mt-2" role="alert">{mediaError}</p>}
              {!fullscreenYouTube && !useVideoTransport && (canPlayNext || stageViewControls) &&
                <div className="player-utility-bar" role="group" aria-label="Stage controls">
                  <div className="player-view-actions">{playNextButton}{stageViewControls}</div>
                </div>}
              {reactionError && !mobileActivity && <p className="notice reaction-notice" role="status">{reactionError}</p>}
              {fullscreenError && <p className="notice" role="alert">{fullscreenError}</p>}
              {pip.windowTarget && <MiniChat messages={chatTimeline} userId={userId} chatAccess={chatAccess} reactionPicker={reactionPicker} />}
            </div>
            {fullscreen && fullscreenPanel && <aside className="fullscreen-panel" aria-label={fullscreenPanel === 'queue' ? 'Room queue' : fullscreenPanel === 'chat' ? 'Room chat' : 'Room voice controls'}>
              <header className="fullscreen-panel-heading">
                <h2>{fullscreenPanel === 'queue' ? 'Room queue' : fullscreenPanel === 'chat' ? <><MessageCircle size={16} /> Room chat</> : <><Headphones size={16} /> Voice chat</>}</h2>
                <button type="button" className="icon-button" data-tv-back aria-label="Close fullscreen panel" title="Close panel"
                  onClick={() => {
                    setFullscreenPanel(null)
                    const button = fullscreenPanel === 'chat' ? fullscreenChatButton : fullscreenPanel === 'queue' ? fullscreenQueueButton : fullscreenVoiceButton
                    button.current?.focus()
                  }}><X size={16} /></button>
              </header>
              {fullscreenPanel === 'queue' ? <div className="watch-landscape-queue">{upcoming.length ? upcoming.map(item => <button key={item.id} disabled={!canPlayVideoQueue} onClick={() => playQueueItem(item.id)}>{item.title}</button>) : 'Queue is empty'}</div> : fullscreenPanel === 'chat'
                ? <MiniChat messages={chatTimeline} userId={userId} chatAccess={chatAccess} reactionPicker={reactionPicker} label="Fullscreen room chat" />
                : <VoicePanel voice={voice} online={peer.active} showHeading={false} />}
            </aside>}
          </div>
        </>, stageContainer)}
        <div className="screening-sidebar" inert={mobile && !mobileActivity} hidden={mobile ? !mobileActivity : theater}>
          <RoomSidebar onMobileTab={mobile ? openCommunication : undefined} onCloseMobile={closeCommunication}
            onMobileUnread={mobile ? setMobileUnread : undefined}
            mobileContext={mobile && !splitWatch && <MobileStageContext activity={contextActivity} title={contextTitle} status={contextStatus} close={closeCommunication}/>}
            manageMembers={mobile && owner ? () => setControlOpen(true) : undefined}
            delegates={mobile ? social.controls?.members.filter(member => member.can_control).map(member => member.id) : undefined} chatDeletionRequested={chatDeletionRequested} onChatDeletionShown={() => requestChatDeletion(false)} desktopPanel={Boolean(navTarget)} reconnecting={showOutage} peopleTab={peopleTab} roomDetails={roomDetails} roomActions={roomActions} roomBack={mobile ? backToRooms : undefined}
            mobileView={mobile ? roomView : undefined} visible={mobile ? mobileActivity : !theater} activityRef={setReactionActivity} pollForm={host ? close => <RoomPollForm tools={tools}
            online={toolsOnline} status={activityStatus} close={close} /> : undefined}
            poll={tools.state.poll} pollClock={tools.clock} voted={tools.voted} voteInPoll={tools.vote} voice={voice} voiceOnline={peer.active} roomId={room.id} userId={userId}
            hostId={room.host_id} controllerId={controllerId} source={source} reactionPicker={!fullscreen && (!theater || mobile) ? reactionPicker : undefined}
            reactionError={mobileActivity ? reactionError : undefined}
            videoTime={() => currentTime.current} seek={requestSeek}
            messages={chatTimeline} chatAccess={chatAccess} queue={sidebarQueue} viewers={viewers}
            loadError={social.loadError} canStamp={canStamp} canSeek={canControlPlayback && canStamp && connection === 'connected'}
            resetChat={social.resetChat} refresh={social.reload} trackTyping={trackTyping} />
        </div>
      </div>
      {mobile && !fullscreen && music && !music.karaoke && <div className="mobile-music-dock" hidden={mobileActivity} ref={setMobileMusicTarget} />}
      {mobile && !fullscreen && <div className="mobile-room-bottom" hidden={mobileActivity}>
        <MobileCommunicationDock queueCount={music?.karaoke ? music.karaoke.songs.length : music ? music.aux?.tracks.length : upcoming.length} hidden={mobileActivity} queue={hasSidebarQueue}
        people={onlineCount + 1} unread={mobileUnread} voiceLive={viewers.some(v => v.inVoice) || voice.joined} open={openCommunication} />
        <div className="mobile-mode-slot" ref={setModeTarget}/>
      </div>}
      <AnimatePresence>{endingMode && <EndModeDialog mode={endingMode.mode} onCancel={() => { requestActivity(null); setEndingMode(null) }} onConfirm={confirmEndMode} />}</AnimatePresence>
      <AnimatePresence>{videoToolsOpen && source && !overlayStage && <WatchToolsPanel tools={tools} host={host}
        online={toolsOnline} status={activityStatus} source={bookmarkKey} videoTime={() => currentTime.current}
        seek={requestSeek} effects={effects} change={setEffects} close={() => setVideoToolsOpen(false)} />}</AnimatePresence>
      {voice.micNotice && <div className="room-mic-toast" role="status">
        <span>{voice.micNotice === 'switched'
          ? 'Switched mic to Built-in Mic to preserve HD music quality. Change anytime in mic menu.'
          : "Bluetooth mic lowers music quality. Switch mic input to your device's built-in mic for HD stereo audio."}</span>
        <button className="icon-button" type="button" aria-label="Dismiss microphone advice" onClick={voice.dismissMicNotice}><X size={16} /></button>
      </div>}
      {handover && <div className="room-mic-toast" data-host-update role="status">
        <span>{handover.user === userId ? profile.name : handover.name ||
          viewers.find(viewer => viewer.id === handover.user)?.name || 'A room member'} is now the host</span>
        <button className="icon-button" type="button" aria-label="Dismiss host notification" onClick={() => setHandover(null)}><X size={16} /></button>
      </div>}
      {reactionFlood}
      <AnimatePresence>{owner && controlOpen && <RoomControlDialog roomId={room.id} ownerId={room.host_id} controls={social.controls}
        refresh={social.reloadControls} onMemberRemoved={member => {
          knownMembers.current?.delete(member)
          exhibition.rotateKey()
          void privateVideo.rotateKey()
        }} close={() => setControlOpen(false)} />}</AnimatePresence>
      <AnimatePresence>{membershipAction && <RoomMembershipDialog action={membershipAction} name={room.name}
        onClose={() => setMembershipAction(null)} confirm={() => changeMembership(membershipAction)} />}</AnimatePresence>
      <AnimatePresence>{invite && <InviteDialog room={{ ...room, slug }} host={owner} close={() => setInvite(false)} />}</AnimatePresence>
      <AnimatePresence>{historyOpen && <ClubhouseDialog room={{ ...room, slug }} host={owner}
        revision={historyRevision} close={() => setHistoryOpen(false)} assignSlug={handle => {
          setSlug(handle)
          updateCachedRoom(userId, { ...room, slug: handle, picture })
          window.history.replaceState(window.history.state, '', watchRoomUrl(handle))
        }} />}</AnimatePresence>
    </main>
  )
}
