import { uuidPattern } from '../lib/roomAddress'
import { readKaraoke, withoutKaraokeYouTube, type Karaoke } from './karaoke/stage'
import type { MusicStart } from './musicPlayback'
import type { Aux, AuxAction } from './aux'
import type { EnhancerSettings } from './lib/enhancement'
import type { EqualizerSettings } from './lib/equalizer'
import type { SpatialSettings } from './lib/spatial'
import { visualModes, type VisualMode } from './components/AudioVisualizer'

export type MusicMix = { spatial: SpatialSettings; equalizer: EqualizerSettings; enhancement: EnhancerSettings; blend: number }
export type RoomSound = { mix: MusicMix; visualizer: VisualMode; visualizerOpen?: boolean }
export type MusicCue = { outputLatency?: number; seekVersion?: number; kind: 'library' | 'spotify' | 'youtube' | 'audio'; id: string; position: number; playing: boolean; at: number; mix?: MusicMix }
export type MusicReadyCheck = { id: string; trackId: string; url: string }
export type MusicSession = { start?: MusicReadyCheck; stream?: MusicReadyCheck; nextTrackId?: string; karaoke?: Karaoke; session: string; sound?: RoomSound; lyrics?: { id: string; text: string; kind?: MusicCue['kind']; automatic?: boolean }; aux?: Aux; cue: MusicCue | null }
export type MusicTransport = { action: 'toggle' | 'next' } | { action: 'seek'; position: number }

export function readMusicTransport(value: unknown): MusicTransport | undefined {
  if (!value || typeof value !== 'object' || !('action' in value)) return
  if (value.action === 'toggle' || value.action === 'next') return { action: value.action }
  if (value.action === 'seek' && 'position' in value && typeof value.position === 'number' &&
    Number.isFinite(value.position) && value.position >= 0 && value.position <= 864000) {
    return { action: 'seek', position: value.position }
  }
}

export type StudioProps = {
  phoneStage?: { controller?: string; connected: boolean };
  desktopStage?: { controller?: string; connected: boolean };
  offerLibraryStream: (trackId: string, url: string) => void;
  controlsTarget: HTMLDivElement | null;
  mobilePlayerTarget?: HTMLDivElement | null;
  mobileStageVisible: boolean;
  openMusicStage: () => void;
  setNextTrack: (trackId: string | undefined) => void;
 canControlSound: boolean; requestTransport: (command: MusicTransport) => void; transportRequest: { current: ((command: MusicTransport) => void) | null }; playRequest: { current: ((entry: MusicStart) => void) | null }; requestPlayback: (entry: MusicStart) => Promise<boolean>; playbackReader: { current: (() => boolean) | null }; roomId: string; updateSound: (update: (current: RoomSound | undefined) => RoomSound) => void; queueTarget: HTMLDivElement | null; userId: string; activeVoters: string[]; shareLyrics: (lyrics: MusicSession['lyrics']) => void; peer: string; name: string; request: (action: AuxAction) => void; host: boolean; ducking: number; music: MusicSession; update: (cue: MusicCue) => void }

function validMix(value: unknown): value is MusicMix {
  if (!value || typeof value !== 'object') return false
  const { enhancement, equalizer, spatial, blend } = value as MusicMix
  return Boolean(equalizer?.parametric && Array.isArray(equalizer.gains) && equalizer.gains.length === 10 &&
    spatial && enhancement && Number.isFinite(blend) && blend >= 0 && blend <= 100 &&
    ['subBass', 'bass', 'vocals', 'treble', 'warmth', 'brightness', 'width', 'compression', 'leveling'].every(key => {
      const level = enhancement[key as keyof EnhancerSettings]
      return Number.isFinite(level) && level >= 0 && level <= 100
    }))
}

export function readRoomSound(value: unknown): RoomSound | undefined {
  if (!value || typeof value !== 'object' || !('mix' in value) || !validMix(value.mix) ||
    !('visualizer' in value)) return
  const { visualizer } = value
  const mode = visualModes.find(mode => mode === visualizer)
  if (mode) {
    return { mix: value.mix, visualizer: mode, visualizerOpen: 'visualizerOpen' in value && value.visualizerOpen === true }
  }
}

function readMusicReadyCheck(value: unknown): MusicReadyCheck | undefined {
  if (!value || typeof value !== 'object') return
  const { id, trackId, url } = value as Partial<MusicReadyCheck>
  if (typeof id !== 'string' || !uuidPattern.test(id) || typeof trackId !== 'string' || !uuidPattern.test(trackId) ||
    typeof url !== 'string' || url.length > 4096) return
  try {
    const address = new URL(url)
    if (address.protocol === 'https:' && /^s3\.[a-z0-9-]+\.backblazeb2\.com$/.test(address.hostname) &&
      !address.username && !address.password) return { id, trackId, url }
  } catch { /* The session remains usable without a malformed pre-load URL. */ }
}

export function readSession(value: unknown): MusicSession | null {
  if (!value || typeof value !== 'object' || !('session' in value) || typeof value.session !== 'string' || value.session.length !== 36) return null
  const cue = 'cue' in value ? value.cue as MusicCue | null : null
  if (cue && (!['library','spotify','youtube','audio'].includes(cue.kind) || typeof cue.id !== 'string' || cue.id.length > 128 ||
    !Number.isFinite(cue.position) || cue.position < 0 || !Number.isFinite(cue.at) || typeof cue.playing !== 'boolean')) return null
  if (cue?.seekVersion !== undefined && (!Number.isSafeInteger(cue.seekVersion) || cue.seekVersion < 0)) return null
  if (cue?.outputLatency !== undefined && (!Number.isFinite(cue.outputLatency) || cue.outputLatency < 0 || cue.outputLatency > 2)) return null
  if (cue?.mix && !validMix(cue.mix)) return null
  const sound = 'sound' in value ? readRoomSound(value.sound) : undefined
  if ('sound' in value && value.sound !== undefined && !sound) return null
  const aux = 'aux' in value ? value.aux as Aux : undefined
  if (aux?.skip && (typeof aux.skip.id !== 'string' || !Array.isArray(aux.skip.voters) ||
    aux.skip.voters.length > 80 || aux.skip.voters.some(voter => typeof voter !== 'string'))) return null
  const lyrics = 'lyrics' in value ? value.lyrics as MusicSession['lyrics'] : undefined
  const nextTrackId = 'nextTrackId' in value && typeof value.nextTrackId === 'string' && uuidPattern.test(value.nextTrackId)
    ? value.nextTrackId : undefined
  return withoutKaraokeYouTube({ start: 'start' in value ? readMusicReadyCheck(value.start) : undefined, stream: 'stream' in value ? readMusicReadyCheck(value.stream) : undefined, nextTrackId, session: value.session, karaoke: readKaraoke('karaoke' in value ? value.karaoke : undefined), cue, sound, lyrics: lyrics && typeof lyrics.text === 'string' && lyrics.text.length <= ('karaoke' in value && value.karaoke ? 12000 : 6000) && typeof lyrics.id === 'string' && (lyrics.kind === undefined || lyrics.kind === 'library' || lyrics.kind === 'youtube' || lyrics.kind === 'spotify' || lyrics.kind === 'audio') ? lyrics : undefined, aux: aux && Array.isArray(aux.tracks) && Array.isArray(aux.turns) && aux.tracks.every(t => t && typeof t.title === 'string' && Array.isArray(t.votes)) ? aux : undefined })
}

export interface MusicVideoPlayer {
  getVideoData(): { video_id: string; title: string; author: string }
  getCurrentTime(): number
  getDuration(): number
  getPlayerState(): number
  seekTo(seconds: number, allow: boolean): void
  isReady?(): boolean
  pauseVideo(): void
  playVideo(): void
  nextVideo?(): void
}
export let roomVideo: MusicVideoPlayer | null = null
export function registerVideo(player: MusicVideoPlayer | null) { roomVideo = player }
