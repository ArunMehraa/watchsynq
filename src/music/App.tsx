import { ProgressiveImage } from '../ProgressiveImage'
import { AnimatePresence } from 'framer-motion'
import { LoadingStatus } from '../LoadingView'
import { useSurfacePresence } from '../useSurfacePresence'
import { DialogFrame } from '../room/DialogFrame'
import { useConfirmation } from '../room/useConfirmation'
import { ListeningWave } from './components/ListeningWave'
import { RoomMenu } from '../room/RoomMenu'
import { waitForMusicStart } from './lib/musicReadyCheck'
import { useYouTubeVolume } from '../room/useVideoVolume'
import { PlaybackAnchor, iframeClockJump } from '../room/playbackContinuity'
import { dismissDialogBackdrop } from '../room/popupDismissal'
import { followMusicPosition, musicPosition, type MusicStart } from './musicPlayback'
import { findTimedLyrics } from './lib/findLyrics'
import { recordPlayedYouTube } from './lib/hub/capture'
import { createPortal } from 'react-dom'
import { Lyrics, lyricFrame, parseLrc } from './Lyrics'
import { emptyAux, ranked } from './aux'
import { useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Activity, ArrowDown, ArrowUp, AudioLines, CircleHelp, Disc3,
  FolderOpen, Headphones, ListMusic, Maximize2,
  SlidersVertical, ArrowLeft, ListPlus, MoreHorizontal, Music2, Pencil, Play, Plus, RefreshCw, Repeat, Repeat1, Search, Settings, Settings2, Volume2,
  Shuffle, SkipBack, SkipForward, Trash2, Upload,
  Waves, X,
} from 'lucide-react'
import { PhoneVisualizer } from './components/PhoneVisualizer'
import { AudioVisualizer, visualModes, type VisualMode } from './components/AudioVisualizer'
import { DualSpectrum } from './components/DualSpectrum'
import { EqualizerPage } from './components/EqualizerPage'
import { OutputMeter } from './components/OutputMeter'
import { SpatialStudio } from './components/SpatialStudio'
import { ConnectedMusicPage } from './components/ConnectedMusicPage'
import { readRoomSound, roomVideo, type RoomSound, type StudioProps, type MusicCue, type MusicTransport } from './sync'
import { YouTubeEmbed } from './components/YouTubeEmbed'
import { UniversalHub } from './components/UniversalHub'
import { LoadingAudioIcon, RoomMusicPlayer } from './components/RoomMusicPlayer'
import { MobileMusicPlayer } from './components/MobileMusicPlayer'
import type { SpotifyController, SpotifyPlayback } from './components/SpotifyPage'
import { useAudioPlayer } from './hooks/useAudioPlayer'
import { ENHANCER_PRESETS, FLAT_SETTINGS, hasProcessing, headroomDb, type ComparisonMode, type EnhancerSettings } from './lib/enhancement'
import { EQ_PRESETS, eqHasChanges, normalizeEqualizer, type EqualizerProfile, type EqualizerSettings } from './lib/equalizer'
import { DEFAULT_SPATIAL, normalizeSpatial, type SpatialSettings } from './lib/spatial'
import { acceptsAudio, readTrack } from './lib/metadata'
import { addTrack, getArtwork, loadLibrary, putPlaylist, removePlaylist, removeTrack, writeSetting, readSetting } from './lib/db'
import { cloudAccount, finishCloudSignIn } from './lib/cloud'
import type { Page, Playlist, Track } from './types'

const ENHANCER_CONTROLS: { key: keyof EnhancerSettings; label: string; detail: string; maxDb?: number }[] = [
  { key: 'subBass', label: 'Sub-bass', detail: 'Low shelf · 48 Hz', maxDb: 9 },
  { key: 'bass', label: 'Bass', detail: 'Low shelf · 125 Hz', maxDb: 8 },
  { key: 'warmth', label: 'Warmth', detail: 'Bell · 280 Hz', maxDb: 4 },
  { key: 'vocals', label: 'Vocal clarity', detail: 'Bell · 2.4 kHz', maxDb: 5 },
  { key: 'treble', label: 'Treble', detail: 'High shelf · 5.3 kHz', maxDb: 6 },
  { key: 'brightness', label: 'Brightness', detail: 'High shelf · 9.8 kHz', maxDb: 4 },
  { key: 'width', label: 'Stereo width', detail: 'Mid / side processing' },
  { key: 'compression', label: 'Dynamics', detail: 'Soft-knee compression' },
  { key: 'leveling', label: 'Leveling', detail: 'Adaptive RMS gain' },
]

function controlValue(key: keyof EnhancerSettings, value: number, maxDb?: number): string {
  if (maxDb) return `+${(value / 100 * maxDb).toFixed(1)} dB`
  if (key === 'width') return `+${Math.round(value * 0.65)}%`
  if (key === 'compression') return `${(1 + value * 0.045).toFixed(1)}:1`
  return `${value}%`
}

function time(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
}

function Artwork({ track, className = '', lazy = false }: { track: Track | null; className?: string; lazy?: boolean }) {
  const artwork = useRef<HTMLSpanElement>(null)
  const [visible, setVisible] = useState(!lazy)
  useEffect(() => {
    if (!lazy || visible || !artwork.current) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect() }
    }, { rootMargin: '160px' })
    observer.observe(artwork.current)
    return () => observer.disconnect()
  }, [lazy, visible])
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    let objectUrl: string | null = null
    setUrl(null)
    if (track?.hasArtwork && (!lazy || visible)) {
      void getArtwork(track.id, track.importedAt).then(blob => {
        if (blob && active) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl) }
      }).catch(() => {})
    }
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [track?.id, track?.hasArtwork, track?.importedAt, visible, lazy])
  return <span ref={artwork} className={`artwork ${className}`}>
    {url ? <ProgressiveImage key={url} decoding="async" src={url} alt={`${track?.album || 'Album'} artwork`} /> : <span className="artwork-fallback"><span className="artwork-ring" /><Disc3 size={28} strokeWidth={1.4} /></span>}
  </span>
}

function IconButton({ label, onClick, children, active = false, className = '' }: { label: string; onClick: () => void; children: React.ReactNode; active?: boolean; className?: string }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick} className={`icon-button ${active ? 'active' : ''} ${className}`}>{children}</button>
}

const visualizerLabels: Record<VisualMode, string> = {
  spectrum: 'Spectrum', orbit: 'Orbit', waveform: 'Waveform',
  mirror: 'Mirror', pulse: 'Pulse', waterfall: 'Waterfall',
}

const soundTabs = [
  { id: 'enhancer', label: 'Enhancer' },
  { id: 'equalizer', label: 'Equalizer' },
  { id: 'spatial', label: 'Spatial audio' },
] as const

const defaultSound: RoomSound = {
  mix: { spatial: DEFAULT_SPATIAL, equalizer: normalizeEqualizer(undefined), enhancement: FLAT_SETTINGS, blend: 100 },
  visualizer: 'spectrum',
}

async function readDroppedDirectory(directory: FileSystemDirectoryEntry): Promise<File[]> {
  const reader = directory.createReader()
  const files: File[] = []
  while (true) {
    const entries = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject))
    if (!entries.length) return files
    for (const entry of entries) {
      if (entry.isDirectory) files.push(...await readDroppedDirectory(entry as FileSystemDirectoryEntry))
      else if (entry.isFile) {
        files.push(await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject)))
      }
    }
  }
}

function App({ phoneStage, desktopStage, offerLibraryStream, controlsTarget, mobilePlayerTarget, mobileStageVisible, openMusicStage, setNextTrack, canControlSound, requestTransport, transportRequest, playRequest, requestPlayback, playbackReader, roomId, updateSound, queueTarget, userId, activeVoters, host, music, update, ducking, request, name, shareLyrics }: StudioProps) {
  const listeningStage = desktopStage ?? phoneStage
  const cinematic = Boolean(listeningStage)
  const [page, setPage] = useState<Page>(() => { return sessionStorage.getItem('synq.music.spotifyResponse') ? 'connections' : 'music' })
  const [requestedProvider, setRequestedProvider] = useState<'spotify' | undefined>(() => { return sessionStorage.getItem('synq.music.spotifyResponse') ? 'spotify' : undefined })
  const [tracks, setTracks] = useState<Track[]>([])
  const [unfinished, setUnfinished] = useState<{ id: string; title: string }[]>([])
  const [playlists, setPlaylists] = useState<Playlist[]>([])
  const [libraryFailed, setLibraryFailed] = useState(false)
  const [libraryReady, setLibraryReady] = useState(false)
  const [libraryRefreshing, setLibraryRefreshing] = useState(false)
  const libraryRead = useRef(0)
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [libraryResultsTarget, setLibraryResultsTarget] = useState<HTMLDivElement | null>(null)
  const librarySearch = useRef<HTMLInputElement>(null)
  const librarySubmit = useRef<((term: string) => void) | null>(null)
  const [importProgress, setImportProgress] = useState('')
  const [importing, setImporting] = useState(false)
  const { ask, confirmation } = useConfirmation()
  const [toast, setToast] = useState('')
  const toastElement = useRef<HTMLParagraphElement>(null)
  const displayedToast = useSurfacePresence(toast || null, toastElement)
  const [menuTrackId, setMenuTrackId] = useState<string | null>(null)
  const trackMenu = useRef<HTMLDialogElement>(null)
  const shownTrackId = useSurfacePresence(menuTrackId, trackMenu)
  const trackMenuTrigger = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const dialog = trackMenu.current
    const trigger = trackMenuTrigger.current
    if (!dialog) return
    if (!menuTrackId || !trigger) {
      if (dialog.open) dialog.close()
      return
    }
    if (!dialog.open) dialog.showModal()
    const place = () => {
      if (phoneStage) {
        dialog.style.removeProperty('max-height')
        dialog.style.removeProperty('top')
        dialog.style.removeProperty('left')
        return
      }
      const rect = trigger.getBoundingClientRect()
      const gap = 8
      const below = window.innerHeight - rect.bottom - gap * 2
      const above = rect.top - gap * 2
      const upward = dialog.scrollHeight > below && above > below
      dialog.style.maxHeight = `min(470px, ${Math.max(48, upward ? above : below)}px)`
      dialog.style.left = Math.max(gap, Math.min(rect.right - dialog.offsetWidth, window.innerWidth - dialog.offsetWidth - gap)) + 'px'
      dialog.style.top = Math.max(gap, upward ? rect.top - dialog.offsetHeight - gap : rect.bottom + gap) + 'px'
    }
    place()
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [menuTrackId, Boolean(phoneStage)])
  const [showPlaylistDialog, setShowPlaylistDialog] = useState(false)
  const [editingPlaylist, setEditingPlaylist] = useState<Playlist | null>(null)
  const [newPlaylistName, setNewPlaylistName] = useState('')
  const [reducedMotion, setReducedMotion] = useState(false)
  const [showQuality, setShowQuality] = useState(true)
  const [eqProfiles, setEqProfiles] = useState<EqualizerProfile[]>([])
  const [listening, setListening] = useState(false)
  const [dismissedInvite, setDismissedInvite] = useState<string>()
  const listeningInvite = useRef<HTMLDialogElement>(null)
  const listeningInviteTitle = useId()
  const sound = music.sound ?? defaultSound
  const mode = sound.visualizer
  const settingsPage = page === 'settings' || page === 'connections'
  const sharedVisualizerOpen = Boolean(sound.visualizerOpen)
  const [guestVisualizer, setGuestVisualizer] = useState<boolean | null>(null)
  const visualizerOpen = canControlSound ? sharedVisualizerOpen : guestVisualizer ?? sharedVisualizerOpen
  useEffect(() => { setGuestVisualizer(null) }, [sharedVisualizerOpen, music.session])
  function setVisualizerOpen(open: boolean) {
    if (canControlSound) updateSound(current => ({ ...(current ?? defaultSound), visualizerOpen: open }))
    else setGuestVisualizer(open)
  }
  const studioOrigin = useRef<{ page: Page; visualizer: boolean }>({ page: 'music', visualizer: false })
  function toggleStudio() {
    if (page !== 'sound' || visualizerOpen) {
      studioOrigin.current = { page, visualizer: visualizerOpen }
      openPanel('sound')
    } else {
      openPanel(studioOrigin.current.page)
      if (studioOrigin.current.visualizer) setVisualizerOpen(true)
    }
  }
  function openPanel(next: Page) {
    if (visualizerOpen) setVisualizerOpen(false)
    setPage(next)
  }
  const mix = music.sound?.mix ?? music.cue?.mix ?? defaultSound.mix
  const spatial = useMemo(() => normalizeSpatial(mix.spatial), [mix.spatial])
  const equalizer = useMemo(() => normalizeEqualizer(mix.equalizer), [mix.equalizer])
  const comparisonBlend = mix.blend
  const enhancement = mix.enhancement
  const activePreset = Object.keys(ENHANCER_PRESETS).find(name =>
    ENHANCER_CONTROLS.every(({ key }) => ENHANCER_PRESETS[name]?.[key] === enhancement[key])) ?? 'Custom'
  const matchesEqualizer = (candidate: EqualizerSettings) =>
    candidate.enabled === equalizer.enabled &&
    candidate.gains.every((gain, index) => gain === equalizer.gains[index]) &&
    candidate.parametric.enabled === equalizer.parametric.enabled &&
    (!candidate.parametric.enabled || (candidate.parametric.frequency === equalizer.parametric.frequency &&
      candidate.parametric.gain === equalizer.parametric.gain && candidate.parametric.q === equalizer.parametric.q))
  const eqPreset = eqProfiles.find(profile => matchesEqualizer(profile.settings))?.id ??
    Object.keys(EQ_PRESETS).find(name => {
      const gains = EQ_PRESETS[name]
      return gains && matchesEqualizer({ ...defaultSound.mix.equalizer, gains })
    }) ?? 'Custom'
  const [spotifyPlayback, setSpotifyPlayback] = useState<SpotifyPlayback>({ connected: false, ready: false, playing: false, title: '', artist: '', artwork: '', position: 0, duration: 0, volume: 0.8 })
  const [spotifyController, setSpotifyController] = useState<SpotifyController | null>(null)
  const shouldStartYouTube = useRef(false)
  const [youtubeSelection, setYouTubeSelection] = useState<{ video?: string; playlist?: string } | null>(null)
  const [youtubeVolume, setYouTubeVolume] = useYouTubeVolume()
  const youtubePlayer = useRef<HTMLElement>(null)
  const youtubeVisible = useRef(false)
  const backgroundYouTube = useRef<typeof roomVideo>(null)
  const [youtubeExpanded, setYouTubeExpanded] = useState(false)
  const [youtubeView, setYouTubeView] = useState({ position: 0, duration: 0, playing: false, title: '', artist: '' })
  const [youtubeLoading, setYouTubeLoading] = useState(false)
  const [spotifyStarting, setSpotifyStarting] = useState<string>()
  const [requestedLibrary, setRequestedLibrary] = useState<string>()
  const [playbackSource, setPlaybackSource] = useState<'local' | 'spotify' | 'youtube'>('local')
  const fileInputRef = useRef<HTMLInputElement>(null)
  const folderInputRef = useRef<HTMLInputElement>(null)
  const importInProgress = useRef(false)
  const toastTimerRef = useRef<number | null>(null)
  const spotifyPlayingRef = useRef(false)
  const localPlayingRef = useRef(false)

  const notify = useCallback((message: string) => {
    setToast(message)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(''), 4300)
  }, [])


  const refreshLibrary = useCallback(async (force = false) => {
    const read = ++libraryRead.current
    if (force) setLibraryRefreshing(true)
    try {
      const { tracks, playlists, unfinished } = await loadLibrary(force)
      if (read !== libraryRead.current) return
      setLibraryFailed(false)
      setUnfinished(unfinished)
      setTracks(tracks)
      setPlaylists(playlists)
    } catch (error) {
      if (read !== libraryRead.current) return
      if (!force) setLibraryFailed(true)
      notify(error instanceof Error ? error.message : 'Could not refresh the music library.')
    } finally {
      if (read === libraryRead.current) {
        setLibraryReady(true)
        setLibraryRefreshing(false)
      }
    }
  }, [notify])

  useEffect(() => {
    let active = true
    const refresh = () => { if (active) void refreshLibrary() }
    void finishCloudSignIn().then(refresh, refresh)
    window.addEventListener('auralis:cloud-auth', refresh)
    void Promise.all([readSetting<boolean>('reducedMotion'), readSetting<boolean>('showQuality')]).then(([motion, quality]) => {
      if (typeof motion === 'boolean') setReducedMotion(motion)
      if (typeof quality === 'boolean') setShowQuality(quality)
    }).catch(() => {})
    void readSetting<EqualizerProfile[]>('equalizerProfiles').then(profiles => {
      if (Array.isArray(profiles)) setEqProfiles(profiles)
    }).catch(() => {})
    return () => { active = false; libraryRead.current++; window.removeEventListener('auralis:cloud-auth', refresh); if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current) }
  }, [refreshLibrary])

  const roomSoundKey = `music.sound:${roomId}`
  const hasRoomSound = Boolean(music.sound)
  const initializeRoomSound = useEffectEvent((saved: unknown) => {
    updateSound(current => current ?? readRoomSound(saved) ?? defaultSound)
  })
  useEffect(() => {
    if (!host || hasRoomSound) return
    let active = true
    void readSetting<RoomSound>(roomSoundKey).catch(() => undefined).then(saved => {
      if (active) initializeRoomSound(saved)
    })
    return () => { active = false }
  }, [host, hasRoomSound, music.session, roomSoundKey])
  useEffect(() => {
    if (host && music.sound) void writeSetting(roomSoundKey, { mix: music.sound.mix, visualizer: music.sound.visualizer }).catch(() => {})
  }, [host, roomSoundKey, music.sound])

  const [soundTab, setSoundTab] = useState<(typeof soundTabs)[number]['id']>('enhancer')
  const soundTabsId = useId()
  const soundPage = page === 'sound'
  const selectedPlaylist = playlists.find(item => item.id === selectedPlaylistId)
  const queue = useMemo(() => selectedPlaylist ? selectedPlaylist.trackIds.map(id => tracks.find(track => track.id === id)).filter((track): track is Track => !!track) : tracks, [selectedPlaylist, tracks])
  const visibleTracks = useMemo(() => queue.filter(track => `${track.title} ${track.artist} ${track.album}`.toLowerCase().includes(search.toLowerCase())), [queue, search])
  const player = useAudioPlayer(tracks, queue, notify, enhancement, comparisonBlend, equalizer, soundPage, spatial, ducking, !host, host ? offerLibraryStream : undefined)

  const roomSignalLive = player.isPlaying && music.cue?.kind === 'library' &&
    (host || listening) && player.activeId === music.cue.id

  useEffect(() => {
    if (player.isPlaying && !localPlayingRef.current) { roomVideo?.pauseVideo(); if (spotifyPlayingRef.current) void spotifyController?.pause(); setPlaybackSource('local') }
    localPlayingRef.current = player.isPlaying
  }, [player.isPlaying, spotifyController])

  const onSpotifyPlayback = useCallback((state: SpotifyPlayback) => {
    if (state.playing && !spotifyPlayingRef.current) { roomVideo?.pauseVideo(); player.pause(); setPlaybackSource('spotify') }
    if (!state.connected) setPlaybackSource(source => source === 'spotify' ? 'local' : source)
    spotifyPlayingRef.current = state.playing
    setSpotifyPlayback(state)
  }, [player.pause])
  const onSpotifyController = useCallback((controller: SpotifyController | null) => setSpotifyController(() => controller), [])
  const onSpotifyStart = useCallback(() => { player.pause(); setPlaybackSource('spotify') }, [player.pause])
  const startYouTube = useCallback((item: { video?: string; playlist?: string }) => {
    player.pause()
    void spotifyController?.pause()
    shouldStartYouTube.current = true
    setYouTubeSelection({ ...item })
    setYouTubeView({ position: 0, duration: 0, playing: false, title: '', artist: '' })
    setPlaybackSource('youtube')
  }, [player.pause, spotifyController])
  const enableRoomAudio = () => {
    void player.unlock()
    void spotifyController?.activate()
    setListening(true)
  }
  function joinListening() {
    setDismissedInvite(undefined)
    enableRoomAudio()
    const cue = music.cue
    if (cue?.kind === 'library' && player.currentId === cue.id && player.loadFailed) {
      player.retryLoad()
      return
    }
    if (!music.start && cue?.kind === 'library' && cue.playing && player.playbackSample().id === cue.id &&
      player.seek(musicPosition(cue, Date.now()))) {
      void player.play().then(started => { if (started === false) setListening(false) })
    }
  }
  function leaveListening() {
    player.pause()
    void spotifyController?.pause()
    setListening(false)
    setDismissedInvite(music.session)
  }
  const requestRoomTrack = async (entry: MusicStart) => {
    if (!listening) enableRoomAudio()
    if (entry.kind === 'library') setRequestedLibrary(entry.id)
    const sent = await requestPlayback(entry).catch(() => false)
    if (!sent) {
      if (entry.kind === 'library') setRequestedLibrary(current => current === entry.id ? undefined : current)
      notify('Could not reach the room controller. Try again.')
    }
  }
  const onYouTubeStart = (item: { video?: string; playlist?: string }) => {
    if (host) startYouTube(item)
    else if (item.video) void requestRoomTrack({ kind: 'youtube', video: item.video })
    else if (item.playlist) void requestRoomTrack({ kind: 'youtube', playlist: item.playlist })
  }
  const guestYouTube = !host && listening && music.cue?.kind === 'youtube' && music.cue.id ? music.cue.id : undefined
  const roomYouTube = host ? playbackSource === 'youtube' && youtubeSelection : guestYouTube
  const lyricKind = music.cue?.kind === 'audio' ? undefined : music.cue?.kind
  const lyricsCue = lyricKind ? music.cue : null
  const activeLyrics = music.lyrics && lyricsCue && music.lyrics.id === lyricsCue.id &&
    (music.lyrics.kind ?? 'library') === lyricsCue.kind ? music.lyrics : null

  useEffect(() => {
    if (!roomYouTube) return
    const updatePosition = () => {
      const video = roomVideo
      if (roomYouTube && video) setYouTubeView({
        position: video.getCurrentTime() || 0, duration: video.getDuration() || 0,
        playing: video.getPlayerState() === 1, title: video.getVideoData()?.title || '',
        artist: video.getVideoData()?.author || '',
      })
    }
    updatePosition()
    const timer = window.setInterval(updatePosition, 200)
    return () => window.clearInterval(timer)
  }, [roomYouTube])

  useEffect(() => {
    if (!roomYouTube) return
    const section = youtubePlayer.current
    const player = section?.querySelector('.youtube-player-mount')
    if (host && section?.closest('[data-mobile-view="stage"]')) {
      section.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
    const observer = new IntersectionObserver(entries => {
      youtubeVisible.current = entries.some(entry => entry.intersectionRatio >= .5)
      if (!youtubeVisible.current && !document.hidden) roomVideo?.pauseVideo()
    }, { threshold: .5 })
    const onVisibilityChange = () => {
      if (!document.hidden || !roomVideo) return
      if ([1, 3].includes(roomVideo.getPlayerState())) backgroundYouTube.current = roomVideo
      roomVideo.pauseVideo()
    }
    if (player) observer.observe(player)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      backgroundYouTube.current = null
      youtubeVisible.current = false
      observer.disconnect()
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [roomYouTube, host])
  const onConnectProvider = useCallback((provider: 'spotify') => {
    setRequestedProvider(provider)
    setPage('connections')
  }, [])
  const startSpotify = useCallback(async (id: string) => {
    if (!spotifyController || !spotifyPlayback.ready) throw new Error('The room controller needs a connected Spotify Premium player.')
    setSpotifyStarting(id)
    try {
      await spotifyController.playUri(`spotify:track:${id}`)
      onSpotifyStart()
    } finally { setSpotifyStarting(current => current === id ? undefined : current) }
  }, [spotifyController, spotifyPlayback.ready, onSpotifyStart])
  const onPlaySpotify = (id: string) => host ? startSpotify(id) : requestRoomTrack({ kind: 'spotify', id })
  const onPlayLocal = (id: string) => {
    if (host) void player.play(id)
    else void requestRoomTrack({ kind: 'library', id })
  }
  const handlePlayRequest = useEffectEvent(async (entry: MusicStart) => {
    if (!host) return
    try {
      if (entry.kind === 'library') {
        if (!tracks.some(track => track.id === entry.id)) {
          const library = await loadLibrary(true)
          if (!library.tracks.some(track => track.id === entry.id)) return
          setTracks(library.tracks)
        }
        await player.play(entry.id)
      } else if (entry.kind === 'spotify') await startSpotify(entry.id)
      else if ('video' in entry) startYouTube({ video: entry.video })
      else if ('playlist' in entry) startYouTube({ playlist: entry.playlist })
    } catch (error) { notify(error instanceof Error ? error.message : 'Could not start the requested track.') }
  })
  useEffect(() => {
    const handle = (entry: MusicStart) => { void handlePlayRequest(entry) }
    if (host) playRequest.current = handle
    return () => { if (playRequest.current === handle) playRequest.current = null }
  }, [host, playRequest, music.session])

  const scrollPane = useRef<HTMLDivElement>(null)
  const scrollPositions = useRef(new Map<string, number>())
  const scrollKey = page === 'sound' ? soundTab : page
  const desktop = Boolean(desktopStage)
  useLayoutEffect(() => {
    if (!visualizerOpen) scrollPane.current?.scrollTo(0, cinematic ? scrollPositions.current.get(scrollKey) ?? 0 : 0)
  }, [cinematic, scrollKey, visualizerOpen])

  function changeMix(update: (current: RoomSound['mix']) => RoomSound['mix']) {
    updateSound(current => {
      const settings = current ?? defaultSound
      return { ...settings, mix: update(settings.mix) }
    })
  }

  const changeEnhancement = (key: keyof EnhancerSettings, value: number) =>
    changeMix(current => ({ ...current, enhancement: { ...current.enhancement, [key]: value } }))

  const choosePreset = (name: string) => {
    const preset = ENHANCER_PRESETS[name]
    if (preset) changeMix(current => ({ ...current, enhancement: preset, blend: 100 }))
  }
  const blendComparison = (blend: number) => changeMix(current => ({ ...current, blend }))
  const compare = (choice: ComparisonMode) => blendComparison(choice === 'original' ? 0 : 100)
  const changeEqualizer = (settings: EqualizerSettings) =>
    changeMix(current => ({ ...current, equalizer: normalizeEqualizer(settings) }))

  const chooseEqPreset = (name: string) => {
    const gains = EQ_PRESETS[name]
    if (gains) changeMix(current => ({ ...current, equalizer: { ...defaultSound.mix.equalizer, gains }, blend: 100 }))
  }

  const toggleEqualizer = () => changeMix(current => ({
    ...current, equalizer: { ...current.equalizer, enabled: !current.equalizer.enabled },
  }))

  const saveEqProfile = (name: string) => {
    const profile: EqualizerProfile = { id: crypto.randomUUID(), name, settings: normalizeEqualizer(equalizer) }
    const next = [...eqProfiles, profile]
    setEqProfiles(next)
    void writeSetting('equalizerProfiles', next).then(() => notify(`Saved “${name}”.`)).catch(() => notify('Could not save EQ profile.'))
  }

  const deleteEqProfile = async (id: string) => {
    const profile = eqProfiles.find(item => item.id === id)
    if (!profile || !await ask({ title: 'Delete EQ profile?', message: `Delete “${profile.name}” EQ profile?`, action: 'Delete profile', destructive: true })) return
    const next = eqProfiles.filter(profile => profile.id !== id)
    setEqProfiles(next)
    void writeSetting('equalizerProfiles', next).catch(() => notify('Could not delete EQ profile.'))
  }

  const changeSpatial = (next: SpatialSettings) =>
    changeMix(current => ({ ...current, spatial: normalizeSpatial(next) }))

  const importFiles = useCallback(async (files: FileList | File[]) => {
    if (importInProgress.current) return
    if (!cloudAccount()) { notify('Sign in to Synq before importing audio.'); return }
    const candidates = Array.from(files).filter(file => file.size > 0 && acceptsAudio(file))
    if (!candidates.length) { notify('Choose audio files such as MP3, WAV, FLAC, AAC, or M4A.'); return }
    if (!await ask({ title: 'Publish audio files?', message: 'Publish these audio files to the shared Synq library? All signed-in listeners can access them.', action: 'Publish audio' })) return
    importInProgress.current = true
    setImporting(true)
    let imported = 0
    let failed = 0
    let failure = ''
    const existing = new Set(tracks.map(track => `${track.name}:${track.size}`))
    for (const [index, file] of candidates.entries()) {
      if (cinematic) setImportProgress(`Uploading ${index + 1} of ${candidates.length} · ${file.name}`)
      if (existing.has(`${file.name}:${file.size}`)) continue
      try {
        const { track, artwork } = await readTrack(file)
        await addTrack(track, file, artwork)
        setTracks(current => [{ ...track, ownerId: cloudAccount()?.id }, ...current])
        existing.add(`${file.name}:${file.size}`)
        imported++
      } catch (error) { failed++; failure = error instanceof Error ? error.message : 'Cloud upload failed.' }
    }
    importInProgress.current = false
    setImporting(false)
    setImportProgress('')
    notify(imported ? `Stored ${imported} ${imported === 1 ? 'track' : 'tracks'} in the shared music library${failed ? ` · ${failed} failed` : ''}.` : failed ? failure : 'Those tracks are already in your library.')
  }, [tracks, notify, ask, cinematic])

  async function importDrop(transfer: DataTransfer) {
    if (importInProgress.current) return
    const items = Array.from(transfer.items).filter(item => item.kind === 'file')
    try {
      const groups = items.map(item => {
        const entry = item.webkitGetAsEntry?.()
        if (entry?.isDirectory) return readDroppedDirectory(entry as FileSystemDirectoryEntry)
        const file = item.getAsFile()
        return file ? [file] : []
      })
      const files = items.length ? (await Promise.all(groups)).flat() : Array.from(transfer.files)
      await importFiles(files)
    } catch {
      notify('Could not read the dropped folder. Choose it from Upload music to try again.')
    }
  }

  const openCreatePlaylist = () => { setEditingPlaylist(null); setNewPlaylistName(''); setShowPlaylistDialog(true) }
  const openRenamePlaylist = (playlist: Playlist) => { setEditingPlaylist(playlist); setNewPlaylistName(playlist.name); setShowPlaylistDialog(true) }

  const addPlaylist = useCallback(async () => {
    const name = newPlaylistName.trim()
    if (!name) return
    const playlist: Playlist = editingPlaylist ? { ...editingPlaylist, name } : { id: crypto.randomUUID(), name, trackIds: [], createdAt: Date.now() }
    try {
      await putPlaylist(playlist)
      setPlaylists(current => editingPlaylist ? current.map(item => item.id === playlist.id ? playlist : item) : [...current, playlist])
      setSelectedPlaylistId(playlist.id)
      setShowPlaylistDialog(false)
      setEditingPlaylist(null)
      setNewPlaylistName('')
      setPage('music')
      notify(editingPlaylist ? `Renamed playlist to “${name}”.` : `Created “${name}”.`)
    } catch { notify('Playlist could not be saved.') }
  }, [newPlaylistName, editingPlaylist, notify])

  const addToPlaylist = useCallback(async (playlist: Playlist, trackId: string) => {
    if (playlist.trackIds.includes(trackId)) { notify('This track is already in that playlist.'); return }
    const updated = { ...playlist, trackIds: [...playlist.trackIds, trackId] }
    try { await putPlaylist(updated); setPlaylists(current => current.map(item => item.id === playlist.id ? updated : item)); notify(`Added to “${playlist.name}”.`) }
    catch { notify('Could not update the playlist.') }
    setMenuTrackId(null)
  }, [notify])

  const removeFromPlaylist = useCallback(async (trackId: string) => {
    if (!selectedPlaylist) return
    const updated = { ...selectedPlaylist, trackIds: selectedPlaylist.trackIds.filter(id => id !== trackId) }
    try { await putPlaylist(updated); setPlaylists(current => current.map(item => item.id === updated.id ? updated : item)); notify('Removed from playlist.') }
    catch { notify('Could not update the playlist.') }
    setMenuTrackId(null)
  }, [selectedPlaylist, notify])

  const moveInPlaylist = useCallback(async (trackId: string, direction: -1 | 1) => {
    if (!selectedPlaylist) return
    const ids = [...selectedPlaylist.trackIds]
    const index = ids.indexOf(trackId)
    const destination = index + direction
    if (index < 0 || destination < 0 || destination >= ids.length) return
    const moved = ids[index]
    ids[index] = ids[destination]!
    ids[destination] = moved!
    const updated = { ...selectedPlaylist, trackIds: ids }
    try { await putPlaylist(updated); setPlaylists(current => current.map(item => item.id === updated.id ? updated : item)) }
    catch { notify('Could not reorder the playlist.') }
    setMenuTrackId(null)
  }, [selectedPlaylist, notify])

  const deleteTrack = useCallback(async (trackId: string) => {
    if (!await ask({ title: 'Delete shared upload?', message: 'Delete this upload from the shared Synq library for all listeners?', action: 'Delete upload', destructive: true })) return
    try {
      await removeTrack(trackId)
      const affected = playlists.filter(item => item.trackIds.includes(trackId))
      await Promise.all(affected.map(item => putPlaylist({ ...item, trackIds: item.trackIds.filter(id => id !== trackId) })))
      setPlaylists(current => current.map(item => ({ ...item, trackIds: item.trackIds.filter(id => id !== trackId) })))
      setTracks(current => current.filter(track => track.id !== trackId))
      if (player.currentId === trackId) { player.pause(); player.setCurrentId(null) }
      setUnfinished(current => current.filter(item => item.id !== trackId))
      notify('Track removed from the shared library.')
    } catch { notify('Could not remove that track.') }
    setMenuTrackId(null)
  }, [playlists, player, notify, ask])

  const deletePlaylist = useCallback(async () => {
    if (!selectedPlaylist || !await ask({ title: 'Delete playlist?', message: `Delete “${selectedPlaylist.name}”? Your music files will remain in the library.`, action: 'Delete playlist', destructive: true })) return
    try { await removePlaylist(selectedPlaylist.id); setPlaylists(current => current.filter(item => item.id !== selectedPlaylist.id)); setSelectedPlaylistId('all'); notify('Playlist deleted.') }
    catch { notify('Could not delete the playlist.') }
  }, [selectedPlaylist, notify, ask])

  const toggleMotion = useCallback(() => setReducedMotion(value => { void writeSetting('reducedMotion', !value).catch(() => {}); return !value }), [])
  const toggleQuality = useCallback(() => setShowQuality(value => { void writeSetting('showQuality', !value).catch(() => {}); return !value }), [])


  const [pick, setPick] = useState('')
  const aux = music.aux ?? emptyAux
  const nextPick = ranked(aux)[0]
  const advancing = useRef(false)
  const advanceAux = (preserveTail = false) => {
    if (!host || !nextPick || advancing.current) return false
    advancing.current = true
    if (player.currentId === nextPick.id) player.seek(0)
    void player.play(nextPick.id, preserveTail).then(result => {
      if (result !== false) request({ action: 'take', id: nextPick.id })
    }).finally(() => { advancing.current = false })
    return true
  }

  player.onQueueEnd.current = () => advanceAux(true)
  const skip = aux.skip && aux.skip.id === music.cue?.id ? aux.skip : undefined
  const skipVotes = skip?.voters.filter(voter => activeVoters.includes(voter)).length ?? 0
  const skipQuorum = Math.floor(activeVoters.length / 2) + 1
  const applySkip = useEffectEvent(() => { advanceAux() })
  useEffect(() => {
    if (host && nextPick && skipVotes >= skipQuorum) applySkip()
  }, [host, nextPick?.id, skipVotes, skipQuorum])
  const libraryQueue = queue.length ? queue : tracks
  const queueIndex = libraryQueue.findIndex(track => track.id === player.currentId)
  const nextLibraryTrack = host && player.isPlaying && playbackSource === 'local' && !player.shuffle && player.repeat !== 'one'
    ? libraryQueue[queueIndex + 1] ?? (player.repeat === 'all' ? libraryQueue[0] : undefined) : undefined
  const predictedTrack = nextPick?.id ?? nextLibraryTrack?.id
  const preloadId = host ? predictedTrack : listening ? music.nextTrackId ?? nextPick?.id : undefined
  useEffect(() => { if (host) setNextTrack(predictedTrack) }, [host, predictedTrack, setNextTrack])
  const crossfadeNext = Boolean(aux.crossfade && nextPick)
  const prepareNext = player.prepareNext
  useEffect(() => {
    const prepare = () => prepareNext(preloadId, crossfadeNext)
    prepare()
    window.addEventListener('online', prepare)
    return () => window.removeEventListener('online', prepare)
  }, [prepareNext, preloadId, crossfadeNext])

  const [autoLyrics, setAutoLyrics] = useState(true)
  useEffect(() => {
    if (!cinematic) return
    let active = true
    void readSetting<boolean>('desktopAutoLyrics').then(value => {
      if (active && typeof value === 'boolean') setAutoLyrics(value)
    }).catch(() => {})
    return () => { active = false }
  }, [cinematic])
  const [lyricsLookup, setLyricsLookup] = useState('')
  const publishAutoLyrics = useEffectEvent((id: string, kind: 'library' | 'youtube' | 'spotify', text: string) => {
    shareLyrics({ id, kind, text, automatic: true })
  })
  const playingTrackId = lyricKind === 'youtube' ? roomVideo?.getVideoData().video_id
    : lyricKind === 'spotify' ? spotifyPlayback.uri : player.currentTrack?.id
  const lyricTrackId = playingTrackId === lyricsCue?.id ? lyricsCue?.id : undefined
  const [creditedArtist, creditedTitle] = youtubeView.title.split(/\s[-–]\s/, 2)
  const lyricTitle = lyricKind === 'youtube'
    ? (creditedTitle || youtubeView.title).replace(/\s*[\[(](official (?:music )?video|official audio|lyric video|lyrics)[\])]\s*$/i, '').trim()
    : lyricKind === 'spotify' ? spotifyPlayback.title : player.currentTrack?.title
  const lyricArtist = lyricKind === 'youtube'
    ? (creditedTitle ? creditedArtist : youtubeView.artist.replace(/ - Topic$/, ''))
    : lyricKind === 'spotify' ? spotifyPlayback.artist : player.currentTrack?.artist
  const lyricDuration = lyricKind === 'youtube' ? youtubeView.duration
    : lyricKind === 'spotify' ? spotifyPlayback.duration : player.duration
  const lyricsAttached = Boolean(activeLyrics)
  useEffect(() => {
    setLyricsLookup('')
    if (!host || !autoLyrics || lyricsAttached || !lyricKind || !lyricTrackId || !lyricTitle || !lyricArtist || !lyricDuration) return
    const abort = new AbortController()
    setLyricsLookup('Looking for timed lyrics…')
    void findTimedLyrics(lyricTitle, lyricArtist, lyricDuration, abort.signal).then(text => {
      if (abort.signal.aborted) return
      if (text) { publishAutoLyrics(lyricTrackId, lyricKind, text); setLyricsLookup('') }
      else setLyricsLookup('No matching timed lyrics found.')
    }).catch(() => { if (!abort.signal.aborted) setLyricsLookup('Lyrics lookup is unavailable.') })
    return () => abort.abort()
  }, [host, autoLyrics, lyricsAttached, lyricTrackId, lyricKind, lyricTitle, lyricArtist, lyricDuration])

  const mediaControls = useRef({ player, host, advanceAux })
  mediaControls.current = { player, host, advanceAux }
  useEffect(() => {
    if (!('mediaSession' in navigator) || playbackSource !== 'local' || !player.currentTrack) return
    const session = navigator.mediaSession
    const track = player.currentTrack
    session.metadata = new MediaMetadata({ title: track.title, artist: track.artist, album: track.album })
    const actions: MediaSessionAction[] = []
    function bind(action: MediaSessionAction, handler: MediaSessionActionHandler) {
      try { session.setActionHandler(action, handler); actions.push(action) } catch { /* Unsupported on this device. */ }
    }
    bind('play', () => { if (!host) setListening(true); void mediaControls.current.player.play() })
    bind('pause', () => { if (!host) setListening(false); mediaControls.current.player.pause() })
    if (host) {
      bind('nexttrack', () => { if (!mediaControls.current.advanceAux()) mediaControls.current.player.next() })
      bind('previoustrack', () => mediaControls.current.player.previous())
      bind('seekto', details => { if (details.seekTime !== undefined) mediaControls.current.player.seek(details.seekTime) })
    }
    return () => { for (const action of actions) session.setActionHandler(action, null); session.metadata = null; session.playbackState = 'none' }
  }, [host, playbackSource, player.currentTrack])
  useEffect(() => {
    if (!('mediaSession' in navigator) || playbackSource !== 'local' || !player.currentId) return
    navigator.mediaSession.playbackState = player.isPlaying ? 'playing' : 'paused'
    if (player.duration > 0) navigator.mediaSession.setPositionState?.({ duration: player.duration, position: Math.min(player.currentTime, player.duration), playbackRate: 1 })
  }, [player.currentId, player.isPlaying, player.currentTime, player.duration, playbackSource])
  const latest = useRef({ player, playbackSource, spotifyPlayback, spotifyController, music, update, tracks, mix })
  latest.current = { player, playbackSource, spotifyPlayback, spotifyController, music, update, tracks, mix }
  const hostResume = useRef<{ cue: MusicCue; prepared: boolean; attempted: boolean } | null>(null)
  useEffect(() => {
    const cue = latest.current.music.cue
    hostResume.current = host && cue?.id ? { cue, prepared: false, attempted: false } : null
  }, [host, music.session])
  useEffect(() => {
    const readPlaying = () => {
      const { player, playbackSource, spotifyPlayback } = latest.current
      if (playbackSource === 'youtube') return roomVideo?.getPlayerState() === 1
      if (playbackSource === 'spotify') return Boolean(spotifyPlayback.uri && spotifyPlayback.playing)
      const sample = player.playbackSample()
      return Boolean(sample.id && sample.playing)
    }
    playbackReader.current = readPlaying
    return () => { if (playbackReader.current === readPlaying) playbackReader.current = null }
  }, [playbackReader])

  const lastReport = useRef<MusicCue | null>(null)
  const providerSeek = useRef(0)
  const pendingProviderSeek = useRef<{ kind: string; id: string; target: number; until: number } | null>(null)
  const providerClock = useRef<{ id: string; time: number; at: number } | null>(null)
  const seekRequestNumber = useRef(0)
  async function seekProvider(position: number) {
    const request = ++seekRequestNumber.current
    const id = lastReport.current?.id
    if (playbackSource === 'youtube') roomVideo?.seekTo(position, true)
    else if (playbackSource === 'spotify' && !await spotifyController?.seek(position)) return
    // Use the requested position until the asynchronous provider clock catches up.
    const cue = lastReport.current
    if (request !== seekRequestNumber.current || !cue || cue.kind !== playbackSource || !cue.id || cue.id !== id) return
    const at = Date.now()
    const next = { ...cue, position, at, seekVersion: ++providerSeek.current }
    pendingProviderSeek.current = { kind: cue.kind, id: cue.id, target: position, until: at + 2000 }
    providerClock.current = { id: cue.id, time: position, at }
    lastReport.current = next
    update(next)
  }
  const handleTransport = useEffectEvent((command: MusicTransport) => {
    if (!host) return
    if (command.action === 'next') {
      if (advanceAux()) return
      if (playbackSource === 'spotify') void spotifyController?.next()
      else if (playbackSource === 'youtube') roomVideo?.nextVideo?.()
      else player.next()
    } else if (command.action === 'seek' && 'position' in command) {
      if (playbackSource === 'local') player.seek(command.position)
      else void seekProvider(command.position)
    } else if (playbackSource === 'spotify') void spotifyController?.toggle()
    else if (playbackSource === 'youtube') {
      if (roomVideo?.getPlayerState() === 1) roomVideo.pauseVideo()
      else if (youtubeVisible.current && !document.hidden) roomVideo?.playVideo()
    } else if (player.isPlaying) player.pause()
    else void player.play()
  })
  useEffect(() => {
    if (!host) return
    const receive = (command: MusicTransport) => handleTransport(command)
    transportRequest.current = receive
    return () => { if (transportRequest.current === receive) transportRequest.current = null }
  }, [host, transportRequest])
  const beginBufferedPlayback = useEffectEvent((id: string, url: string, elapsed: number) => {
    if (listening) latest.current.player.activateRoomStream(id, url, elapsed)
  })
  const checkId = music.start?.id
  const checkTrack = music.start?.trackId
  const checkUrl = music.start?.url
  const { stageRoomStream, trackReady } = player
  useEffect(() => {
    if (host || !checkId || !checkTrack || !checkUrl) return
    const request = new AbortController()
    const release = stageRoomStream(checkTrack, checkUrl)
    void waitForMusicStart(roomId, checkId, checkTrack, () => trackReady(checkTrack), request.signal).then(elapsed => {
      if (!request.signal.aborted && elapsed !== undefined) beginBufferedPlayback(checkTrack, checkUrl, elapsed)
    }).catch(() => undefined)
    return () => { request.abort(); release() }
  }, [checkId, checkTrack, checkUrl, host, roomId, stageRoomStream, trackReady])
  const offeredTrack = music.stream?.trackId
  const offeredUrl = music.stream?.url
  const guestCue = !host && music.cue?.id ? music.cue : undefined
  const showInvite = guestCue?.playing && !listening && dismissedInvite !== music.session
  const inviteTrack = showInvite && guestCue?.kind === 'library' ? guestCue.id : undefined
  useEffect(() => {
    if (!host && offeredTrack && offeredUrl && (listening || offeredTrack === inviteTrack)) {
      return stageRoomStream(offeredTrack, offeredUrl)
    }
  }, [host, listening, inviteTrack, offeredTrack, offeredUrl, stageRoomStream])

  const cueTrack = music.cue?.kind === 'library' ? music.cue.id : undefined
  const cueTrackMissing = Boolean(cueTrack && !tracks.some(track => track.id === cueTrack))
  useEffect(() => {
    if (host || !cueTrackMissing) return
    let active = true
    void loadLibrary(true).then(library => { if (active) setTracks(library.tracks) }).catch(() => undefined)
    return () => { active = false }
  }, [host, cueTrack, cueTrackMissing])

  const syncNow = useRef<(() => Promise<void>) | null>(null)
  useEffect(() => {
    let cancelled = false
    let running = false
    let retryAt = 0
    let failures = 0
    let anchor = new PlaybackAnchor()
    let lastVideo: typeof roomVideo = null
    let selected = ''
    let nextCorrection = 0
    let startingLibrary: object | undefined
    const tick = async () => {
      if (running || Date.now() < retryAt) return
      running = true
      const { player: p, playbackSource: source, spotifyPlayback: sp, spotifyController: sdk, music: state, update: report } = latest.current
      try {
        const now = Date.now()
        const spotifyPosition = Math.min(sp.duration || Infinity, sp.position +
          (sp.playing && sp.sampledAt ? Math.max(0, Math.min(1500, now - sp.sampledAt)) / 1000 : 0))
        if (host) {
          const sample = p.playbackSample()
          const continuation = hostResume.current
          if (continuation) {
            const { cue } = continuation
            const position = musicPosition(cue, now)
            if (cue.kind === 'library') {
              if (!continuation.prepared) {
                continuation.prepared = true
                if (p.currentId !== cue.id) p.setCurrentId(cue.id)
                setPlaybackSource('local')
                return
              }
              if (p.currentId === cue.id) {
                if (sample.id !== cue.id || !p.duration) return
                if (!continuation.attempted && !sample.playing) {
                  if (!p.seek(Math.min(position, Math.max(0, p.duration - .15)))) return
                  continuation.attempted = true
                  if (cue.playing) await p.play()
                }
                if (cue.playing && !p.playbackSample().playing) return
              }
            } else if (cue.kind === 'youtube') {
              if (!continuation.prepared) {
                continuation.prepared = true
                setYouTubeSelection({ video: cue.id })
                setPlaybackSource('youtube')
                return
              }
              const video = roomVideo
              if (source === 'youtube' && (!video || video.getVideoData()?.video_id !== cue.id || video.getDuration() <= 0)) return
              if (source === 'youtube' && video && !continuation.attempted) {
                continuation.attempted = true
                video.seekTo(position, true)
                if (cue.playing) video.playVideo()
                return
              }
            } else if (cue.kind === 'spotify') {
              if (sdk && sp.ready) {
                if (!continuation.attempted) {
                  continuation.attempted = true
                  setPlaybackSource('spotify')
                  if (sp.uri !== cue.id) await sdk.playUri(cue.id)
                  await sdk.seek(position)
                  if (cue.playing) await sdk.resume()
                  else await sdk.pause()
                  return
                }
              } else if (!sample.id && source === 'local') return
            }
            hostResume.current = null
            return
          }
          let cue: MusicCue = { kind: 'library', id: sample.id, position: sample.position,
            seekVersion: sample.seekVersion, playing: sample.playing, outputLatency: sample.outputLatency, at: now }
          if (source === 'spotify') {
            if (document.hidden && !sp.ready) return
            cue = { kind: 'spotify', id: sp.uri || '', position: spotifyPosition, playing: sp.playing, at: now }
          }
          if (source === 'youtube') {
            const video = roomVideo
            if (video && backgroundYouTube.current === video) {
              if (document.hidden || !youtubeVisible.current) return
              if (video.getPlayerState() !== 1) {
                if (video.getPlayerState() !== 3) video.playVideo()
                backgroundYouTube.current = null
                return
              }
              backgroundYouTube.current = null
            }
            const state = video?.getPlayerState()
            if (shouldStartYouTube.current && video && youtubeVisible.current && !document.hidden && (state === 5 || state === -1)) {
              shouldStartYouTube.current = false
              video.playVideo()
            }
            cue = { kind: 'youtube', id: video?.getVideoData()?.video_id || '', position: video?.getCurrentTime() || 0, playing: state === 1, at: now }
          }
          if (cue.kind === 'library') cue.mix = latest.current.mix
          else {
            const last = providerClock.current
            // Provider seeks settle asynchronously. An intermediate sample still
            // pointing at the old position must not become another room seek.
            const pending = pendingProviderSeek.current
            if (pending && pending.kind === cue.kind && pending.id === cue.id && now < pending.until &&
              Math.abs(cue.position - pending.target) > 2.5) return
            pendingProviderSeek.current = null
            if (!pending && cue.kind === 'youtube' && last?.id === cue.id && iframeClockJump(last, cue.position, now, 1)) providerSeek.current++
            if (!last || last.id !== cue.id || last.time !== cue.position) providerClock.current = { id: cue.id, time: cue.position, at: now }
            cue.seekVersion = providerSeek.current
          }
          const old = lastReport.current
          if (!old || old.id !== cue.id || old.kind !== cue.kind || old.mix !== cue.mix || old.seekVersion !== cue.seekVersion || old.playing !== cue.playing ||
            (cue.playing && now-old.at >= 20_000)) {
            lastReport.current = cue
            report(cue)
          }
          return
        }
        if (state.start) { p.setFollowRate(1); return }
        const cue = state.cue
        if (!cue || !cue.id) { anchor = new PlaybackAnchor(); p.setFollowRate(1) }
        if (!cue) return
        if (!listening && (cue.kind !== 'library' || cue.id !== inviteTrack)) return
        const sourceKey = cue.kind + '/' + cue.id
        if (selected !== sourceKey || (cue.kind === 'youtube' && lastVideo !== roomVideo)) {
          selected = sourceKey
          startingLibrary = undefined
          nextCorrection = 0
          p.setFollowRate(1)
          anchor = new PlaybackAnchor()
          lastVideo = roomVideo
        }
        const align = anchor.pending(sourceKey, cue.seekVersion)
        const target = musicPosition(cue, now)
        if (cue.kind !== 'library' || !cue.id) p.pause()
        if (cue.kind !== 'spotify' && sp.playing) await sdk?.pause()
        if (!cue.id || cancelled) return
        if (cue.kind === 'library') {
          if (p.currentId !== cue.id) {
            p.pause()
            p.setCurrentId(cue.id)
          } else {
            const loaded = p.playbackSample()
            if (loaded.id !== cue.id || !loaded.ready || p.loadFailed) return
            if (!cue.playing && (!loaded.paused || startingLibrary)) {
              startingLibrary = undefined
              p.pause()
            }
            const latencyDifference = loaded.outputLatency - (cue.outputLatency ?? 0)
            const audibleTarget = Math.max(0, Math.min(p.duration, target + (cue.playing ? latencyDifference : 0)))
            const drift = audibleTarget - loaded.position
            if (!await followMusicPosition(anchor, sourceKey, cue.seekVersion, loaded.position, audibleTarget, p.seek)) return
            if (cancelled) return
            if (align) nextCorrection = now + 2500
            let rate = 1
            if (!align && listening && !loaded.seeking && now >= nextCorrection && !loaded.ended) {
              if (Math.abs(drift) > (cue.playing ? 2 : 0.1) && (!cue.playing || loaded.playing)) {
                if (p.seek(audibleTarget)) nextCorrection = now + 3000
              } else if (loaded.playing && cue.playing && Math.abs(drift) > 0.06) {
                rate += Math.max(-0.03, Math.min(0.03, drift / 5))
              }
            }
            p.setFollowRate(rate)
            if (listening && cue.playing && loaded.paused && !startingLibrary && (!loaded.ended || align)) {
              // Keep receiving pause/seek cues while the browser waits for playable data.
              const request = {}
              startingLibrary = request
              void p.play().then(started => {
                if (cancelled || startingLibrary !== request) return
                const current = latest.current.music.cue
                if (current?.kind !== 'library' || !current.playing || current.id !== cue.id || current.seekVersion !== cue.seekVersion) return
                if (started === false) setListening(false)
                else if (started && align) p.seek(musicPosition(current, Date.now()) + latencyDifference, true)
              }).finally(() => { if (startingLibrary === request) startingLibrary = undefined })
            }
          }
        } else if (cue.kind === 'spotify' && sdk && sp.ready) {
          if (sp.uri !== cue.id) {
            if (cue.playing) await sdk.playUri(cue.id)
            else if (sp.playing) await sdk.pause()
          } else {
            const spotifyTarget = Math.min(target, sp.duration || Infinity)
            if (!await followMusicPosition(anchor, sourceKey, cue.seekVersion, spotifyPosition, spotifyTarget, sdk.seek)) {
              throw new Error('Spotify seek unavailable')
            }
            if (cancelled) return
            if (align) nextCorrection = now + 3000
            else if (sp.sampledAt && now - sp.sampledAt < 2000 && now >= nextCorrection && Math.abs(spotifyPosition - spotifyTarget) > 1.5) {
              nextCorrection = now + 5000
              if (!await sdk.seek(spotifyTarget)) throw new Error('Spotify seek unavailable')
            }
            if (cancelled || latest.current.music.cue !== cue) return
            if (cue.playing && !sp.playing) await sdk.resume()
            if (!cue.playing && sp.playing) await sdk.pause()
          }
        } else if (cue.kind === 'youtube' && !document.hidden && roomVideo?.getVideoData()?.video_id === cue.id) {
          const video = roomVideo
          if (video.getDuration() > 0) {
            const position = video.getCurrentTime()
            const videoTarget = Math.min(video.getDuration(), target)
            await followMusicPosition(anchor, sourceKey, cue.seekVersion, position, videoTarget, time => video.seekTo(time, true))
            if (align) nextCorrection = now + 3000
            else if (youtubeVisible.current && [1, 2].includes(video.getPlayerState()) && now >= nextCorrection && Math.abs(position - videoTarget) > 1.5) {
              nextCorrection = now + 5000
              video.seekTo(videoTarget, true)
            }
          }
          if (cancelled || video !== roomVideo) return
          const playerState = video.getPlayerState()
          if (cue.playing && (playerState !== 0 || align) && playerState !== 1 && playerState !== 3 && youtubeVisible.current) video.playVideo()
          if (!cue.playing && [1, 3].includes(playerState)) video.pauseVideo()
        }
        failures = 0
      } catch {
        if (!cancelled) {
          retryAt = Date.now() + Math.min(30_000, 1000 * 2 ** Math.min(failures++, 5))
          if (failures === 4) notify('Room audio is reconnecting.')
        }
      } finally { running = false }
    }
    syncNow.current = tick
    void tick()
    const timer = window.setInterval(() => void tick(), 350)
    const resume = () => { if (!document.hidden) void tick() }
    window.addEventListener('pageshow', resume)
    document.addEventListener('visibilitychange', resume)
    return () => { cancelled = true; latest.current.player.setFollowRate(1); syncNow.current = null; window.clearInterval(timer); window.removeEventListener('pageshow', resume); document.removeEventListener('visibilitychange', resume) }
  }, [host, listening, inviteTrack, music.session, notify])
  useEffect(() => { if (!host) void syncNow.current?.() }, [host, music.cue, player.activeId, player.metadataReady])
  useEffect(() => { if (host) void syncNow.current?.() }, [host, player.activeId, player.isPlaying, player.buffering])

  useEffect(() => {
    const dialog = listeningInvite.current
    if (showInvite && dialog && !dialog.open) dialog.showModal()
    if (!showInvite && dialog?.open) dialog.close()
  }, [showInvite])
  const needsSpotify = guestCue?.kind === 'spotify' && !spotifyPlayback.ready
  useEffect(() => {
    if (!requestedLibrary) return
    if (!listening || (guestCue?.kind === 'library' && guestCue.id === requestedLibrary)) {
      setRequestedLibrary(undefined)
      return
    }
    const timer = window.setTimeout(() => setRequestedLibrary(undefined), 12_000)
    return () => window.clearTimeout(timer)
  }, [requestedLibrary, listening, guestCue?.kind, guestCue?.id])
  const libraryLoadingId = requestedLibrary ?? (!player.loadFailed && (host || listening)
    ? player.currentId && (player.currentId !== player.activeId || player.buffering)
      ? player.currentId : undefined
    : undefined)
  const libraryLoading = Boolean(libraryLoadingId)
  const showLibraryPlayer = (host ? playbackSource === 'local'
    : (guestCue?.kind === 'library' && (guestCue.id === player.activeId || libraryLoading)) || Boolean(requestedLibrary)) &&
    (libraryLoading ? tracks.find(track => track.id === libraryLoadingId) ?? player.currentTrack : player.currentTrack)
  const showSpotifyPlayer = (host ? playbackSource === 'spotify' : guestCue?.kind === 'spotify') && spotifyPlayback.connected && spotifyPlayback.title
  const guestNext = canControlSound && guestCue ? () => requestTransport({ action: 'next' }) : undefined

  const dockedPlayer = mobilePlayerTarget !== undefined
  const menuTrack = tracks.find(track => track.id === shownTrackId)
  function queueTrack(track: Track, next = false) {
    request({ action: next ? 'play-next' : 'add', id: track.id, title: track.title, name })
    setMenuTrackId(null)
  }

  const youtubeTransport = roomYouTube && <RoomMusicPlayer key={youtubeView.title} label="YouTube transport" title={youtubeView.title || 'YouTube'}
    subtitle={youtubeView.artist || (youtubeView.title ? 'YouTube' : undefined)} position={youtubeView.position} duration={youtubeView.duration}
    formatTime={time} playing={youtubeView.playing} loading={youtubeLoading}
    onToggle={host ? () => {
      if (youtubeView.playing) roomVideo?.pauseVideo()
      else if (youtubeVisible.current) roomVideo?.playVideo()
    } : canControlSound ? () => requestTransport({ action: 'toggle' }) : undefined}
    onSeek={host ? seekProvider : canControlSound ? position => requestTransport({ action: 'seek', position }) : undefined}
    onNext={host ? () => roomVideo?.nextVideo?.() : guestNext}
    volume={!phoneStage || player.mediaVolumeSupported ? { level: youtubeVolume, change: setYouTubeVolume } : undefined}
    actions={<>
      {!dockedPlayer && <button type="button" className="icon-button" aria-expanded={youtubeExpanded}
        aria-label={youtubeExpanded ? 'Compact YouTube video' : 'Enlarge YouTube video'}
        title={youtubeExpanded ? 'Compact player' : 'Expand player'}
        onClick={() => setYouTubeExpanded(value => !value)}><Maximize2 size={16} /></button>}
      {host && <IconButton label="Close YouTube" onClick={() => setPlaybackSource('local')}><X size={17} /></IconButton>}
    </>} />

  const spotifyTransport = (showSpotifyPlayer || spotifyStarting) && <RoomMusicPlayer key={spotifyPlayback.uri} label="Spotify player" title={spotifyPlayback.title || 'Spotify'} subtitle={spotifyPlayback.artist}
    artwork={spotifyPlayback.artwork ? <ProgressiveImage className="music-player-art" src={spotifyPlayback.artwork} alt="" />
      : <span className="music-player-art"><Music2 size={20} aria-hidden="true" /></span>}
    position={spotifyPlayback.position} duration={spotifyPlayback.duration} formatTime={time}
    playing={spotifyPlayback.playing} loading={Boolean(spotifyStarting)} onToggle={host ? () => void spotifyController?.toggle() : canControlSound ? () => requestTransport({ action: 'toggle' }) : undefined}
    onSeek={host ? seekProvider : canControlSound ? position => requestTransport({ action: 'seek', position }) : undefined}
    beforePlay={host && <IconButton label="Previous track" onClick={() => void spotifyController?.previous()}><SkipBack size={17} fill="currentColor" /></IconButton>}
    onNext={host ? () => void spotifyController?.next() : guestNext}
    volume={!phoneStage || (player.mediaVolumeSupported && spotifyController) ? { level: spotifyPlayback.volume, change: value => void spotifyController?.setVolume(value) } : undefined} />

  const libraryTransport = showLibraryPlayer && <RoomMusicPlayer key={showLibraryPlayer.id} label="Library player" title={showLibraryPlayer.title} subtitle={showLibraryPlayer.artist}
    artwork={<Artwork track={showLibraryPlayer} className="music-player-art" />}
    position={player.currentTime} duration={player.duration} formatTime={time} playing={player.isPlaying} loading={libraryLoading}
    onToggle={host ? () => player.isPlaying ? player.pause() : void player.play() : canControlSound ? () => requestTransport({ action: 'toggle' }) : undefined}
    onSeek={host ? player.seek : canControlSound ? position => requestTransport({ action: 'seek', position }) : undefined}
    beforePlay={host && <>
      <IconButton label={player.shuffle ? 'Turn shuffle off' : 'Turn shuffle on'} active={player.shuffle}
        onClick={() => player.setShuffle(value => !value)}><Shuffle size={16} /></IconButton>
      <IconButton label="Previous track" onClick={player.previous}><SkipBack size={17} fill="currentColor" /></IconButton>
    </>}
    onNext={host ? () => { if (!advanceAux()) player.next() } : guestNext}
    afterPlay={host && <>
      <IconButton label={`Repeat: ${player.repeat}`} active={player.repeat !== 'off'} onClick={player.cycleRepeat}>
        {player.repeat === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
      </IconButton>
    </>}
    volume={!phoneStage || player.qualityReady || player.mediaVolumeSupported ? { level: player.volume, change: player.changeVolume } : undefined}
    />

  const guestTrack = phoneStage && guestCue?.kind === 'library' ? tracks.find(track => track.id === guestCue.id) : undefined
  const fallbackTransport = guestCue && (dockedPlayer || canControlSound) && <RoomMusicPlayer label="Room transport" title={guestTrack?.title ?? (guestCue.kind === 'youtube' ? 'YouTube' : guestCue.kind === 'spotify' ? 'Spotify' : 'Room track')}
    artwork={guestTrack && <Artwork track={guestTrack} className="music-player-art"/>} subtitle={guestTrack?.artist}
    position={phoneStage ? musicPosition(guestCue, Date.now()) : 0} duration={guestTrack?.duration ?? 0} formatTime={time} playing={guestCue.playing} loading={guestCue.kind === 'library' && libraryLoading}
    onToggle={canControlSound ? () => requestTransport({ action: 'toggle' }) : undefined} onNext={guestNext} />
  const currentTransport = youtubeTransport || spotifyTransport || libraryTransport || fallbackTransport
  const lyricTransport = lyricKind === 'youtube' ? youtubeTransport : lyricKind === 'spotify' ? spotifyTransport : libraryTransport

  const matchedLyrics = activeLyrics && lyricTransport && lyricTransport === currentTransport && activeLyrics.id === lyricTrackId &&
    (lyricKind !== 'library' || (activeLyrics.id === player.activeId && activeLyrics.id === (showLibraryPlayer && showLibraryPlayer.id))) ? activeLyrics : undefined
  const previewLines = useMemo(() => cinematic && matchedLyrics ? parseLrc(matchedLyrics.text) : [], [cinematic, matchedLyrics?.text])
  const dockTransport = currentTransport || (cinematic && <RoomMusicPlayer label="Playback dock" title="No track selected"
    position={0} duration={0} playing={false} formatTime={time} toggleDisabled onToggle={() => {}} />)

  function toneControl(control: typeof ENHANCER_CONTROLS[number]) {
    return <label key={control.key} className="enhancer-control">
      <span className="control-top"><span><strong>{control.label}</strong><small>{control.detail}</small></span>
        <b>{controlValue(control.key, enhancement[control.key], control.maxDb)}</b></span>
      <input type="range" min="0" max="100" step="1" value={enhancement[control.key]} aria-label={control.label}
        onDoubleClick={desktopStage ? () => changeEnhancement(control.key, 0) : undefined}
        onChange={event => changeEnhancement(control.key, Number(event.target.value))}
        style={{ '--progress': `${enhancement[control.key]}%` } as React.CSSProperties}/>
      <span className="control-scale"><span>OFF</span><span>MAX</span></span></label>
  }
  const destinations = <div className="room-music-destinations" role="group" aria-label="Music destinations and modes">
          <button type="button" aria-pressed={page === 'music' && !visualizerOpen} onClick={() => openPanel('music')}><ListMusic size={16} aria-hidden="true" /> Library</button>
          {!desktop && <button type="button" aria-pressed={page === 'hub-search' && !visualizerOpen} onClick={() => openPanel('hub-search')}><Search size={16} aria-hidden="true" /> Search</button>}
        </div>
  const uploadControl = 'webkitdirectory' in HTMLInputElement.prototype ? <RoomMenu className="library-upload-menu" label={importing ? 'Importing…' : 'Upload music'}
                triggerClassName="button-primary library-upload" disabled={importing} content={close => <>
                  <button type="button" disabled={importing} onClick={() => { close(); fileInputRef.current?.click() }}>
                    <Upload size={16} aria-hidden="true" /> Choose songs
                  </button>
                  <button type="button" disabled={importing} onClick={() => { close(); folderInputRef.current?.click() }}>
                    <FolderOpen size={16} aria-hidden="true" /> Choose folder
                  </button>
                </>}>
                {cinematic ? <Plus size={16} /> : <Upload size={16} />}<span>{importing ? 'Importing…' : cinematic ? 'Upload' : 'Upload music'}</span>
              </RoomMenu> : <button type="button" className="button-primary library-upload" aria-label={importing ? 'Importing…' : 'Upload music'}
                title="Upload music" onClick={() => fileInputRef.current?.click()} disabled={importing}>
                {cinematic ? <Plus size={16} /> : <Upload size={16} />}<span>{importing ? 'Importing…' : cinematic ? 'Upload' : 'Upload music'}</span>
              </button>
  const lyricPreferences = host && <section className="room-lyrics-settings" aria-label="Lyrics settings">
          <h3>Lyrics</h3>
          <label className="room-auto-lyrics">
            <input type="checkbox" checked={autoLyrics} onChange={event => {
              setAutoLyrics(event.target.checked)
              if (cinematic) void writeSetting('desktopAutoLyrics', event.target.checked).catch(() => {})
            }} /> Find lyrics automatically
          </label>
          {lyricsCue?.id && lyricKind && <label className="room-lyrics-upload">
            <Upload size={15} aria-hidden="true" /> Add timed lyrics (.lrc)
            <input className="sr-only" type="file" accept=".lrc" onChange={async event => {
              const file = event.target.files?.[0]
              const { id } = lyricsCue
              event.target.value = ''
              if (!file || !id) return
              if (file.size > 6000) { notify('Choose an LRC file under 6 KB.'); return }
              try {
                const text = await file.text()
                if (!/\[\d+:\d{2}/.test(text) || new TextEncoder().encode(JSON.stringify(text)).length > 6000) {
                  notify('Choose a timestamped LRC file under 6 KB.')
                  return
                }
                shareLyrics({ id, kind: lyricKind, text })
              } catch { notify('Could not read the lyrics file.') }
            }} />
          </label>}
          {lyricsLookup && <small className="room-lyrics-status" role="status">{lyricsLookup}</small>}
        </section>
  const upcoming = ranked(aux)
  const activeLibraryId = showLibraryPlayer ? showLibraryPlayer.id : guestTrack?.id
  const activeLibraryPlaying = showLibraryPlayer ? player.isPlaying : Boolean(guestTrack && guestCue?.playing)

  const settingsSheet = useRef<HTMLDialogElement>(null)
  function openSettings() {
    if (phoneStage && settingsSheet.current) settingsSheet.current.showModal()
    else openPanel(settingsPage && !visualizerOpen ? 'music' : 'settings')
  }
  const preferences = <><div className="page-heading"><div><span className="section-overline">YOUR PREFERENCES</span><h1>Settings<span className="heading-period">.</span></h1><p>Display and accessibility preferences for this browser.</p></div></div><div className="settings-grid">{desktop && lyricPreferences}<section className="settings-card"><div className="settings-card-heading"><div className="settings-icon"><Settings2 size={20} /></div><div><h2>{desktop ? 'Display & accessibility' : 'Experience'}</h2><p>Display preferences for this browser.</p></div></div><label className="setting-row"><span><strong>Reduce interface motion</strong><small>Minimize decorative transitions and animations.</small></span><input type="checkbox" checked={reducedMotion} onChange={toggleMotion} /><span className="toggle" /></label><label className="setting-row"><span><strong>Show available quality data</strong><small>Show file format and sample rate in track menus.</small></span><input type="checkbox" checked={showQuality} onChange={toggleQuality} /><span className="toggle" /></label></section></div><div className="limitations-card"><CircleHelp size={21} /><div><strong>About browser audio</strong><p>Playback formats and output resolution depend on your browser, operating system, and audio device. Synq Music does not claim bit-perfect or native high-resolution output. Sample rate and bit depth appear only when file metadata provides them.</p></div></div></>
  return <div data-studio-page={cinematic ? page : undefined} data-visualizer={visualizerOpen} data-sleeve={!desktopStage && !dockedPlayer && !visualizerOpen || undefined} className={`music-controls ${reducedMotion ? 'reduced-motion' : ''} ${tracks.length ? '' : 'no-tracks'}`} onDragOver={event => { if (page === 'music' && event.dataTransfer.types.includes('Files')) event.preventDefault() }} onDrop={event => { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); if (page === 'music') void importDrop(event.dataTransfer) } }}>
    <input ref={fileInputRef} hidden type="file" accept="audio/*,.flac,.m4a,.aac,.aif,.aiff,.opus" multiple onChange={event => { if (event.target.files) void importFiles(event.target.files); event.target.value = '' }} />
    <input ref={folderInputRef} hidden type="file" multiple {...{ webkitdirectory: '' }}
      onChange={event => { if (event.target.files) void importFiles(event.target.files); event.target.value = '' }} />
    <div className="main-area">
      {queueTarget && createPortal(<section className="music-queue-form" aria-label="Queue controls">
        <header className="dj-queue-heading">
          <span><Disc3 size={19} aria-hidden="true" /></span>
          <div><h3>Music queue</h3><p>{aux.tracks.length} {aux.tracks.length === 1 ? 'track' : 'tracks'} queued</p></div>
        </header>
        {tracks.length > 0 && <div className="dj-queue-add"><select aria-label="Choose a shared track" value={pick} onChange={e => setPick(e.target.value)}><option value="">Choose a track</option>
          {tracks.map(t => <option key={t.id} value={t.id}>{t.title} · {t.artist}</option>)}</select>
        <button disabled={!pick || aux.tracks.length >= 20 || aux.tracks.some(t => t.id === pick)} onClick={() => {
          const t = tracks.find(t => t.id === pick)
          if (t) { request({ action: 'add', id: t.id, title: t.title, name }); setPick('') }
        }}><Plus size={16} aria-hidden="true" /> Add to queue</button></div>}
        {canControlSound && nextPick && <button type="button" onClick={host ? () => advanceAux() : () => requestTransport({ action: 'next' })}><SkipForward size={16} aria-hidden="true" /> Play next</button>}
        {music.cue?.id && nextPick && <button type="button" aria-pressed={Boolean(skip?.voters.includes(userId))}
          onClick={() => request({ action: 'skip', id: music.cue?.id, voted: !skip?.voters.includes(userId) })}>
          Vote to skip · {skipVotes}/{skipQuorum}
        </button>}
        {host && <details className="dj-queue-settings"><summary>Queue settings</summary><div>
          <label><input type="checkbox" checked={aux.rotate} onChange={() => request({ action: 'rotate' })} /> Rotate DJs</label>
          <label><input type="checkbox" checked={Boolean(aux.crossfade)} onChange={() => request({ action: 'crossfade' })} /> Crossfade library tracks</label>
        </div></details>}
      </section>, queueTarget)}
      {!cinematic && <nav className="room-music-tools" aria-label="Listen together navigation">
        {destinations}
      </nav>}
      {controlsTarget && createPortal(
        <div className="room-music-actions" role="group" aria-label="Listening controls">
          {desktopStage && <div className="listen-console-intro">
            {destinations}
            <small><i/> {desktopStage.connected ? `${activeVoters.length} in room` : 'Connecting to room…'}
              {desktopStage.controller && <> · {desktopStage.controller} controlling playback</>}</small>
          </div>}
          {!showInvite && (guestCue || (!host && listening)) && <button type="button" className="room-music-icon"
            aria-label={listening ? 'Leave listening session' : 'Join listening session'} title={listening ? 'Leave listening session' : 'Join listening session'}
            aria-pressed={listening} onClick={listening ? leaveListening : joinListening}><Headphones size={17} aria-hidden="true" /></button>}
          <button type="button" aria-label="Sound" title="Sound" data-processing={phoneStage && (equalizer.enabled || ENHANCER_CONTROLS.some(({key}) => enhancement[key] > 0)) || undefined} aria-pressed={soundPage && !visualizerOpen} onClick={toggleStudio}>
            {desktopStage && <span className="listen-profile">Sound · {activePreset}</span>}{phoneStage ? <SlidersVertical size={17}/> : <Volume2 className="listen-sound-icon" size={15} aria-hidden="true" />}{!phoneStage && <span className="listen-meter"><ListeningWave analyser={player.analyser} playing={roomSignalLive} reducedMotion={reducedMotion} /></span>}
          </button>
          <button type="button" className="room-music-icon" aria-label={visualizerOpen ? 'Close visualizer' : 'Open visualizer'}
            title={visualizerOpen ? 'Close visualizer' : 'Open visualizer'} aria-pressed={visualizerOpen}
            onClick={() => setVisualizerOpen(!visualizerOpen)}>
            <AudioLines size={18} aria-hidden="true" />
          </button>
          <button type="button" className="room-music-icon" aria-label="Music settings" title="Music settings"
            aria-pressed={settingsPage && !visualizerOpen} onClick={openSettings}>
            <Settings size={18} aria-hidden="true" />
          </button>
          {cinematic && <div className="listen-console-upload">{uploadControl}</div>}
        </div>, controlsTarget)}
      {!cinematic && (player.isPlaying || (roomYouTube && youtubeView.playing)) && <section className="room-music-captions" aria-label="Playback visualizer">
        {(player.isPlaying || (roomYouTube && youtubeView.playing)) && <div className="room-listening-visual" aria-hidden="true">
          <div className="room-vinyl"><Disc3 size={30} /></div>
          {roomSignalLive && <AudioVisualizer analyser={player.analyser} playing mode={mode} />}
        </div>}
      </section>}
      {phoneStage && <dialog ref={settingsSheet} className="phone-music-settings" aria-label="Music settings">
        <button autoFocus onClick={() => settingsSheet.current?.close()}>Done</button>
        {preferences}
        {lyricPreferences}
        <button onClick={() => { settingsSheet.current?.close(); openPanel('connections') }}>Connections</button>
      </dialog>}
      {phoneStage && (visualizerOpen || page !== 'music') && <header className="phone-studio-header">
        <button onClick={() => openPanel('music')}><ArrowLeft size={16}/>Library</button>
        <h2>{visualizerOpen ? 'Visualizer' : soundPage ? 'Sound studio' : settingsPage ? 'Music settings' : 'Music search'}</h2>
        {visualizerOpen && <><button aria-label="Sound studio" onClick={toggleStudio}><SlidersVertical size={17}/></button><button aria-label="Music settings" onClick={openSettings}><Settings size={17}/></button></>}
      </header>}
      {visualizerOpen && <section className="room-visualizer" aria-label="Room visualizer">
        <div className="visualizer-toolbar">
          {desktop && <h2>Visualizer</h2>}
          <span hidden={Boolean(phoneStage)}>{roomSignalLive ? 'Live room audio' : cinematic && currentTransport && !currentTransport.props.playing ? 'Paused' : 'Room visualizer'}</span>
          <div className="mode-switcher" role="group" aria-label="Shared visualizer view">
            {visualModes.map(view => <button key={view} type="button" aria-pressed={mode === view} className={mode === view ? 'active' : ''}
              disabled={!canControlSound} onClick={() => updateSound(current => ({ ...(current ?? defaultSound), visualizer: view }))}>
              {visualizerLabels[view]}
            </button>)}
          </div>
        </div>
        <div className="visualizer-stage">
          {phoneStage ? <>
            <PhoneVisualizer mode={mode} reduced={reducedMotion} playing={Boolean(mobileStageVisible && currentTransport && currentTransport.props.playing)} analyser={roomSignalLive ? player.analyser : null}/>
            {currentTransport ? <p className="phone-signal-caption"><i/>{currentTransport.props.playing ? 'LIVE AUDIO' : 'Paused'} · <strong>{currentTransport.props.title}</strong></p>
              : <button className="phone-signal-caption" onClick={() => openPanel('music')}>Ready · Choose a track in Library</button>}
          </> : music.cue?.kind === 'youtube' || music.cue?.kind === 'spotify'
            ? <div className="room-provider-visual"><Disc3 size={42} aria-hidden="true" />
              <p>Audio-reactive views are available for shared library tracks.</p></div>
            : <><AudioVisualizer cinematic={cinematic} analyser={roomSignalLive ? player.analyser : null} playing={roomSignalLive && (!phoneStage || mobileStageVisible)} mode={mode} reducedMotion={reducedMotion} />
              {!roomSignalLive && <p className="visualizer-idle">{!host && !listening ? 'Join the session to see the live signal.' : cinematic && currentTransport && !currentTransport.props.playing ? 'Playback paused.' : 'Waiting for a library track.'}</p>}</>}
        </div>
      </section>}
      <div ref={scrollPane} className="page-scroll" hidden={visualizerOpen} onScroll={event => {
        if (cinematic && !visualizerOpen) scrollPositions.current.set(scrollKey, event.currentTarget.scrollTop)
      }}>
        {desktop && settingsPage && <header className="listen-studio-title"><h2>Music <em>settings.</em></h2></header>}
        {settingsPage && <div className="music-settings-tabs room-tabs" role="group" aria-label="Music settings">
          <button type="button" aria-pressed={page === 'settings'} onClick={() => setPage('settings')}>Preferences</button>
          <button type="button" aria-pressed={page === 'connections'} onClick={() => setPage('connections')}>Connections</button>
        </div>}
        {!desktop && page === 'settings' && lyricPreferences}
        {soundPage && <>
          {desktopStage && <header className="listen-studio-title"><h2>Sound <em>studio.</em></h2><span>{activePreset} · {canControlSound ? 'Room mix' : 'Listening only'}</span></header>}
          <div className="room-sound-tabs room-tabs" role="tablist" aria-label="Room sound" onKeyDown={event => {
            const current = soundTabs.findIndex(tab => tab.id === soundTab)
            const target = event.key === 'ArrowRight' ? (current + 1) % soundTabs.length
              : event.key === 'ArrowLeft' ? (current - 1 + soundTabs.length) % soundTabs.length
              : event.key === 'Home' ? 0 : event.key === 'End' ? soundTabs.length - 1 : -1
            const next = soundTabs[target]
            if (!next) return
            event.preventDefault()
            setSoundTab(next.id)
            event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[target]?.focus()
          }}>
            {soundTabs.map(({ id, label }) => <button key={id} type="button" role="tab"
              id={`${soundTabsId}-${id}`} aria-controls={`${soundTabsId}-${id}-panel`}
              aria-selected={soundTab === id} tabIndex={soundTab === id ? 0 : -1} onClick={() => setSoundTab(id)}>
              {label}
            </button>)}
          </div>
        </>}
        {page === 'music' && unfinished.length > 0 && <section className="hub-section"><h2>Your unfinished uploads</h2>
          {unfinished.map(item => <div className="hub-detail-actions" key={item.id}><span>{item.title}</span>
            <button type="button" onClick={() => void deleteTrack(item.id)}>Remove files</button></div>)}
        </section>}
        {page === 'music' && <div className="listen-library">
          <header className="library-header" aria-busy={libraryRefreshing}>
            <h3>{selectedPlaylist?.name || 'Music Library'}</h3>
            <div className="library-actions">
              <button type="button" className="icon-button library-refresh" aria-label="Refresh music library" title="Refresh music library"
                disabled={libraryRefreshing} onClick={() => void refreshLibrary(true)}><RefreshCw size={16} aria-hidden="true" /></button>
              {selectedPlaylist && <IconButton label="Rename playlist" onClick={() => openRenamePlaylist(selectedPlaylist)}><Pencil size={16} /></IconButton>}
              {selectedPlaylist && <IconButton label="Delete playlist" onClick={() => void deletePlaylist()}><Trash2 size={16} /></IconButton>}
              {!cinematic && uploadControl}
            </div>
          </header>
          <div className="library-toolbar">
            <div className="library-tabs" role="group" aria-label="Playlists">
              <button type="button" aria-pressed={selectedPlaylistId === 'all'} onClick={() => setSelectedPlaylistId('all')}>All tracks</button>
              {!cinematic && <button type="button" className="listen-search-pill" onClick={() => openPanel('hub-search')}>Search</button>}
              {playlists.map(list => <button type="button" key={list.id} aria-pressed={selectedPlaylistId === list.id}
                onClick={() => setSelectedPlaylistId(list.id)}>{list.name}</button>)}
              <button type="button" className="add-tab" aria-label="Create playlist" title="Create playlist" onClick={openCreatePlaylist}><Plus size={17} /></button>
            </div>
            <label className="search-box"><Search size={16} aria-hidden="true" />
              <input ref={librarySearch} type="search" value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => {
                if (cinematic && event.key === 'Enter' && !event.nativeEvent.isComposing && search.trim()) {
                  event.preventDefault()
                  librarySubmit.current?.(search.trim())
                  if (phoneStage) event.currentTarget.blur()
                }
              }} enterKeyHint="search" placeholder={cinematic ? 'Search YouTube, paste a link, or filter library…' : 'Filter library'} aria-label={cinematic ? 'Filter library or press Enter to search music' : 'Filter library'} />
            </label>
          </div>
          {phoneStage && <div className="phone-search-results" ref={setLibraryResultsTarget}/>}
          {desktopStage && upcoming.length > 0 && <div className="listen-up-next" aria-label="Up next in room"><small>Up next in room</small>
            {upcoming.slice(0, 5).map((item, index) => <span key={item.id} title={item.title + ' · ' + item.name}>
              <b>{String(index + 1).padStart(2, '0')}</b>{item.title} · {item.name}</span>)}
          </div>}
          {phoneStage && !libraryReady && !visibleTracks.length && <div className="phone-library-loading" aria-hidden="true">
            {Array.from({ length: 5 }, (_, index) => <i key={index}/>)}
          </div>}
          {visibleTracks.length ? <ul className="track-table" aria-label="Tracks">
            {visibleTracks.map((track, index) => {
              const active = (cinematic ? activeLibraryId : player.activeId) === track.id
              const queued = cinematic && aux.tracks.find(item => item.id === track.id)
              return <li className={`track-row ${active ? 'playing' : ''}`} key={track.id}>
              <button type="button" className="track-identity" aria-label={`${libraryLoadingId === track.id ? 'Loading' : 'Play'} ${track.title}`}
                aria-busy={libraryLoadingId === track.id} onClick={() => onPlayLocal(track.id)}>
                {cinematic && <span className="listen-index">{String(index + 1).padStart(2, '0')}</span>}
                <span className="track-cover" aria-hidden="true">
                  <Artwork track={track} lazy={cinematic} className="track-art" />
                  <span className="track-cover-action">
                    {libraryLoadingId === track.id ? <LoadingAudioIcon size={17} /> : player.activeId === track.id && player.isPlaying ? <AudioLines size={17} /> : <Play size={16} fill="currentColor" />}
                  </span>
                </span>
                <span className="track-copy"><strong title={track.title}>{track.title}</strong><small>{track.artist}</small></span>
              </button>
              {cinematic && <div className="listen-row-status">{active ? <span data-playing={activeLibraryPlaying || undefined}>{libraryLoadingId === track.id ? 'Loading…' :
                  phoneStage && activeLibraryPlaying && roomSignalLive ? <span className="phone-row-wave" role="img" aria-label="Playing"><ListeningWave bars={5} analyser={player.analyser} playing={mobileStageVisible} reducedMotion={reducedMotion}/></span> :
                  activeLibraryPlaying ? 'Playing' : 'Paused'}</span>
                : queued ? <span title={queued.name}>{phoneStage ? 'Queued' : 'Queued · ' + queued.name}</span>
                : <button type="button" disabled={aux.tracks.length >= 20} aria-label={`Queue ${track.title}`} onClick={() => queueTrack(track)}>{phoneStage ? <ListPlus size={15}/> : <Plus size={13}/>} <span>Queue</span></button>}</div>}
              <span className="track-time">{time(track.duration)}</span>
              <div className="track-menu-wrap"><button type="button" className="icon-button"
                aria-label={`More options for ${track.title}`} aria-haspopup="dialog" onClick={event => { trackMenuTrigger.current = event.currentTarget; setMenuTrackId(track.id) }}>
                <MoreHorizontal size={19} aria-hidden="true" />
              </button></div></li>})}
          </ul> : libraryReady && !libraryFailed && <div className="library-empty">
            <Music2 size={22} aria-hidden="true" />
            <h3>{search ? 'No matching tracks' : selectedPlaylist ? 'This playlist is empty' : phoneStage ? 'Set the mood for tonight.' : 'No tracks yet'}</h3>
            {phoneStage && !search && !selectedPlaylist && <><p>Upload tracks or search YouTube to listen together.</p>
              <div className="phone-library-start"><button type="button" disabled={importing} onClick={() => fileInputRef.current?.click()}><Plus size={16}/>Upload music</button>
                <button type="button" onClick={() => librarySearch.current?.focus()}>Search tracks</button></div></>}
            {selectedPlaylist && !search && <p>Add tracks from the library using a song’s menu.</p>}
            {search && <button type="button" className="button-ghost" onClick={() => setSearch('')}>Clear filter</button>}
            {!tracks.length && !search && <button type="button" className="button-ghost" onClick={() => setPage('connections')}>Connect a service</button>}
          </div>}
        </div>}

        {page === 'music' && libraryFailed && <p className="notice" role="status">The shared library could not be loaded. {phoneStage && <button disabled={libraryRefreshing} onClick={() => void refreshLibrary(true)}>Retry</button>}</p>}
        <UniversalHub libraryResultsTarget={libraryResultsTarget} libraryQuery={search} librarySubmit={cinematic ? librarySubmit : undefined} roomId={roomId} loadingLibraryId={libraryLoadingId} loadingSpotifyId={spotifyStarting}
          loadingYouTubeId={youtubeLoading && roomYouTube ? (host ? youtubeSelection?.video ?? youtubeSelection?.playlist : guestYouTube) : undefined} view={cinematic && page === 'music' ? 'library-results' : page === 'hub-search' || page === 'connections' || page === 'track-detail' ? page : null} tracks={tracks} playlists={playlists} onNavigate={setPage} onPlayLocal={onPlayLocal} onPlaySpotify={onPlaySpotify} onYouTubeStart={onYouTubeStart} onConnectProvider={onConnectProvider} onOpenLocalPlaylist={id => { setSelectedPlaylistId(id); setPage('music') }} />
        <ConnectedMusicPage host={host} ducking={ducking} requestSpotifyTrack={onPlaySpotify} active={page === 'connections'} requestedProvider={requestedProvider} onSpotifyStart={onSpotifyStart} onSpotifyPlayback={onSpotifyPlayback} onSpotifyController={onSpotifyController} />

        {soundPage && <section className="room-sound-section" role="tabpanel"
          id={`${soundTabsId}-enhancer-panel`} aria-labelledby={`${soundTabsId}-enhancer`} hidden={soundTab !== 'enhancer'} tabIndex={0}><fieldset className="room-sound-panel" disabled={!canControlSound}>
          {player.qualityError && <div className="quality-error"><CircleHelp size={18} />Sound processing is unavailable in this browser.</div>}
          <div className="presets-panel"><div className="presets-heading"><div><span className="section-overline">QUICK START</span><h3>Sound profiles</h3></div><button type="button" className="text-link" onClick={() => choosePreset('Studio Reference')}>Reset to flat <X size={15} /></button></div><div className="preset-list">{Object.keys(ENHANCER_PRESETS).map(name => <button type="button" key={name} className={activePreset === name ? 'active' : ''} disabled={player.qualityError} onClick={() => choosePreset(name)}>{name}</button>)}</div></div>
          <div className="enhancer-controls-heading"><h3>Room mix</h3></div>
          {desktopStage ? <div className="listen-mix-rack">
            <fieldset className="listen-tone-bank" disabled={player.qualityError}><legend>Tonal balance</legend>{ENHANCER_CONTROLS.filter(control => control.maxDb).map(toneControl)}</fieldset>
            <fieldset className="listen-imaging-bank" disabled={player.qualityError}><legend>Imaging &amp; dynamics</legend>{ENHANCER_CONTROLS.filter(control => !control.maxDb).map(toneControl)}</fieldset>
          </div> : <fieldset className="enhancer-control-grid" disabled={player.qualityError}>{ENHANCER_CONTROLS.map(toneControl)}</fieldset>}
          <div className="enhancer-bar"><h3>Compare audio</h3><div className="compare-toggle" role="group" aria-label="Compare original and processed audio"><button type="button" className={comparisonBlend === 0 ? 'active' : ''} aria-pressed={comparisonBlend === 0} onClick={() => compare('original')}>A · Original</button><button type="button" className={comparisonBlend === 100 ? 'active' : ''} disabled={player.qualityError} aria-pressed={comparisonBlend === 100} onClick={() => compare('processed')}>B · Processed</button></div></div>
          {player.isPlaying && <DualSpectrum original={player.originalAnalyser} processed={player.processedAnalyser} playing={soundTab === 'enhancer' && player.isPlaying} hasChanges={hasProcessing(enhancement) || eqHasChanges(equalizer)} />}
          <div className="blend-control"><span>ORIGINAL</span><input type="range" aria-label="Original to processed blend" min="0" max="100" step="1" value={comparisonBlend} disabled={player.qualityError} onChange={event => blendComparison(Number(event.target.value))} style={{ '--progress': `${comparisonBlend}%` } as React.CSSProperties} /><span>PROCESSED · {comparisonBlend}%</span></div>
          {player.isPlaying && <OutputMeter analyser={player.analyser} playing={soundTab === 'enhancer'} />}
          {player.currentTrack && <div className="quality-details"><div><span className="quality-details-icon"><Headphones size={21} /></span><span><strong>File metadata</strong><small>{player.currentTrack ? `${player.currentTrack.format}${player.currentTrack.sampleRate ? ` · ${(player.currentTrack.sampleRate / 1000).toFixed(1)} kHz` : ''}${player.currentTrack.bitDepth ? ` · ${player.currentTrack.bitDepth} bit` : ''}` : 'Select a track to inspect its metadata'}</small></span></div><div><span className="quality-details-icon"><Activity size={21} /></span><span><strong>Audio context</strong><small>{player.contextSampleRate ? `${(player.contextSampleRate / 1000).toFixed(1)} kHz · browser output path` : 'Starts with playback'}</small></span></div><div><span className="quality-details-icon"><Waves size={21} /></span><span><strong>Headroom & ceiling</strong><small>{(hasProcessing(enhancement) || eqHasChanges(equalizer)) ? `−${headroomDb(enhancement, equalizer).toFixed(1)} dB pre-gain · −1 dBFS sample ceiling` : 'Original signal bypassed'}</small></span></div></div>}
          {player.currentTrack?.sampleRate && player.contextSampleRate && player.currentTrack.sampleRate !== player.contextSampleRate && <div className="rate-note"><CircleHelp size={17} />Source metadata reports {(player.currentTrack.sampleRate / 1000).toFixed(1)} kHz while the browser audio context runs at {(player.contextSampleRate / 1000).toFixed(1)} kHz. The browser or device may resample.</div>}
        </fieldset></section>}

        {soundPage && <section className="room-sound-section" role="tabpanel"
          id={`${soundTabsId}-equalizer-panel`} aria-labelledby={`${soundTabsId}-equalizer`} hidden={soundTab !== 'equalizer'} tabIndex={0}><fieldset className="room-sound-panel" disabled={!canControlSound}><EqualizerPage mobileSheet={Boolean(phoneStage)} settings={equalizer} preset={eqPreset} profiles={eqProfiles} onChange={changeEqualizer} onChoosePreset={chooseEqPreset} onToggle={toggleEqualizer} onSaveProfile={saveEqProfile} onLoadProfile={profile => changeEqualizer(profile.settings)} onDeleteProfile={deleteEqProfile} comparisonBlend={comparisonBlend} onCompare={compare} onBlend={blendComparison} originalAnalyser={player.originalAnalyser} processedAnalyser={player.processedAnalyser} outputAnalyser={player.analyser} playing={soundTab === 'equalizer' && player.isPlaying} qualityError={player.qualityError} /></fieldset></section>}

        {page === 'settings' && preferences}

        {soundPage && <section className="room-sound-section" role="tabpanel"
          id={`${soundTabsId}-spatial-panel`} aria-labelledby={`${soundTabsId}-spatial`} hidden={soundTab !== 'spatial'} tabIndex={0}><fieldset className="room-sound-panel" disabled={!canControlSound}><SpatialStudio settings={spatial} onChange={changeSpatial} angle={player.spatialAngle} available={player.spatialAvailable} playing={soundTab === 'spatial' && player.isPlaying} analyser={player.analyser} originalAnalyser={player.originalAnalyser} /></fieldset></section>}
      </div>
    </div>

    {!currentTransport && !cinematic && !dockedPlayer && <div className="listen-idle"><ProgressiveImage src="/cinema/record-deck.webp" alt="" /><p>Choose a track to listen together.</p></div>}
    {dockTransport && <MobileMusicPlayer phone={Boolean(phoneStage)} desktopSession={listeningStage ? {
      studioOpen: soundPage && !visualizerOpen, toggleStudio,
      empty: !currentTransport,
      lockedAction: phoneStage && !canControlSound ? () => notify(phoneStage.controller ? phoneStage.controller + ' is controlling playback.' : 'Playback is controlled by the room host.') : undefined,
      presence: listeningStage.connected ? `${activeVoters.length} in room` : 'Connecting to room…',
      nextTitle: nextPick?.title, playNext: canControlSound && nextPick ? (host ? () => { advanceAux() } : guestNext) : undefined,
      preview: lyricFrame(previewLines, dockTransport.props.position).preview,
      navigate: destination => destination === 'visualizer' ? setVisualizerOpen(true) : openPanel(destination),
    } : undefined} target={mobilePlayerTarget} player={dockTransport} docked={dockedPlayer}
      mobileStageVisible={mobileStageVisible} openStage={openMusicStage}
      provider={roomYouTube && <section ref={youtubePlayer} className="room-youtube" data-expanded={youtubeExpanded} aria-label="YouTube room player">
        <YouTubeEmbed ducking={ducking} userVolume={youtubeVolume} video={host ? youtubeSelection?.video : guestYouTube} playlist={host ? youtubeSelection?.playlist : undefined}
          autoPlay={false} onLoadingChange={setYouTubeLoading} onPlaying={track => {
            if (host) void recordPlayedYouTube({ id: track.video_id, title: track.title, artist: track.author }).catch(() => {})
          }} />
      </section>}
      sleeveVisual={<ListeningWave analyser={player.analyser} playing={roomSignalLive && (!phoneStage || mobileStageVisible)} reducedMotion={reducedMotion} />}
      visual={currentTransport === libraryTransport && <AudioVisualizer analyser={roomSignalLive ? player.analyser : null}
        playing={roomSignalLive && (!phoneStage || mobileStageVisible)} mode={mode} reducedMotion={reducedMotion} />}
      lyrics={phoneStage && !matchedLyrics && lyricsLookup.startsWith('Looking') ? <div className="listen-interlude" role="status"><LoadingAudioIcon/><p>{lyricsLookup}</p></div> : matchedLyrics && currentTransport && <Lyrics key={matchedLyrics.id} immersive={cinematic} text={matchedLyrics.text}
          onSeek={currentTransport.props.onSeek} position={currentTransport.props.position}
          playing={currentTransport.props.playing} reducedMotion={reducedMotion} />} />}


    <dialog ref={listeningInvite} className="invite-dialog room-listen-invite" aria-labelledby={listeningInviteTitle}
      aria-describedby={needsSpotify ? `${listeningInviteTitle}-description` : undefined} onClick={dismissDialogBackdrop}
      onCancel={event => { event.preventDefault(); setDismissedInvite(music.session) }}>
      <header>
        <span><Headphones size={22} aria-hidden="true" /></span>
        <h2 id={listeningInviteTitle}>Join the listening session?</h2>
      </header>
      {needsSpotify && <p id={`${listeningInviteTitle}-description`}>Spotify Premium is needed for this track.</p>}
      <div className="room-listen-invite-actions">
        <button className="button button-outline" type="button" data-tv-back onClick={() => setDismissedInvite(music.session)}>Later</button>
        <button className="button button-primary" type="button" onClick={needsSpotify ? () => {
          setDismissedInvite(music.session)
          openPanel('connections')
        } : joinListening}>{needsSpotify ? 'Connect Spotify' : 'Join session'}</button>
      </div>
    </dialog>

    <dialog ref={trackMenu} className="library-track-menu" aria-label="Track options" onClick={dismissDialogBackdrop} onClose={event => { if (!event.currentTarget.open) setMenuTrackId(null) }}>
      {menuTrack && <>
        <header><strong>{menuTrack.title}</strong><IconButton label="Close track options" onClick={() => setMenuTrackId(null)}><X size={18} /></IconButton></header>
        {showQuality && <p>{menuTrack.format}{menuTrack.sampleRate ? ` · ${menuTrack.sampleRate / 1000} kHz` : ''}</p>}
        <button type="button" disabled={aux.tracks.length >= 20 || aux.tracks.some(track => track.id === menuTrack.id)}
          onClick={() => queueTrack(menuTrack)}><ListMusic size={17} /> Add to queue</button>
        {host && <button type="button" disabled={aux.next === menuTrack.id || (aux.tracks.length >= 20 && !aux.tracks.some(track => track.id === menuTrack.id))}
          onClick={() => queueTrack(menuTrack, true)}><SkipForward size={17} /> Play next</button>}
        {playlists.length > 0 && <p>Add to playlist</p>}
        {playlists.map(list => <button key={list.id} type="button" disabled={list.trackIds.includes(menuTrack.id)}
          onClick={() => void addToPlaylist(list, menuTrack.id)}><Plus size={16} />{list.name}</button>)}
        <button type="button" onClick={() => { setMenuTrackId(null); openCreatePlaylist() }}><Plus size={16} /> New playlist</button>
        {selectedPlaylist && <>
          <button type="button" disabled={selectedPlaylist.trackIds.indexOf(menuTrack.id) <= 0} onClick={() => void moveInPlaylist(menuTrack.id, -1)}><ArrowUp size={16} /> Move earlier</button>
          <button type="button" disabled={selectedPlaylist.trackIds.indexOf(menuTrack.id) >= selectedPlaylist.trackIds.length - 1} onClick={() => void moveInPlaylist(menuTrack.id, 1)}><ArrowDown size={16} /> Move later</button>
          <button type="button" onClick={() => void removeFromPlaylist(menuTrack.id)}><X size={16} /> Remove from playlist</button>
        </>}
        {menuTrack.ownerId === cloudAccount()?.id && <button type="button" className="danger" onClick={() => void deleteTrack(menuTrack.id)}><Trash2 size={16} /> Delete shared upload</button>}
      </>}
    </dialog>

    {confirmation}
    <div className="music-feedback">
      {cinematic && importing && <p role="status"><LoadingAudioIcon size={14}/>{importProgress || 'Preparing upload…'}</p>}
      {(host || listening) && player.loadFailed && <p role="alert">
        Could not load audio. <button type="button" onClick={player.retryLoad}>Retry audio</button>
      </p>}
      {displayedToast && <p role="status" ref={toastElement} data-present={Boolean(toast)} inert={!toast}>{displayedToast}<button type="button" aria-label="Dismiss message" onClick={() => setToast('')}><X size={15}/></button></p>}
    </div>
    <AnimatePresence>{showPlaylistDialog && <DialogFrame mobileSheet={Boolean(phoneStage)} label={editingPlaylist ? 'Rename playlist' : 'Create a playlist'} close={() => setShowPlaylistDialog(false)}><form className="modal" onSubmit={event => { event.preventDefault(); void addPlaylist() }}><div className="modal-head"><div className="modal-icon"><ListMusic size={21} /></div><IconButton label="Close" onClick={() => setShowPlaylistDialog(false)}><X size={19} /></IconButton></div><h2>{editingPlaylist ? "Rename playlist" : "Create a playlist"}</h2><p>{editingPlaylist ? "Choose a new name for this playlist." : "Give your next listening session a name."}</p><label>PLAYLIST NAME<input autoFocus maxLength={60} value={newPlaylistName} onChange={event => setNewPlaylistName(event.target.value)} placeholder="Late night listening" /></label><div className="modal-actions"><button type="button" className="button-ghost" onClick={() => setShowPlaylistDialog(false)}>Cancel</button><button type="submit" className="button-primary" disabled={!newPlaylistName.trim()}><Plus size={16} />{editingPlaylist ? "Save name" : "Create playlist"}</button></div></form></DialogFrame>}</AnimatePresence>
    {!libraryReady && <LoadingStatus className="music-library-status">Loading the music library…</LoadingStatus>}
  </div>
}

export default App
