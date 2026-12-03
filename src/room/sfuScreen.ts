import type { RemoteTrackPublication, Room } from 'livekit-client'
import { supabase } from '../lib/supabase'
import { bufferScreenReceiver, sourceEncoding } from './screenAdaptation'

export const sfuEnabled = import.meta.env.VITE_ENABLE_SFU === 'true'

async function connect(roomId: string, peer: string, publish: boolean, signal: AbortSignal) {
  const client = supabase
  if (!client || !sfuEnabled) throw new Error('Relay mode is unavailable.')
  const [sdk, { data, error }] = await Promise.all([
    import('livekit-client'),
    client.functions.invoke<{ url: string; token: string }>('room-network', {
      body: { type: 'sfu', room: roomId, peer, publish }, signal, timeout: 7000,
    }),
  ])
  if (signal.aborted || error || !data?.url || !data.token) throw new Error('Could not authorize the relay.')
  const room = new sdk.Room({ dynacast: false, adaptiveStream: false })
  const disconnect = () => { void room.disconnect(false) }
  signal.addEventListener('abort', disconnect, { once: true })
  try {
    await room.connect(data.url, data.token, { autoSubscribe: false, maxRetries: 1, websocketTimeout: 7000, peerConnectionTimeout: 8000 })
    signal.throwIfAborted()
    return { sdk, room }
  } catch (error) {
    disconnect()
    throw error
  }
}

export async function publishScreen(roomId: string, peer: string, stream: MediaStream, signal: AbortSignal, movieSource?: { width: number; height: number }) {
  const { sdk, room } = await connect(roomId, peer, true, signal)
  try {
    const video = stream.getVideoTracks()[0]
    if (!video) throw new Error('No video to share.')
    await room.localParticipant.publishTrack(video, {
      source: sdk.Track.Source.ScreenShare, stream: 'screen', simulcast: false,
      screenShareEncoding: sourceEncoding(video, movieSource),
      scalabilityMode: 'L1T1',
      degradationPreference: video.contentHint === 'motion' ? 'maintain-framerate' : 'maintain-resolution',
    })
    for (const track of stream.getAudioTracks().slice(0, 1)) {
      await room.localParticipant.publishTrack(track, {
        source: sdk.Track.Source.ScreenShareAudio, stream: 'screen', forceStereo: true,
        audioPreset: { maxBitrate: 128_000 }, dtx: false, red: false,
      })
    }
    signal.throwIfAborted()
  } catch (error) {
    await room.disconnect(false)
    throw error
  }
}

export async function watchScreen(roomId: string, peer: string, publisher: string, signal: AbortSignal, update: (stream: MediaStream | null) => void) {
  const { sdk, room } = await connect(roomId, peer, false, signal)
  const sources = [sdk.Track.Source.ScreenShare, sdk.Track.Source.ScreenShareAudio]
  const tracks = new Map<string, MediaStreamTrack>()

  function subscribe(publication: RemoteTrackPublication, identity: string) {
    if (!identity.endsWith(':' + publisher) || !sources.includes(publication.source)) return
    publication.setSubscribed(true)
    if (publication.source === sdk.Track.Source.ScreenShare) publication.setVideoQuality(sdk.VideoQuality.HIGH)
  }
  function refresh() {
    if (signal.aborted) return
    const values = [...tracks.values()]
    update(values.some(track => track.kind === 'video') ? new MediaStream(values) : null)
  }
  room.on(sdk.RoomEvent.TrackPublished, (publication, participant) => subscribe(publication, participant.identity))
  room.on(sdk.RoomEvent.TrackSubscribed, (track, publication, participant) => {
    if (!participant.identity.endsWith(':' + publisher) || !sources.includes(publication.source)) return
    bufferScreenReceiver(track.receiver)
    tracks.set(publication.trackSid, track.mediaStreamTrack)
    refresh()
  })
  room.on(sdk.RoomEvent.TrackUnsubscribed, (_, publication) => {
    if (tracks.delete(publication.trackSid)) refresh()
  })
  room.on(sdk.RoomEvent.Disconnected, () => { if (!signal.aborted) update(null) })
  for (const participant of room.remoteParticipants.values()) {
    participant.trackPublications.forEach(publication => subscribe(publication, participant.identity))
  }
}

export function warmRelay(url: string) {
  if (!sfuEnabled || !url.startsWith('wss://')) return
  void import('livekit-client').then(async ({ Room }) => {
    const room: Room = new Room()
    await room.prepareConnection(url)
  }).catch(() => undefined)
}
