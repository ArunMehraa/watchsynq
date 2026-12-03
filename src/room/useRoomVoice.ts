import { useCallback, useEffect, useRef, useState } from 'react'
import type { RnnoiseWorkletNode } from '@sapphi-red/web-noise-suppressor'
import { isRoomShortcut } from './roomShortcuts'
import { createSingingProcessor, disposePitch, pitchNode, preparePitch, type StageAudio } from '../music/karaoke/vocals'
import { beginKaraokeRecording } from '../music/karaoke/recordingSession'
import { builtInAlternative, microphoneKind, useMicrophoneInputs } from './microphoneInputs'
import type { PeerMessage } from './usePeerChannel'
import { currentIceServers } from './rtcConfig'
import { prioritizeAudio } from './screenAdaptation'
import { outputLatency, captureLatency, connectPlayoutDelay } from './audioLatency'
import { createMixInput, createVoiceProcessor, voiceCaptureConstraints, type VoiceFilter } from './voiceProcessing'
import { prepareVoiceDenoiser } from './voiceNoiseSuppression'
import { voiceBitrate, voiceOpusDescription } from './voiceOpus'
import { defaultDuckLevel, duckHoldMs } from './mediaDucking'

type Signal = (event: string, data: Record<string, unknown>) => void
function stagePlayoutLevel(stage: StageAudio, id: string) {
  return stage.singers.includes(id) ? stage.volume * ((stage.monitorLevels?.[id] ?? 100) / 100) : 0
}

export type VoiceParticipant = {
  id: string
  name: string
  volume: number
  speaking: boolean
  status: 'connecting' | 'connected' | 'failed'
}
type SpeechMeter = {
  meter: AnalyserNode
  samples: Float32Array<ArrayBuffer>
  lastSpeech: number
}
type VoiceAudio = SpeechMeter & { source: MediaStreamAudioSourceNode; output: HTMLAudioElement; track: MediaStreamTrack; gain?: GainNode; delay?: ReturnType<typeof connectPlayoutDelay>; pitch?: AudioWorkletNode; preparingPitch?: boolean }
type Link = {
  session: string
  pc: RTCPeerConnection
  tx: RTCRtpTransceiver | null
  participant: VoiceParticipant
  seenAt: number
  candidates: RTCIceCandidateInit[]
  signaling: Promise<void>
  audio?: VoiceAudio
}
type VoiceEngine = {
  context: AudioContext
  mix: GainNode
  track: MediaStreamTrack
  mediaSources: WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>
  backing?: { source: MediaElementAudioSourceNode; gain: GainNode; delay: ReturnType<typeof connectPlayoutDelay>; sendLevel: GainNode; monitor: GainNode; meter: AnalyserNode; samples: Float32Array<ArrayBuffer> }
  noiseReady: ReturnType<typeof prepareVoiceDenoiser>
}

type VoiceSession = { id: string; engine?: VoiceEngine }

function ensureEngine(session: VoiceSession, karaoke: boolean) {
  if (session.engine) return session.engine
  let context: AudioContext
  try { context = new AudioContext(karaoke ? { latencyHint: 'interactive', sampleRate: 48_000 } : { latencyHint: 'interactive' }) }
  catch { context = new AudioContext({ latencyHint: 'interactive' }) }
  const outbound = context.createMediaStreamDestination()
  outbound.channelCount = karaoke ? 2 : 1
  const track = outbound.stream.getAudioTracks()[0]
  if (!track) {
    void context.close().catch(() => undefined)
    throw new Error('Audio track unavailable')
  }
  if ('contentHint' in track) track.contentHint = karaoke ? 'music' : 'speech'
  const mix = createMixInput(context, outbound)
  session.engine = { context, mix, track, mediaSources: new WeakMap(), noiseReady: karaoke ? Promise.resolve(null) : prepareVoiceDenoiser(context) }
  return session.engine
}

async function setVoiceDescription(pc: RTCPeerConnection, description: RTCSessionDescriptionInit, bitrate: number, stereo: boolean) {
  if (stereo) {
    try {
      await pc.setLocalDescription(voiceOpusDescription(description, bitrate, true))
      return
    } catch { /* Engines that reject local parameters can still negotiate remotely. */ }
  }
  await pc.setLocalDescription(description)
}

const peerLimit = 12

function createSpeechMeter(context: AudioContext, stream: MediaStream): SpeechMeter & { source: MediaStreamAudioSourceNode } {
  const source = context.createMediaStreamSource(stream)
  const meter = context.createAnalyser()
  meter.fftSize = 1024
  source.connect(meter)
  return { source, meter, samples: new Float32Array(meter.fftSize), lastSpeech: -Infinity }
}

function detectsSpeech(audio: SpeechMeter, now: number) {
  audio.meter.getFloatTimeDomainData(audio.samples)
  let energy = 0
  for (const sample of audio.samples) energy += sample * sample
  const threshold = now - audio.lastSpeech < 180 ? 0.008 : 0.015
  return energy / audio.samples.length > threshold * threshold
}

function preferOpus(tx: RTCRtpTransceiver) {
  const codecs = RTCRtpReceiver.getCapabilities?.('audio')?.codecs
  if (!codecs || !tx.setCodecPreferences) return
  const opus = codecs.filter(codec => codec.mimeType.toLowerCase() === 'audio/opus')
  if (!opus.length) return
  try {
    tx.setCodecPreferences([...opus, ...codecs.filter(codec => !opus.includes(codec))])
  } catch {
    // Browsers that reject preferences still negotiate their default codecs.
  }
}

export function useRoomVoice(sender: string, name: string, online: boolean, send: Signal, stage?: StageAudio, suspended = false, isMusicPlaying?: () => boolean) {
  const stageRef = useRef(stage)
  stageRef.current = stage
  const singing = Boolean(stage?.singers.includes(sender))
  const studio = useRef<ReturnType<typeof createSingingProcessor> | null>(null)
  const generation = useRef(0)
  // Negotiate room for a stereo mix even when the lead changes mid-session.
  const bitrate = stage ? 256_000 : voiceBitrate
  const sendBitrate = stage?.master === sender ? bitrate : voiceBitrate
  const stereo = Boolean(stage)
  const [joined, setJoined] = useState(false)
  const [openMic, setOpenMic] = useState(false)
  const [transmitting, setTransmitting] = useState(false)
  const [localSpeaking, setLocalSpeaking] = useState(false)
  const [requesting, setRequesting] = useState(false)
  const [error, setError] = useState('')
  const [micNotice, setMicNotice] = useState<'bluetooth' | 'switched' | null>(null)
  const microphones = useMicrophoneInputs(stage ? singing : joined)
  useEffect(() => {
    if (micNotice !== 'switched') return
    const timer = window.setTimeout(() => setMicNotice(null), 5000)
    return () => window.clearTimeout(timer)
  }, [micNotice])
  const [audioBlocked, setAudioBlocked] = useState(false)
  const [filter, setFilter] = useState<VoiceFilter>('natural')
  const [noiseReduction, setNoiseReduction] = useState(true)
  const [updatingNoiseReduction, setUpdatingNoiseReduction] = useState(false)
  const [studioEnhancement, setStudioEnhancement] = useState(true)
  const [autoDuck, setAutoDuck] = useState(true)
  const [duckLevel, setDuckLevel] = useState(defaultDuckLevel)
  const [speechHold, setSpeechHold] = useState(false)
  const lastSpeech = useRef(-Infinity)
  const rejoinVoice = useRef(false)
  const [participants, setParticipants] = useState<VoiceParticipant[]>([])
  const session = useRef<VoiceSession | null>(null)
  const links = useRef(new Map<string, Link>())
  const volumes = useRef(new Map<string, number>())
  const mic = useRef<MediaStreamTrack | null>(null)
  const pendingCapture = useRef<MediaStreamTrack | null>(null)
  const releaseRecording = useRef<(() => void) | undefined>(undefined)
  const micSource = useRef<MediaStreamAudioSourceNode | null>(null)
  const micMeter = useRef<SpeechMeter | null>(null)
  const micProcessor = useRef<ReturnType<typeof createVoiceProcessor> | null>(null)
  const denoiser = useRef<RnnoiseWorkletNode | null>(null)
  const initialisingNoise = useRef<MediaStreamTrack | null>(null)
  const micRequest = useRef<VoiceSession | null>(null)
  const noiseRequest = useRef<MediaStreamTrack | null>(null)
  const selectedFilter = useRef<VoiceFilter>('natural')
  const suppressNoise = useRef(true)
  const useStudio = useRef(true)
  const open = useRef(false)
  const held = useRef(false)
  const pendingIce = useRef(new Map<string, RTCIceCandidateInit[]>())
  const canReduceNoise = Boolean(navigator.mediaDevices?.getSupportedConstraints?.().noiseSuppression)

  const refresh = useCallback(() => {
    setParticipants(Array.from(links.current.values(), link => ({ ...link.participant })))
  }, [])

  const signal = useCallback((event: string, data: Record<string, unknown>) => {
    if (session.current) send(event, { ...data, session: session.current.id })
  }, [send])

  const close = useCallback((id: string) => {
    const link = links.current.get(id)
    if (!link) return
    links.current.delete(id)
    link.audio?.source.disconnect()
    link.audio?.meter.disconnect()
    link.audio?.gain?.disconnect()
    link.audio?.delay?.disconnect()
    if (link.audio?.pitch) disposePitch(link.audio.pitch)
    if (link.audio) {
      link.audio.output.pause()
      link.audio.output.srcObject = null
    }
    link.pc.close()
  }, [])

  const disconnectMicMeter = useCallback(() => {
    studio.current?.disconnect()
    studio.current = null
    micProcessor.current?.disconnect()
    micProcessor.current = null
    denoiser.current?.destroy()
    denoiser.current = null
    initialisingNoise.current = null
    micSource.current?.disconnect()
    micSource.current = null
    micMeter.current = null
  }, [])

  const stopMic = useCallback(() => {
    generation.current++
    micRequest.current = null
    disconnectMicMeter()
    pendingCapture.current?.stop()
    pendingCapture.current = null
    mic.current?.stop()
    mic.current = null
    releaseRecording.current?.()
    releaseRecording.current = undefined
  }, [disconnectMicMeter])

  const teardown = useCallback(() => {
    const current = session.current
    if (current) signal('voice-leave', {})
    session.current = null
    noiseRequest.current = null
    open.current = false
    held.current = false
    stopMic()
    links.current.forEach((_, id) => close(id))
    pendingIce.current.clear()
    if (current) {
      current.engine?.track.stop()
      void current.engine?.context.close().catch(() => undefined)
    }
  }, [signal, close, stopMic])

  const leave = useCallback(() => {
    teardown()
    setJoined(false)
    setMicNotice(null)
    setOpenMic(false)
    if (micMeter.current) micMeter.current.lastSpeech = -Infinity
    setTransmitting(false)
    setLocalSpeaking(false)
    setSpeechHold(false)
    lastSpeech.current = -Infinity
    setRequesting(false)
    setUpdatingNoiseReduction(false)
    setAudioBlocked(false)
    setError('')
    refresh()
  }, [teardown, refresh])

  useEffect(() => teardown, [teardown])
  useEffect(() => {
    if (suspended) {
      if (session.current) rejoinVoice.current = true
      leave()
    } else if (online && rejoinVoice.current) {
      rejoinVoice.current = false
      join()
    }
  }, [suspended, online, leave])
  useEffect(() => {
    if (!stageRef.current || singing) return
    stopMic()
    for (const link of links.current.values()) void link.tx?.sender.replaceTrack(null).catch(() => undefined)
    open.current = held.current = false
    setRequesting(false)
    setOpenMic(false)
    setTransmitting(false)
    setLocalSpeaking(false)
  }, [singing, stopMic])
  const syncRemotePitch = useCallback((id: string, link: Link) => {
    const audio = link.audio
    if (!audio) return
    if (!stageRef.current?.singers.includes(id) || stageRef.current.master === id) {
      if (audio.pitch) {
        audio.source.disconnect(audio.pitch)
        disposePitch(audio.pitch)
        audio.pitch = undefined
      }
      return
    }
    if (audio.pitch || audio.preparingPitch) return
    audio.preparingPitch = true
    const context = session.current?.engine?.context
    if (!context) { audio.preparingPitch = false; return }
    void preparePitch(context).then(() => {
      if (links.current.get(id) !== link || !stageRef.current?.singers.includes(id)) return
      const detector = pitchNode(context, value => stageRef.current?.read(id, value), true)
      audio.pitch = detector
      audio.source.connect(detector)
    }).catch(() => undefined).finally(() => { audio.preparingPitch = false })
  }, [])
  const readStageTiming = useCallback(() => {
    const engine = session.current?.engine
    const track = mic.current
    const outputMs = Math.round(1000 * outputLatency(engine?.context))
    const vocalMs = track?.enabled ? Math.min(1000, Math.max(0, Math.round(outputMs +
      1000 * captureLatency(track) + (stageRef.current?.settings.syncMs ?? 0)))) : 0
    const backing = engine?.backing
    backing?.delay.set(vocalMs / 1000)
    return { outputMs, vocalMs, backingMs: Math.round(1000 * (backing?.delay.seconds ?? 0)) }
  }, [])

  const duetDelays = useRef(new Map<string, number>())
  const setDuetDelays = useCallback((lead: string | undefined, partner: string | undefined, differenceMs: number) => {
    duetDelays.current.clear()
    if (lead && partner && differenceMs) {
      duetDelays.current.set(differenceMs > 0 ? lead : partner, Math.min(2, Math.abs(differenceMs) / 1000))
    }
    for (const [id, link] of links.current) {
      const delay = link.audio?.delay
      delay?.set(duetDelays.current.get(id) ?? 0)
    }
  }, [])

  const vocalSettings = stage?.settings
  useEffect(() => {
    if (vocalSettings) {
      studio.current?.configure(vocalSettings)
      readStageTiming()
    }
  }, [vocalSettings, readStageTiming])
  const configureStageBuffer = useCallback((id: string, receiver: RTCRtpReceiver) => {
    if (!('jitterBufferTarget' in receiver)) return
    const active = stageRef.current
    const target = active?.master === id && !active.singers.includes(sender) ? 200 : null
    try {
      if (receiver.jitterBufferTarget !== target) receiver.jitterBufferTarget = target
    } catch { /* The receiver can keep its adaptive buffer. */ }
  }, [sender])
  useEffect(() => {
    if (!stage) return
    const backing = session.current?.engine?.backing
    if (backing) backing.monitor.gain.setTargetAtTime(stage.monitorBacking ? stage.volume : 1, backing.monitor.context.currentTime, .008)
    for (const [id, link] of links.current) {
      syncRemotePitch(id, link)
      if (link.tx) configureStageBuffer(id, link.tx.receiver)
      const gain = link.audio?.gain
      if (gain) gain.gain.setTargetAtTime(stagePlayoutLevel(stage, id), gain.context.currentTime, 0.008)
    }
  }, [stage, syncRemotePitch, configureStageBuffer])

  useEffect(() => {
    if (!joined || online) return
    if (stageRef.current) return
    // Never resume transmitting automatically after a signaling outage.
    open.current = false
    held.current = false
    stopMic()
    setRequesting(false)
    for (const link of links.current.values()) void link.tx?.sender.replaceTrack(null).catch(() => undefined)
    setOpenMic(false)
    if (micMeter.current) micMeter.current.lastSpeech = -Infinity
    setTransmitting(false)
    setLocalSpeaking(false)
    setSpeechHold(false)
    lastSpeech.current = -Infinity
    for (const link of links.current.values()) link.participant.speaking = false
    refresh()
    setError('Voice signaling is reconnecting.')
  }, [online, joined, refresh, stopMic])

  useEffect(() => {
    if (!joined || !online) return
    setError('')
    signal('voice-hello', { name })
  }, [joined, online, signal, name])

  useEffect(() => {
    for (const link of links.current.values()) {
      if (link.pc.connectionState === 'connected' && link.tx) prioritizeAudio(link.tx.sender, sendBitrate)
    }
  }, [sendBitrate])
  const singers = stage?.singers.join(',')
  useEffect(() => {
    if (singers === undefined || !joined || !online) return
    if (!singing) {
      for (const id of links.current.keys()) {
        if (!stageRef.current?.singers.includes(id)) close(id)
      }
      refresh()
    }
    signal('voice-hello', { name })
  }, [singers, singing, joined, online, signal, close, refresh, name])

  async function unlock() {
    const context = session.current?.engine?.context
    if (!context || context.state === 'closed') return
    try {
      await context.resume()
      const results = await Promise.allSettled(Array.from(links.current.values(), ({ audio }) =>
        audio && (stageRef.current || !audio.track.muted) ? audio.output.play() : undefined))
      if (session.current?.engine?.context === context) {
        setAudioBlocked(context.state !== 'running' || results.some(result => result.status === 'rejected'))
      }
    } catch {
      if (session.current?.engine?.context === context) setAudioBlocked(true)
    }
  }

  function join() {
    if (!online || suspended || session.current) return
    if (typeof RTCPeerConnection === 'undefined' || typeof AudioContext === 'undefined') {
      setError('Voice chat is unavailable in this browser.')
      return
    }
    try {
      const current: VoiceSession = { id: crypto.randomUUID() }
      const engine = stage ? ensureEngine(current, true) : undefined
      session.current = current
      if (engine) void preparePitch(engine.context).catch(() => undefined)
      setError('')
      setAudioBlocked(Boolean(engine && engine.context.state !== 'running'))
      setJoined(true)
      void unlock()
      signal('voice-hello', { name })
    } catch {
      setError('Could not initialize voice audio.')
    }
  }

  const outgoingTrack = useCallback(() => {
    const engine = session.current?.engine
    if (!engine) return null
    return mic.current?.enabled || (stageRef.current?.master === sender && engine.backing) ? engine.track : null
  }, [sender])

  const refreshOutbound = useCallback(() => {
    const track = outgoingTrack()
    for (const link of links.current.values()) {
      if (link.tx && link.tx.sender.track !== track) void link.tx.sender.replaceTrack(track).catch(() => undefined)
    }
  }, [outgoingTrack])

  const connectBacking = useCallback((element: HTMLAudioElement) => {
    const current = session.current
    if (!current || stageRef.current?.master !== sender) return
    const engine = ensureEngine(current, true)
    let source = engine.mediaSources.get(element)
    if (!source) {
      source = engine.context.createMediaElementSource(element)
      engine.mediaSources.set(element, source)
    }
    const gain = engine.context.createGain()
    gain.gain.value = 0.85
    source.connect(gain)
    const sendLevel = engine.context.createGain()
    sendLevel.gain.value = mic.current?.enabled ? 0.67 : 1
    gain.connect(sendLevel)
    const delay = connectPlayoutDelay(engine.context, sendLevel, engine.mix, 1, readStageTiming().vocalMs / 1000)
    const monitor = engine.context.createGain()
    monitor.gain.value = stageRef.current.monitorBacking ? stageRef.current.volume : 1
    gain.connect(monitor).connect(engine.context.destination)
    const meter = engine.context.createAnalyser()
    meter.fftSize = 512
    monitor.connect(meter)
    const backing = { source, gain, delay, sendLevel, monitor, meter, samples: new Float32Array(meter.fftSize) }
    engine.backing = backing
    refreshOutbound()
    return () => {
      source.disconnect()
      gain.disconnect()
      delay.disconnect()
      sendLevel.disconnect()
      monitor.disconnect()
      meter.disconnect()
      if (engine.backing !== backing) return
      delete engine.backing
      refreshOutbound()
    }
  }, [refreshOutbound, sender, readStageTiming])

  const setBackingVolume = useCallback((volume: number) => {
    const engine = session.current?.engine
    if (engine?.backing) engine.backing.gain.gain.setTargetAtTime(volume, engine.context.currentTime, 0.015)
  }, [])

  useEffect(() => { refreshOutbound() }, [refreshOutbound, stage?.master])

  const updateTrack = useCallback(() => {
    const track = mic.current
    const enabled = Boolean(track && (open.current || held.current))
    if (track) track.enabled = enabled
    studio.current?.transmit(enabled)
    const engine = session.current?.engine
    if (engine?.backing) {
      engine.backing.sendLevel.gain.setTargetAtTime(enabled ? 0.67 : 1, engine.context.currentTime, 0.06)
      readStageTiming()
    }
    micProcessor.current?.setTransmitting(enabled)
    refreshOutbound()
    setTransmitting(enabled)
    if (!enabled) {
      if (micMeter.current) micMeter.current.lastSpeech = -Infinity
      setLocalSpeaking(false)
    }
  }, [refreshOutbound, readStageTiming])

  async function ensureMic() {
    const current = session.current
    const revision = generation.current
    const karaoke = stageRef.current
    if (karaoke && !karaoke.singers.includes(sender)) return false
    if (mic.current?.readyState === 'live') return true
    if (!current || micRequest.current) return false
    const media = navigator.mediaDevices
    if (!media?.getUserMedia) {
      setError('Microphone access requires HTTPS or localhost.')
      return false
    }
    const selected = karaoke ? karaoke.inputDeviceId : microphones.selected
    const musicPlaying = !karaoke && Boolean(isMusicPlaying?.())
    const autoChoose = musicPlaying && !selected
    const isCurrent = () => session.current === current && revision === generation.current &&
      (!karaoke || stageRef.current?.singers.includes(sender))
    const capture = (deviceId?: string) => media.getUserMedia({
      audio: {
        ...voiceCaptureConstraints(!karaoke && suppressNoise.current, !karaoke),
        ...(deviceId && { deviceId: { exact: deviceId } }),
      },
    })
    micRequest.current = current
    setRequesting(true)
    setError('')
    setMicNotice(null)
    try {
      const engine = ensureEngine(current, Boolean(karaoke))
      void engine.context.resume().catch(() => undefined)
      const suggested = autoChoose ? builtInAlternative(await microphones.refresh()) : undefined
      if (!isCurrent()) return false
      if (karaoke) releaseRecording.current = beginKaraokeRecording()

      let switched = false
      async function captureBuiltIn(deviceId: string) {
        try {
          const stream = await capture(deviceId)
          const input = stream.getAudioTracks()[0]
          switched = Boolean(input && (input.getSettings().deviceId === deviceId || microphoneKind(input.label) === 'internal'))
          return stream
        } catch (error) {
          if (!isCurrent() || !error || typeof error !== 'object' || !('name' in error) ||
            (error.name !== 'NotFoundError' && error.name !== 'OverconstrainedError')) throw error
          return capture()
        }
      }

      let stream = suggested ? await captureBuiltIn(suggested.deviceId) : await capture(selected)
      let track = stream.getAudioTracks()[0]
      if (!isCurrent() || !track) {
        stream.getTracks().forEach(item => item.stop())
        return false
      }
      track.enabled = false
      pendingCapture.current = track
      // Browsers may reveal device labels only after the user's first capture.
      if (autoChoose && !suggested) {
        const alternative = builtInAlternative(await microphones.refresh(), track)
        if (!isCurrent()) { track.stop(); return false }
        if (alternative) {
          track.stop()
          pendingCapture.current = null
          stream = await captureBuiltIn(alternative.deviceId)
          track = stream.getAudioTracks()[0]
          if (!isCurrent() || !track) {
            stream.getTracks().forEach(item => item.stop())
            return false
          }
          track.enabled = false
          pendingCapture.current = track
        }
      }
      const pitchReady = karaoke ? await preparePitch(engine.context).then(() => true, () => false) : false
      if (pendingCapture.current !== track || session.current !== current || revision !== generation.current) {
        track.stop()
        return false
      }
      pendingCapture.current = null
      disconnectMicMeter()
      try {
        const source = engine.context.createMediaStreamSource(stream)
        micSource.current = source
        // Every peer receives the processed signal on the same negotiated track.
        mic.current = track
        if (karaoke) {
          const processor = createSingingProcessor(engine.context, source, engine.mix, value => stageRef.current?.read(sender, value), pitchReady)
          studio.current = processor
          processor.configure(stageRef.current!.settings)
          micMeter.current = { meter: processor.meter, samples: new Float32Array(processor.meter.fftSize), lastSpeech: -Infinity }
        } else {
          const processor = createVoiceProcessor(engine.context, source, engine.mix, selectedFilter.current, useStudio.current)
          micProcessor.current = processor
          micMeter.current = { meter: processor.meter, samples: new Float32Array(processor.meter.fftSize), lastSpeech: -Infinity }
          initialisingNoise.current = track
          setUpdatingNoiseReduction(true)
          void installDenoiser(current, track, processor)
        }
      } catch {
        disconnectMicMeter()
        mic.current = null
        stream.getTracks().forEach(item => item.stop())
        throw new Error('Could not connect microphone audio')
      }
      const captured = track
      void microphones.refresh().then(inputs => {
        if (mic.current !== captured) return
        const id = captured.getSettings().deviceId
        const label = captured.label || inputs.find(input => input.deviceId === id)?.label || ''
        setMicNotice(switched ? 'switched' : (musicPlaying || karaoke) && microphoneKind(label) === 'bluetooth' ? 'bluetooth' : null)
      })
      track.addEventListener('ended', () => {
        if (mic.current !== track) return
        stopMic()
        noiseRequest.current = null
        setUpdatingNoiseReduction(false)
        open.current = false
        held.current = false
        setOpenMic(false)
        updateTrack()
        setError('The microphone disconnected. Try enabling it again.')
      }, { once: true })
      if (session.current !== current) return false
      updateTrack()
      return true
    } catch {
      if (session.current === current && revision === generation.current) {
        setError(selected ? 'Could not start the selected microphone. Check its connection and permissions, or choose the system default.'
          : karaoke ? 'Could not start the studio microphone. Check microphone permission and AudioWorklet support.'
            : 'Could not access the microphone. Check browser permissions and try again.')
      }
      return false
    } finally {
      if (micRequest.current === current && revision === generation.current) {
        if (karaoke && !mic.current) {
          releaseRecording.current?.()
          releaseRecording.current = undefined
        }
        micRequest.current = null
        setRequesting(false)
      }
    }
  }

  function chooseFilter(value: VoiceFilter) {
    selectedFilter.current = value
    setFilter(value)
    micProcessor.current?.setFilter(value)
  }

  function toggleStudioEnhancement() {
    useStudio.current = !useStudio.current
    setStudioEnhancement(useStudio.current)
    micProcessor.current?.setStudio(useStudio.current)
  }

  async function installDenoiser(current: VoiceSession, track: MediaStreamTrack, processor: NonNullable<typeof micProcessor.current>) {
    try {
      const create = await current.engine?.noiseReady
      if (!create || mic.current !== track) return
      const node = create()
      denoiser.current = node
      node.addEventListener('processorerror', () => {
        if (mic.current !== track || denoiser.current !== node) return
        processor.setDenoiser(null)
        denoiser.current = null
        node.destroy()
        if (suppressNoise.current && canReduceNoise && initialisingNoise.current !== track && noiseRequest.current !== track) {
          void track.applyConstraints(voiceCaptureConstraints(true)).catch(() => undefined)
        }
      }, { once: true })
      if (suppressNoise.current) {
        // Start with native suppression and disable it before enabling RNNoise.
        if (canReduceNoise) {
          await track.applyConstraints(voiceCaptureConstraints(false))
          if (track.getSettings().noiseSuppression === true) throw new Error('Native suppression cannot be bypassed.')
        }
        if (mic.current === track) {
          if (denoiser.current === node) processor.setDenoiser(node)
          else if (canReduceNoise) await track.applyConstraints(voiceCaptureConstraints(true))
        }
      }
    } catch {
      if (mic.current === track) {
        denoiser.current?.destroy()
        denoiser.current = null
        if (canReduceNoise && suppressNoise.current) {
          await track.applyConstraints(voiceCaptureConstraints(true)).catch(() => undefined)
        }
      }
    } finally {
      if (initialisingNoise.current === track) {
        initialisingNoise.current = null
        setUpdatingNoiseReduction(false)
      }
    }
  }

  async function toggleNoiseReduction() {
    if (micRequest.current || noiseRequest.current || initialisingNoise.current) return
    const next = !suppressNoise.current
    const track = mic.current
    if (track?.readyState !== 'live') {
      suppressNoise.current = next
      setNoiseReduction(next)
      return
    }

    noiseRequest.current = track
    setUpdatingNoiseReduction(true)
    setError('')
    try {
      const node = denoiser.current
      if (canReduceNoise) {
        await track.applyConstraints(voiceCaptureConstraints(next && !node))
        if (track.getSettings().noiseSuppression === true && (!next || node)) {
          throw new Error('Native suppression cannot be bypassed.')
        }
      }
      if (noiseRequest.current !== track) return
      if (canReduceNoise && next && node && !denoiser.current) await track.applyConstraints(voiceCaptureConstraints(true))
      if (noiseRequest.current !== track) return
      micProcessor.current?.setDenoiser(next ? denoiser.current : null)
      suppressNoise.current = next
      setNoiseReduction(next)
    } catch {
      if (noiseRequest.current === track) setError('Could not change noise reduction for this microphone.')
    } finally {
      if (noiseRequest.current === track) {
        noiseRequest.current = null
        setUpdatingNoiseReduction(false)
      }
    }
  }

  function toggleOpenMic() {
    if (!session.current || !online || suspended || (stage && !singing)) return
    open.current = !open.current
    setOpenMic(open.current)
    if (!open.current) {
      held.current = false
      stopMic()
      setRequesting(false)
    }
    updateTrack()
    const current = session.current
    if (open.current) void unlock()
    const revision = generation.current
    if (open.current) void ensureMic().then(ok => {
      if (!ok && revision === generation.current && session.current === current && open.current) {
        open.current = false
        setOpenMic(false)
        updateTrack()
      }
    })
  }

  function startTalking() {
    if (!session.current || !online || stage || suspended || held.current) return
    held.current = true
    void unlock()
    updateTrack()
    void ensureMic()
  }

  const stopTalking = useCallback(() => {
    if (!held.current) return
    held.current = false
    if (!open.current) { stopMic(); setRequesting(false) }
    updateTrack()
  }, [stopMic, updateTrack])

  const keys = useRef({ startTalking, stopTalking })
  useEffect(() => { keys.current = { startTalking, stopTalking } }, [startTalking, stopTalking])
  useEffect(() => {
    if (!joined || stageRef.current) return
    const down = (event: KeyboardEvent) => {
      if (event.code !== 'KeyV' || !isRoomShortcut(event)) return
      event.preventDefault()
      keys.current.startTalking()
    }
    const up = (event: KeyboardEvent) => { if (event.code === 'KeyV') stopTalking() }
    const hidden = () => { if (document.hidden) stopTalking() }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', stopTalking)
    document.addEventListener('visibilitychange', hidden)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', stopTalking)
      document.removeEventListener('visibilitychange', hidden)
      stopTalking()
    }
  }, [joined, stopTalking])

  useEffect(() => {
    if (!joined || !online) return
    const presence = window.setInterval(() => {
      signal('voice-hello', { name })
      const cutoff = Date.now() - 12000
      let changed = false
      for (const [id, link] of links.current) {
        if (link.seenAt >= cutoff) continue
        close(id)
        changed = true
      }
      if (changed) refresh()
    }, 3500)
    if (stageRef.current) return () => window.clearInterval(presence)
    const meter = window.setInterval(() => {
      const now = performance.now()
      let activeSpeech = false
      const running = session.current?.engine?.context.state === 'running'
      const local = micMeter.current
      const track = mic.current
      if (local && running && track?.enabled && !track.muted && track.readyState === 'live') {
        if (detectsSpeech(local, now)) { local.lastSpeech = now; activeSpeech = true }
        setLocalSpeaking(now - local.lastSpeech < 320)
      } else setLocalSpeaking(false)
      let changed = false
      for (const { audio, participant } of links.current.values()) {
        if (!audio) continue
        const audible = participant.volume > 0 && !audio.output.paused
        if (running && audible && detectsSpeech(audio, now)) {
          audio.lastSpeech = now
          activeSpeech = true
        }
        const speaking = running && audible && now - audio.lastSpeech < 320
        if (speaking === participant.speaking) continue
        participant.speaking = speaking
        changed = true
      }
      if (activeSpeech) lastSpeech.current = now
      setSpeechHold(now - lastSpeech.current < duckHoldMs)
      if (changed) refresh()
    }, 55)
    return () => { window.clearInterval(presence); window.clearInterval(meter) }
  }, [joined, online, signal, name, close, refresh])

  function makeLink(id: string, remoteSession: string, displayName: string, current: VoiceSession) {
    const pc = new RTCPeerConnection({ iceServers: currentIceServers() })
    let tx: RTCRtpTransceiver | null = null
    try {
      if (sender < id) {
        const outbound = outgoingTrack() ?? 'audio'
        tx = pc.addTransceiver(outbound, { direction: 'sendrecv' })
        preferOpus(tx)
      }
    } catch (error) {
      pc.close()
      throw error
    }
    const key = id + ':' + remoteSession
    const link: Link = {
      session: remoteSession, pc, tx, seenAt: Date.now(), candidates: pendingIce.current.get(key) ?? [],
      signaling: Promise.resolve(),
      participant: { id, name: displayName, volume: volumes.current.get(id) ?? 1, speaking: false, status: 'connecting' },
    }
    pendingIce.current.delete(key)
    links.current.set(id, link)
    const live = () => session.current === current && links.current.get(id) === link
    pc.onicecandidate = ({ candidate }) => {
      if (candidate && live()) signal('voice-ice', { to: id, targetSession: remoteSession, candidate: candidate.toJSON() })
    }
    pc.onconnectionstatechange = () => {
      if (!live()) return
      const state = pc.connectionState
      if (state === 'connected' && link.tx) prioritizeAudio(link.tx.sender, stageRef.current?.master === sender ? bitrate : voiceBitrate)
      link.participant.status = state === 'connected' ? 'connected' : state === 'failed' ? 'failed' : 'connecting'
      refresh()
    }
    pc.ontrack = ({ track, receiver }) => {
      if (!live() || track.kind !== 'audio' || link.audio) return
      const attach = () => {
        if (!live()) return
        if (link.audio) {
          void link.audio.output.play().catch(() => { if (live()) setAudioBlocked(true) })
          return
        }
        const engine = ensureEngine(current, Boolean(stageRef.current))
        void engine.context.resume().catch(() => undefined)
        const stream = new MediaStream([track])
        const output = new Audio()
        output.srcObject = stream
        output.volume = link.participant.volume
        link.audio = { ...createSpeechMeter(engine.context, stream), output, track }
        if (stageRef.current) {
          // Keep the media element attached for Chromium remote-track playout.
          // Web Audio owns the audible path, including gain above unity.
          output.muted = true
          const audio = link.audio
          const gain = engine.context.createGain()
          audio.gain = gain
          gain.gain.value = stagePlayoutLevel(stageRef.current, id)
          audio.source.connect(gain)
          audio.delay = connectPlayoutDelay(engine.context, gain, engine.context.destination, 2, duetDelays.current.get(id) ?? 0)
          configureStageBuffer(id, receiver)
          syncRemotePitch(id, link)
        }
        void output.play().catch(() => { if (live()) setAudioBlocked(true) })
      }
      const start = () => {
        try { attach() } catch { if (live()) setAudioBlocked(true) }
      }
      if (!stageRef.current) {
        track.addEventListener('unmute', start)
        track.addEventListener('mute', () => { if (live()) link.audio?.output.pause() })
      }
      if (!track.muted || stageRef.current) start()
    }
    refresh()
    return link
  }

  function receive({ event, sender: id, data }: PeerMessage) {
    const current = session.current
    if (!current || !event.startsWith('voice-') || typeof data.session !== 'string' || data.session.length !== 36) return
    const remoteSession = data.session
    const previous = links.current.get(id)
    if (event === 'voice-leave') {
      if (previous?.session === remoteSession) { close(id); refresh() }
      return
    }
    const lineup = stageRef.current?.singers
    if (lineup && !lineup.includes(sender) && !lineup.includes(id)) return
    const limit = Math.max(peerLimit, stageRef.current?.audienceSize ?? 0)
    if (event === 'voice-hello') {
      if (typeof data.name !== 'string') return
      if (previous?.session === remoteSession && previous.pc.connectionState !== 'failed') { previous.seenAt = Date.now(); return }
      if (!previous && links.current.size >= limit) return
      if (previous) close(id)
      try {
        const link = makeLink(id, remoteSession, data.name.trim().slice(0, 100) || 'Viewer', current)
        signal('voice-hello', { name })
        if (sender < id) enqueue(link, id, async () => {
          const offer = await link.pc.createOffer()
          await setVoiceDescription(link.pc, offer, bitrate, stereo)
          if (links.current.get(id) === link) signal('voice-offer', { to: id, targetSession: remoteSession, description: voiceOpusDescription(offer, bitrate, stereo) })
        })
      } catch {
        setError('Could not create a voice connection.')
      }
      return
    }
    if (data.to !== sender || data.targetSession !== current.id) return
    const link = previous?.session === remoteSession ? previous : undefined
    if (event === 'voice-ice' && data.candidate && typeof data.candidate === 'object') {
      const candidate = data.candidate as RTCIceCandidateInit
      if (typeof candidate.candidate !== 'string' || candidate.candidate.length > 2048) return
      if (!link) {
        const key = id + ':' + remoteSession
        const queued = pendingIce.current.get(key) ?? []
        if (queued.length < 32 && (pendingIce.current.has(key) || pendingIce.current.size < limit)) {
          queued.push(candidate)
          pendingIce.current.set(key, queued)
        }
      } else enqueue(link, id, async () => {
        if (link.pc.remoteDescription) await link.pc.addIceCandidate(candidate).catch(() => undefined)
        else if (link.candidates.length < 32) link.candidates.push(candidate)
      })
    }
    if (!link || !data.description || typeof data.description !== 'object') return
    const description = data.description as RTCSessionDescriptionInit
    const offer = event === 'voice-offer' && description.type === 'offer' && id < sender
    const answer = event === 'voice-answer' && description.type === 'answer' && sender < id
    if ((!offer && !answer) || typeof description.sdp !== 'string' || description.sdp.length > 20000) return
    // Only a single audio m-line belongs to the voice session.
    const media = description.sdp.split(/\r?\n/).filter(line => line.startsWith('m='))
    if (media.length !== 1 || !media[0]?.startsWith('m=audio ')) return
    enqueue(link, id, async () => {
      if ((offer && link.pc.remoteDescription) || (answer && link.pc.signalingState !== 'have-local-offer')) return
      await link.pc.setRemoteDescription(description)
      for (const candidate of link.candidates.splice(0)) await link.pc.addIceCandidate(candidate).catch(() => undefined)
      if (offer) {
        // Use the transceiver created by the incoming audio offer so the answer sends audio too.
        const audio = link.pc.getTransceivers().find(transceiver => transceiver.receiver.track.kind === 'audio')
        if (!audio) throw new Error('No negotiated audio transceiver')
        audio.direction = 'sendrecv'
        await audio.sender.replaceTrack(outgoingTrack())
        link.tx = audio
        preferOpus(audio)
        const response = await link.pc.createAnswer()
        await setVoiceDescription(link.pc, response, bitrate, stereo)
        if (links.current.get(id) === link) signal('voice-answer', { to: id, targetSession: remoteSession, description: voiceOpusDescription(response, bitrate, stereo) })
      }
    })
  }

  function enqueue(link: Link, id: string, work: () => Promise<void>) {
    link.signaling = link.signaling.then(async () => {
      if (links.current.get(id) === link) await work()
    }).catch(() => {
      if (links.current.get(id) !== link) return
      link.participant.status = 'failed'
      refresh()
    })
  }

  // Remote stage tracks already have analysers. Sample only when a visible meter asks.
  const readPlayoutLevel = useCallback((peer?: string) => {
    const engine = session.current?.engine
    if (engine?.context.state !== 'running') return 0
    let energy = 0
    if (!peer && engine.backing) {
      const { meter, samples } = engine.backing
      meter.getFloatTimeDomainData(samples)
      for (const sample of samples) energy += sample * sample
      energy /= samples.length
    }
    for (const [id, link] of links.current) {
      const audio = link.audio
      if ((peer && id !== peer) || !audio?.gain || audio.track.muted || audio.track.readyState !== 'live') continue
      audio.meter.getFloatTimeDomainData(audio.samples)
      let sum = 0
      for (const sample of audio.samples) sum += sample * sample
      energy += sum / audio.samples.length * audio.gain.gain.value ** 2
    }
    return Math.min(1, Math.sqrt(energy))
  }, [])

  function setVolume(id: string, value: number) {
    const link = links.current.get(id)
    if (!link) return
    const volume = Math.max(0, Math.min(1, value))
    volumes.current.set(id, volume)
    link.participant.volume = volume
    if (link.audio) link.audio.output.volume = volume
    refresh()
  }

  return {
    joined, openMic, transmitting, localSpeaking, requesting, participants, error, audioBlocked,
    filter, chooseFilter, noiseReduction, updatingNoiseReduction, toggleNoiseReduction,
    canReduceNoise: canReduceNoise || Boolean(denoiser.current), microphones, micNotice, dismissMicNotice: () => setMicNotice(null),
    studioEnhancement, toggleStudioEnhancement, autoDuck, setAutoDuck, duckLevel, setDuckLevel,
    readStageTiming, setDuetDelays, readPlayoutLevel,
    stageConnection: (id: string) => links.current.get(id)?.pc,
    suspended, ducking: !stage && !suspended && autoDuck && speechHold ? duckLevel : 1,
    join, leave, toggleOpenMic, startTalking, stopTalking, unlock, receive, setVolume, connectBacking, setBackingVolume,
  }
}
