export const voiceFilters = {
  natural: 'Natural',
  robot: 'Robot',
  alien: 'Alien',
  megaphone: 'Megaphone',
}

export type VoiceFilter = keyof typeof voiceFilters

export function voiceCaptureConstraints(noiseSuppression: boolean, echoCancellation = true): MediaTrackConstraints {
  return {
    echoCancellation,
    noiseSuppression,
    autoGainControl: false,
    channelCount: { ideal: 1 },
    sampleRate: { ideal: 48_000 },
  }
}

export function createVoiceProcessor(
  context: AudioContext,
  input: AudioNode,
  destination: AudioNode,
  initialFilter: VoiceFilter,
  studioEnabled: boolean,
) {
  const clean = context.createGain()
  const lowCut = context.createBiquadFilter()
  lowCut.type = 'highpass'
  lowCut.frequency.value = 70
  lowCut.Q.value = Math.SQRT1_2

  const lowMids = context.createBiquadFilter()
  lowMids.type = 'peaking'
  lowMids.frequency.value = 280
  lowMids.Q.value = 1
  lowMids.gain.value = -1.5

  const clarity = context.createBiquadFilter()
  clarity.type = 'peaking'
  clarity.frequency.value = 3500
  clarity.Q.value = 1.2
  clarity.gain.value = 2

  const compressor = context.createDynamicsCompressor()
  compressor.threshold.value = -18
  compressor.knee.value = 12
  compressor.ratio.value = 2.5
  compressor.attack.value = 0.005
  compressor.release.value = 0.2
  const makeup = context.createGain()
  const makeupGain = 10 ** (2 / 20)
  makeup.gain.value = studioEnabled ? makeupGain : 0
  const bypass = context.createGain()
  bypass.gain.value = studioEnabled ? 0 : 1
  const tone = context.createGain()

  const send = context.createGain()
  send.gain.value = 0
  const meter = context.createAnalyser()
  meter.fftSize = 1024

  const ring = context.createGain()
  ring.gain.value = 0.25
  const carrier = context.createOscillator()
  carrier.frequency.value = 47
  const carrierDepth = context.createGain()
  carrierDepth.gain.value = 0.75
  carrier.connect(carrierDepth).connect(ring.gain)

  const vibrato = context.createDelay(0.032)
  vibrato.delayTime.value = 0.009
  const wobble = context.createOscillator()
  wobble.frequency.value = 5.5
  const wobbleDepth = context.createGain()
  wobbleDepth.gain.value = 0.006
  wobble.connect(wobbleDepth).connect(vibrato.delayTime)

  const horn = context.createBiquadFilter()
  horn.type = 'highpass'
  horn.frequency.value = 470
  const drive = context.createWaveShaper()
  drive.curve = Float32Array.from({ length: 1025 }, (_, index) => Math.tanh(3 * (index / 512 - 1)) * 0.65)
  drive.oversample = '2x'
  const hornLowPass = context.createBiquadFilter()
  hornLowPass.type = 'lowpass'
  hornLowPass.frequency.value = 2800

  const routes = {
    natural: context.createGain(),
    robot: context.createGain(),
    alien: context.createGain(),
    megaphone: context.createGain(),
  }
  for (const name of Object.keys(routes) as VoiceFilter[]) {
    routes[name].gain.value = Number(name === initialFilter)
    routes[name].connect(send)
  }
  let denoiser: AudioNode | null = null
  input.connect(clean)
  clean.connect(bypass).connect(tone)
  clean.connect(lowCut).connect(lowMids).connect(clarity).connect(compressor).connect(makeup).connect(tone)
  tone.connect(routes.natural)
  tone.connect(ring).connect(routes.robot)
  tone.connect(vibrato).connect(routes.alien)
  tone.connect(horn).connect(drive).connect(hornLowPass).connect(routes.megaphone)
  send.connect(meter).connect(destination)
  carrier.start()
  wobble.start()

  return {
    meter,
    setDenoiser(node: AudioNode | null) {
      if (node === denoiser) return
      input.disconnect(denoiser ?? clean)
      denoiser?.disconnect(clean)
      denoiser = node
      if (node) input.connect(node).connect(clean)
      else input.connect(clean)
    },
    setStudio(enabled: boolean) {
      const now = context.currentTime
      makeup.gain.setTargetAtTime(enabled ? makeupGain : 0, now, 0.008)
      bypass.gain.setTargetAtTime(enabled ? 0 : 1, now, 0.008)
    },
    setFilter(filter: VoiceFilter) {
      const now = context.currentTime
      for (const name of Object.keys(routes) as VoiceFilter[]) {
        routes[name].gain.setTargetAtTime(Number(name === filter), now, 0.008)
      }
    },
    setTransmitting(enabled: boolean) {
      // Cut the processed output immediately so delayed effects cannot outlast mute.
      send.gain.setValueAtTime(enabled ? 0.9 : 0, context.currentTime)
    },
    disconnect() {
      send.gain.value = 0
      carrier.stop()
      wobble.stop()
      input.disconnect(denoiser ?? clean)
      denoiser?.disconnect(clean)
      for (const node of [clean, lowCut, lowMids, clarity, compressor, makeup, bypass, tone, send, meter,
        carrier, carrierDepth, ring, wobble, wobbleDepth, vibrato, horn, drive, hornLowPass,
        ...Object.values(routes)]) node.disconnect()
    },
  }
}

// Unity through normal speech levels, with a smooth knee for summed peaks.
export function createMixInput(context: AudioContext, destination: AudioNode) {
  const input = context.createGain()
  input.gain.value = 0.25
  const limiter = context.createWaveShaper()
  limiter.curve = Float32Array.from({ length: 4097 }, (_, i) => {
    const x = (i / 2048 - 1) * 4
    const peak = Math.abs(x)
    return peak <= 0.78 ? x : Math.sign(x) * (0.78 + 0.2 * Math.tanh((peak - 0.78) / 0.2))
  })
  input.connect(limiter).connect(destination)
  return input
}
