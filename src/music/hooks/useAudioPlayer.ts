import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { readSetting, writeSetting } from '../lib/db'
import { AudioEnhancementGraph, type EnhancerSettings } from '../lib/enhancement'
import type { EqualizerSettings } from '../lib/equalizer'
import { SpatialAudioGraph, type SpatialSettings } from '../lib/spatial'
import { clearAudioDeck, createAudioDeck, loadAudioDeck, type AudioDeck } from '../lib/audioDeck'
import type { RepeatMode, Track } from '../types'
import { automateDuck, duckDuration } from '../../room/mediaDucking'
import { cloudAudioUrl } from '../lib/cloud'
import { notifyMusicCanPlay } from '../lib/musicReadyCheck'
import { outputLatency } from '../../room/audioLatency'
import { canCatchUpMusicStart } from '../musicPlayback'
import type { StudioProps } from '../sync'

export function useAudioPlayer(tracks: Track[], queue: Track[], onError: (message: string) => void, enhancement: EnhancerSettings, comparisonBlend: number, equalizer: EqualizerSettings, comparisonVisible: boolean, spatial: SpatialSettings, ducking: number, following: boolean, offerLibraryStream?: StudioProps['offerLibraryStream']) {
  const onQueueEnd = useRef<() => boolean>(() => false)
  const followingRef = useRef(following)
  followingRef.current = following
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const contextRef = useRef<AudioContext | null>(null)
  const masterGain = useRef<GainNode | null>(null)
  const duckGain = useRef<GainNode | null>(null)
  const previousDuck = useRef(ducking)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const enhancementGraphRef = useRef<AudioEnhancementGraph | null>(null)
  const spatialGraphRef = useRef<SpatialAudioGraph | null>(null)
  const decks = useRef<AudioDeck[]>([])
  const fadeTimer = useRef<number | undefined>(undefined)
  const fading = useRef<AudioDeck | undefined>(undefined)
  const prepareRequest = useRef<{ id: string; url?: string; started: number; request: AbortController; pending: Promise<string> } | undefined>(undefined)
  const sharedStream = useRef<{ id: string; url: string } | undefined>(undefined)
  const loadingDeck = useRef<AudioDeck | null>(null)
  const offerStream = useRef(offerLibraryStream)
  offerStream.current = offerLibraryStream
  const fadeSeconds = useRef(0)
  const transitionRequested = useRef(false)
  const shouldPlayRef = useRef(false)
  const pauseRevision = useRef(0)
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [streamRevision, setStreamRevision] = useState(0)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [buffering, setBuffering] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [actualDuration, setActualDuration] = useState(0)
  const [metadataReady, setMetadataReady] = useState(false)
  const [failedTrack, setFailedTrack] = useState<string>()
  const [mediaVolumeSupported, setMediaVolumeSupported] = useState(false)
  const [volume, setVolume] = useState(0.8)
  const volumeRef = useRef(volume)
  const duckRef = useRef(ducking)
  volumeRef.current = volume
  duckRef.current = ducking
  const [shuffle, setShuffle] = useState(false)
  const [repeat, setRepeat] = useState<RepeatMode>('off')
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null)
  const [originalAnalyser, setOriginalAnalyser] = useState<AnalyserNode | null>(null)
  const [processedAnalyser, setProcessedAnalyser] = useState<AnalyserNode | null>(null)
  const [qualityReady, setQualityReady] = useState(false)
  const [qualityError, setQualityError] = useState(false)
  const [contextSampleRate, setContextSampleRate] = useState<number | null>(null)
  const [spatialAngle, setSpatialAngle] = useState(0)
  const [spatialAvailable, setSpatialAvailable] = useState(true)

  const currentTrack = useMemo(() => tracks.find(track => track.id === activeId) || null, [tracks, activeId])
  const queueRef = useRef(queue)
  const tracksRef = useRef(tracks)
  const currentIdRef = useRef(currentId)
  const shuffleRef = useRef(shuffle)
  const repeatRef = useRef(repeat)
  queueRef.current = queue
  tracksRef.current = tracks
  currentIdRef.current = currentId
  shuffleRef.current = shuffle
  repeatRef.current = repeat
  const enhancementRef = useRef(enhancement)
  const blendRef = useRef(comparisonBlend)
  const equalizerRef = useRef(equalizer)
  const comparisonVisibleRef = useRef(comparisonVisible)
  const spatialRef = useRef(spatial)
  enhancementRef.current = enhancement
  blendRef.current = comparisonBlend
  equalizerRef.current = equalizer
  comparisonVisibleRef.current = comparisonVisible
  spatialRef.current = spatial

  const ensureGraph = useCallback(async () => {
    const audio = audioRef.current
    if (!audio) return
    if (!contextRef.current) {
      const context = new AudioContext({ latencyHint: 'interactive' })
      const source = context.createGain()
      for (const deck of decks.current) {
        const gain = context.createGain()
        gain.gain.value = deck.audio === audio ? 1 : 0
        deck.audio.volume = 1
        context.createMediaElementSource(deck.audio).connect(gain).connect(source)
        deck.gain = gain
      }
      const node = context.createAnalyser()
      const phone = window.matchMedia('(max-width: 767px)').matches
      node.fftSize = phone ? 512 : 2048
      node.smoothingTimeConstant = phone ? 0.82 : 0.76
      const master = context.createGain()
      const duck = context.createGain()
      master.gain.value = volumeRef.current
      duck.gain.value = duckRef.current
      masterGain.current = master
      duckGain.current = duck
      node.connect(master).connect(duck).connect(context.destination)
      let spatialGraph: SpatialAudioGraph | null = null
      try {
        spatialGraph = new SpatialAudioGraph(context, node, setSpatialAngle, () => audioRef.current?.currentTime ?? 0)
        spatialGraph.update(spatialRef.current, false)
      } catch {
        spatialGraph?.dispose()
        setSpatialAvailable(false)
        onError('Spatial audio is unavailable in this browser. Normal playback still works.')
      }
      const graph = new AudioEnhancementGraph(context, source, spatialGraph?.input || node)
      contextRef.current = context
      analyserRef.current = node
      enhancementGraphRef.current = graph
      spatialGraphRef.current = spatialGraph
      setContextSampleRate(context.sampleRate)
      setAnalyser(node)
      setOriginalAnalyser(graph.originalAnalyser)
      setProcessedAnalyser(graph.processedAnalyser)
      const processingFailed = () => {
        if (contextRef.current !== context) return
        setQualityError(true)
        onError('Advanced audio processing is unavailable in this browser. Original playback still works.')
      }
      void graph.initialize(processingFailed).then(() => {
        if (contextRef.current !== context) return
        graph.update(enhancementRef.current, equalizerRef.current, blendRef.current, comparisonVisibleRef.current)
        setQualityReady(true)
      }).catch(processingFailed)
    }
    if (contextRef.current.state !== 'running') await contextRef.current.resume()
  }, [onError])

  useEffect(() => {
    const restoreAudio = () => {
      const context = contextRef.current
      if (document.hidden || audioRef.current?.paused !== false || !context || context.state === 'running' || context.state === 'closed') return
      void context.resume().catch(() => undefined)
    }
    document.addEventListener('visibilitychange', restoreAudio)
    window.addEventListener('pageshow', restoreAudio)
    return () => {
      document.removeEventListener('visibilitychange', restoreAudio)
      window.removeEventListener('pageshow', restoreAudio)
    }
  }, [])

  useEffect(() => {
    enhancementGraphRef.current?.update(enhancement, equalizer, comparisonBlend, comparisonVisible)
  }, [enhancement, equalizer, comparisonBlend, comparisonVisible])

  useEffect(() => {
    spatialGraphRef.current?.update(spatial, isPlaying)
  }, [spatial, isPlaying])

  const play = useCallback(async (id?: string, preserveTail = false) => {
    const audio = audioRef.current
    if (!audio) return
    const revision = pauseRevision.current
    try {
      await ensureGraph()
      if (pauseRevision.current !== revision || audioRef.current !== audio) return
      if (id && id !== currentIdRef.current) {
        if (!preserveTail) audio.pause()
        shouldPlayRef.current = true
        setCurrentId(id)
        return
      }
      if (!currentIdRef.current) {
        const first = queueRef.current[0] || tracksRef.current[0]
        if (!first) return
        shouldPlayRef.current = true
        setCurrentId(first.id)
        return
      }
      if (!audio.getAttribute('src') || !decks.current.some(deck => deck.audio === audio && deck.id === currentIdRef.current)) return
      await audio.play()
      return true
    } catch {
      if (pauseRevision.current !== revision || audioRef.current !== audio) return
      setBuffering(false)
      onError('Tap play to retry, or check that your browser supports this file.')
      return false
    }
  }, [ensureGraph, onError])

  const stagedStream = useRef<{ id: string; url: string } | null>(null)
  const scheduledStream = useRef<{ id: string; url: string; position: number } | null>(null)
  const loadPrepared = useCallback(() => {
    const request = prepareRequest.current
    const spare = decks.current.find(deck => deck.audio !== audioRef.current)
    const next = stagedStream.current ?? request
    if (spare && spare !== loadingDeck.current && spare !== fading.current && next?.url && next.id !== currentIdRef.current && spare.id !== next.id) {
      loadAudioDeck(spare, next.id, next.url)
    }
  }, [])

  const stopTail = useCallback(() => {
    window.clearTimeout(fadeTimer.current)
    const tail = fading.current
    fading.current = undefined
    if (tail) {
      clearAudioDeck(tail)
      loadPrepared()
    }
  }, [loadPrepared])

  const prepareNext = useCallback((id: string | undefined, crossfade: boolean) => {
    fadeSeconds.current = crossfade ? 2.5 : 0
    const previous = prepareRequest.current
    if (!id || id === currentIdRef.current) return
    if (previous?.id === id && Date.now() - previous.started < 90 * 60_000) return
    previous?.request.abort()
    const request = new AbortController()
    const pending = cloudAudioUrl(id, request.signal)
    const candidate = { id, started: Date.now(), request, pending, url: undefined as string | undefined }
    prepareRequest.current = candidate
    void pending.then(url => {
      if (prepareRequest.current !== candidate || request.signal.aborted) return
      candidate.url = url
      loadPrepared()
    }).catch(() => {
      if (prepareRequest.current === candidate) prepareRequest.current = undefined
    })
  }, [loadPrepared])
  useEffect(() => () => {
    prepareRequest.current?.request.abort()
  }, [])

  const stageRoomStream = useCallback((id: string, url: string) => {
    stagedStream.current = { id, url }
    sharedStream.current = { id, url }
    loadPrepared()
    return () => {
      if (stagedStream.current?.id === id && stagedStream.current.url === url) stagedStream.current = null
      if (sharedStream.current?.id === id && sharedStream.current.url === url) sharedStream.current = undefined
    }
  }, [loadPrepared])
  const activateRoomStream = useCallback((id: string, url: string, position: number) => {
    scheduledStream.current = { id, url, position }
    setCurrentId(id)
    setStreamRevision(value => value + 1)
  }, [])
  const trackReady = useCallback((id: string) => decks.current.some(deck =>
    deck.id === id && deck.ready && deck.audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA), [])

  const pause = useCallback(() => {
    pauseRevision.current++
    shouldPlayRef.current = false
    setBuffering(false)
    audioRef.current?.pause()
    stopTail()
  }, [stopTail])

  const seekVersion = useRef(0)
  const playbackSample = () => {
    const current = decks.current.find(deck => deck.audio === audioRef.current)
    const audio = current?.audio
    return { id: current?.id || '', seekVersion: seekVersion.current,
      ready: Boolean(audio && audio.readyState >= HTMLMediaElement.HAVE_METADATA && Number.isFinite(audio.duration)),
      paused: audio?.paused ?? true, seeking: Boolean(audio?.seeking), outputLatency: outputLatency(contextRef.current),
      ended: Boolean(audio?.ended), position: audio?.currentTime || 0,
      playing: Boolean(current?.started && audio && !audio.paused && !audio.ended && !audio.seeking && audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) }
  }

  const next = useCallback((fromEnded = false) => {
    const list = queueRef.current.length ? queueRef.current : tracksRef.current
    if (!list.length) return
    if (fromEnded && repeatRef.current === 'one') {
      const audio = audioRef.current
      if (audio) { audio.currentTime = 0; void audio.play().catch(() => onError('Playback could not continue.')) }
      return
    }
    const index = list.findIndex(track => track.id === currentIdRef.current)
    let nextIndex = index + 1
    if (shuffleRef.current && list.length > 1) {
      const candidates = list.filter(track => track.id !== currentIdRef.current)
      const picked = candidates[Math.floor(Math.random() * candidates.length)]
      if (!fromEnded) audioRef.current?.pause()
      shouldPlayRef.current = true
      setCurrentId(picked!.id)
      return
    }
    if (nextIndex >= list.length) {
      if (fromEnded && repeatRef.current === 'off') { setIsPlaying(false); return }
      nextIndex = 0
    }
    if (list[nextIndex]!.id === currentIdRef.current) {
      const audio = audioRef.current
      if (audio) { audio.currentTime = 0; void audio.play().catch(() => onError('Playback could not continue.')) }
      return
    }
    if (!fromEnded) audioRef.current?.pause()
    shouldPlayRef.current = true
    setCurrentId(list[nextIndex]!.id)
  }, [onError])

  const previous = useCallback(() => {
    const audio = audioRef.current
    if (audio && audio.currentTime > 3) { audio.currentTime = 0; return }
    const list = queueRef.current.length ? queueRef.current : tracksRef.current
    if (!list.length) return
    const index = list.findIndex(track => track.id === currentIdRef.current)
    if (list.length === 1) { if (audio) audio.currentTime = 0; return }
    audio?.pause()
    shouldPlayRef.current = true
    setCurrentId(list[(index - 1 + list.length) % list.length]!.id)
  }, [])

  useEffect(() => {
    const pair = [createAudioDeck(), createAudioDeck()]
    setMediaVolumeSupported(Math.abs(pair[0]!.audio.volume - 0.8) < .01)
    decks.current = pair
    audioRef.current = pair[0]!.audio
    const detach = pair.map(deck => {
      const { audio } = deck
      const active = () => audioRef.current === audio
      const onTime = () => {
        if (!active()) return
        setCurrentTime(audio.currentTime)
        const request = prepareRequest.current
        const remaining = audio.duration - audio.currentTime
        if (!followingRef.current && !transitionRequested.current && !audio.paused && remaining > 0 &&
          remaining <= fadeSeconds.current && request &&
          pair.some(candidate => candidate !== deck && candidate.id === request.id && candidate.audio.readyState >= 3)) {
          transitionRequested.current = onQueueEnd.current()
        }
      }
      const onDuration = () => {
        if (!active()) return
        const ready = Number.isFinite(audio.duration)
        setActualDuration(ready ? audio.duration : 0)
        setMetadataReady(ready)
      }
      const onPlaying = () => {
        deck.started = true
        if (active()) { setIsPlaying(true); setBuffering(false) }
      }
      const onPause = () => {
        deck.started = false
        if (active()) { setIsPlaying(false); setBuffering(false) }
      }
      const onEnded = () => {
        deck.started = false
        if (!active()) return
        setIsPlaying(false)
        setBuffering(false)
        if (!followingRef.current && !transitionRequested.current && !onQueueEnd.current()) next(true)
      }
      const onAudioError = () => {
        if (!active() || !audio.getAttribute('src')) return
        audio.pause()
        setBuffering(false)
        setFailedTrack(deck.id)
        onError('This audio file could not be decoded by your browser.')
      }
      const events = {
        timeupdate: onTime, loadedmetadata: onDuration, durationchange: onDuration,
        seeked: () => { if (active()) seekVersion.current++ },
        canplay: () => {
          deck.ready = audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA
          if (deck.ready && deck.id) notifyMusicCanPlay(deck.id)
        },
        playing: onPlaying, pause: onPause, ended: onEnded, error: onAudioError,
        play: () => { if (active()) setBuffering(true) },
        waiting: () => {
          deck.started = false
          if (active() && !audio.paused) setBuffering(true)
        },
      }
      for (const [name, handler] of Object.entries(events)) audio.addEventListener(name, handler)
      return () => {
        for (const [name, handler] of Object.entries(events)) audio.removeEventListener(name, handler)
        clearAudioDeck(deck)
      }
    })
    let active = true
    void readSetting<number>('volume').then(saved => {
      if (active && typeof saved === 'number' && saved >= 0 && saved <= 1) setVolume(saved)
    }).catch(() => {})
    return () => {
      active = false
      window.clearTimeout(fadeTimer.current)
      fading.current = undefined
      detach.forEach(dispose => dispose())
      const enhancementGraph = enhancementGraphRef.current
      const spatialGraph = spatialGraphRef.current
      const context = contextRef.current
      enhancementGraphRef.current = null
      spatialGraphRef.current = null
      contextRef.current = null
      enhancementGraph?.dispose()
      spatialGraph?.dispose()
      void context?.close()
      masterGain.current = null
      duckGain.current = null
      audioRef.current = null
      decks.current = []
    }
  }, [next, onError])

  useEffect(() => {
    transitionRequested.current = false
    const previous = decks.current.find(deck => deck.audio === audioRef.current)
    if (!previous) return
    stopTail()
    if (!currentId) {
      clearAudioDeck(previous)
      setActiveId(null)
      setCurrentTime(0)
      setActualDuration(0)
      setMetadataReady(false)
      setIsPlaying(false)
      setBuffering(false)
      return
    }
    const scheduled = scheduledStream.current?.id === currentId ? scheduledStream.current : undefined
    if (scheduled) scheduledStream.current = null
    const shared = scheduled ?? (sharedStream.current?.id === currentId ? sharedStream.current : undefined)
    if (shared) sharedStream.current = undefined
    if (previous.id === currentId && !scheduled && !previous.audio.error) return
    setFailedTrack(undefined)
    const spare = decks.current.find(deck => deck !== previous)
    const destination = previous.id === currentId ? previous : spare ?? previous
    loadingDeck.current = destination
    const intendedPlay = shouldPlayRef.current || Boolean(scheduled)
    const requestedRevision = pauseRevision.current
    shouldPlayRef.current = false
    const download = new AbortController()

    async function switchTrack() {
      if (!previous || !destination || !currentId) return
      const prepared = prepareRequest.current?.id === currentId ? prepareRequest.current : undefined
      const staleGrant = prepared && Date.now() - prepared.started >= 90 * 60_000
      const badBuffer = destination.id === currentId && Boolean(destination.audio.error)
      if (destination.id !== currentId || staleGrant || badBuffer) {
        const warmUrl = !shared && !staleGrant && !badBuffer ? await prepared?.pending.catch(() => undefined) : undefined
        const url = (badBuffer ? undefined : shared?.url) ?? warmUrl ?? await cloudAudioUrl(currentId, download.signal, 'music', badBuffer || Boolean(staleGrant))
        if (download.signal.aborted) return
        loadAudioDeck(destination, currentId, url)
      }
      if (scheduled && scheduled.position > 0.15 && destination.audio.readyState >= HTMLMediaElement.HAVE_METADATA) {
        destination.audio.currentTime = Math.min(scheduled.position, destination.audio.duration || scheduled.position)
      }
      const shouldStart = intendedPlay && pauseRevision.current === requestedRevision
      if (download.signal.aborted) return
      if (shouldStart && !scheduled && destination.url) offerStream.current?.(currentId, destination.url)
      const context = contextRef.current
      const overlap = destination !== previous && shouldStart && context && !previous.audio.paused &&
        !previous.audio.ended && destination.audio.readyState >= 3 && previous.gain && destination.gain
      audioRef.current = destination.audio
      setActiveId(currentId)
      if (context && destination.gain) {
        const now = context.currentTime
        const inGain = destination.gain.gain
        inGain.cancelScheduledValues(now)
        inGain.setValueAtTime(overlap && fadeSeconds.current ? 0 : 1, now)
        if (overlap && fadeSeconds.current && previous.gain) {
          const duration = Math.min(fadeSeconds.current, Math.max(0.12, previous.audio.duration - previous.audio.currentTime))
          const outGain = previous.gain.gain
          outGain.cancelScheduledValues(now)
          outGain.setValueAtTime(1, now)
          inGain.linearRampToValueAtTime(1, now + duration)
          outGain.linearRampToValueAtTime(0, now + duration)
          fading.current = previous
          fadeTimer.current = window.setTimeout(stopTail, duration * 1000 + 60)
        } else if (previous !== destination) clearAudioDeck(previous)
      } else if (previous !== destination) clearAudioDeck(previous)
      setCurrentTime(destination.audio.currentTime)
      setActualDuration(Number.isFinite(destination.audio.duration) ? destination.audio.duration : 0)
      setMetadataReady(Number.isFinite(destination.audio.duration))
      setIsPlaying(Boolean(destination.started && !destination.audio.paused))
      setBuffering(shouldStart && (destination.audio.paused || destination.audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA))
      if (shouldStart) {
        try { await destination.audio.play() }
        catch { if (!download.signal.aborted) { setBuffering(false); stopTail(); onError('Playback could not start. Try pressing play again.') } }
      }
      loadPrepared()
    }
    void switchTrack().catch(() => {
      if (download.signal.aborted) return
      setFailedTrack(currentId)
      if (!followingRef.current && audioRef.current === previous.audio && destination !== previous) setCurrentId(previous.id ?? null)
      onError('The saved audio file is unavailable.')
    }).finally(() => {
      if (download.signal.aborted || loadingDeck.current !== destination) return
      loadingDeck.current = null
      loadPrepared()
    })
    return () => {
      download.abort()
      if (loadingDeck.current === destination) loadingDeck.current = null
    }
  }, [currentId, streamRevision, onError, loadPrepared, stopTail])

  const seek = useCallback((time: number, bufferedCatchUp = false) => {
    const audio = audioRef.current
    if (!audio || decks.current.find(deck => deck.audio === audio)?.id !== currentIdRef.current ||
      !Number.isFinite(time) || !Number.isFinite(audio.duration)) return false
    const target = Math.max(0, Math.min(time, audio.duration))
    if (bufferedCatchUp && !canCatchUpMusicStart(audio.currentTime, target, audio.buffered)) return false
    audio.currentTime = target
    setCurrentTime(target)
    return true
  }, [])

  const setFollowRate = useCallback((rate: number) => {
    const audio = audioRef.current
    if (!audio || audio.playbackRate === rate) return
    audio.preservesPitch = true
    audio.playbackRate = rate
  }, [])

  const retryLoad = () => {
    shouldPlayRef.current = !followingRef.current
    setStreamRevision(value => value + 1)
  }
  useEffect(() => {
    const gain = masterGain.current
    if (gain) gain.gain.setTargetAtTime(volume, gain.context.currentTime, 0.02)
  }, [volume])
  useEffect(() => {
    if (duckGain.current) automateDuck(duckGain.current, ducking, duckDuration(previousDuck.current, ducking))
    previousDuck.current = ducking
  }, [ducking])
  const changeVolume = useCallback((value: number) => {
    const nextValue = Math.max(0, Math.min(1, value))
    setVolume(nextValue)
    void writeSetting('volume', nextValue).catch(() => {})
  }, [])
  const cycleRepeat = useCallback(() => setRepeat(value => value === 'off' ? 'all' : value === 'all' ? 'one' : 'off'), [])

  return { mediaVolumeSupported, onQueueEnd, prepareNext, stageRoomStream, activateRoomStream, trackReady, playbackSample, setFollowRate, unlock: () => ensureGraph().catch(() => onError("Tap play to enable audio.")), currentTrack, currentId, activeId, isPlaying, buffering, currentTime, duration: actualDuration || currentTrack?.duration || 0, metadataReady, loadFailed: currentId !== null && failedTrack === currentId, retryLoad, volume, shuffle, repeat, analyser, originalAnalyser, processedAnalyser, qualityReady, qualityError, contextSampleRate, spatialAngle, spatialAvailable,
    play, pause, next, previous, seek, changeVolume, setShuffle, cycleRepeat, setCurrentId }
}
