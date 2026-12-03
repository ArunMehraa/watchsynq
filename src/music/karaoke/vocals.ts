export const roots = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']
export const scales = ['Chromatic', 'Major', 'Natural minor', 'Pentatonic'] as const
export const spaces = {
  Dry: { wet: 0, duration: 0, delay: 0, cutoff: 0 },
  Studio: { wet: 0.15, duration: 0.65, delay: 0.020, cutoff: 6800 },
  'Concert Hall': { wet: 0.30, duration: 1.65, delay: 0.030, cutoff: 5200 },
  Arena: { wet: 0.45, duration: 2.6, delay: 0.040, cutoff: 4200 },
  Slapback: { wet: 0.22, duration: 0, delay: 0.095, cutoff: 3800 },
}
export type VocalSettings = { root: number; scale: typeof scales[number]; strength: number; shift: number; space: keyof typeof spaces; input: number; syncMs: number; monitor: boolean }
export const drySettings: VocalSettings = { root: 0, scale: 'Chromatic', strength: 0, shift: 0, space: 'Dry', input: 1, syncMs: 0, monitor: false }
export type Reading = { frequency: number; level: number }
export type StageAudio = {
  audienceSize: number
  singers: string[]
  master?: string
  monitorBacking?: boolean
  monitorLevels?: Record<string, number>
  volume: number
  inputDeviceId?: string
  settings: VocalSettings
  read: (peer: string, reading: Reading) => void
}
const modules = new WeakMap<AudioContext, Promise<void>>()
const reverbImpulses = new WeakMap<AudioContext, Map<number, AudioBuffer>>()

function reverbImpulse(context: AudioContext, duration: number) {
  const cache = reverbImpulses.get(context) ?? new Map<number, AudioBuffer>()
  reverbImpulses.set(context, cache)
  let impulse = cache.get(duration)
  if (!impulse) {
    impulse = context.createBuffer(2, Math.round(context.sampleRate * duration), context.sampleRate)
    for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
      const samples = impulse.getChannelData(channel)
      for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * Math.exp(-7 * i / samples.length)
    }
    cache.set(duration, impulse)
  }
  return impulse
}
export async function preparePitch(context: AudioContext) {
  let ready = modules.get(context)
  if (!ready) {
    ready = context.audioWorklet.addModule(import.meta.env.BASE_URL + 'audio/pitch-processor.js?v=2')
    modules.set(context, ready)
    void ready.catch(() => modules.delete(context))
  }
  return ready
}

export function pitchNode(context: AudioContext, read: (value: Reading) => void, analysisOnly = false) {
  const node = new AudioWorkletNode(context, 'singing-pitch', { numberOfInputs: 1, numberOfOutputs: analysisOnly ? 0 : 1, ...(analysisOnly ? {} : { outputChannelCount: [1] }) })
  node.port.onmessage = ({ data }) => read(data as Reading)
  return node
}
export function disposePitch(node: AudioWorkletNode) {
  node.port.onmessage = null
  node.port.postMessage(null)
  node.port.close()
  node.disconnect()
}

export function createSingingProcessor(context: AudioContext, source: AudioNode, output: AudioNode, read: (reading: Reading) => void, pitchReady: boolean) {
  const input = context.createGain()
  const filter = (type: BiquadFilterType, hz: number, q: number, db = 0) => {
    const node = context.createBiquadFilter()
    node.type = type
    node.frequency.value = hz
    node.Q.value = q
    node.gain.value = db
    return node
  }
  const rumble = filter('highpass', 80, Math.SQRT1_2)
  const pitch = pitchReady ? pitchNode(context, read) : undefined
  const lowMids = filter('peaking', 300, 1, -1.5)
  const presence = filter('peaking', 3800, 1, 1.8)
  const air = filter('highshelf', 11000, 0.7, 1.2)
  const sibilance = filter('bandpass', 7200, 1.2)
  const deEsser = pitchReady ? new AudioWorkletNode(context, 'vocal-deesser', {
    numberOfInputs: 2, outputChannelCount: [1],
  }) : undefined
  const compressor = context.createDynamicsCompressor()
  compressor.threshold.value = -20
  compressor.knee.value = 10
  compressor.ratio.value = 3.5
  compressor.attack.value = 0.005
  compressor.release.value = 0.25
  let space: ConvolverNode | undefined
  let preset: VocalSettings['space'] = 'Dry'
  const preDelay = context.createDelay(0.15)
  const damping = filter('lowpass', 6000, Math.SQRT1_2)
  const wet = context.createGain()
  const monitor = context.createGain()
  monitor.gain.value = 0
  const gate = context.createGain()
  const meter = context.createAnalyser()
  gate.gain.value = wet.gain.value = 0
  source.connect(input).connect(rumble)
  if (pitch) rumble.connect(pitch)
  const tunedVoice = pitch ?? rumble
  tunedVoice.connect(lowMids).connect(presence).connect(air)
  if (deEsser) {
    air.connect(deEsser)
    air.connect(sibilance).connect(deEsser, 0, 1)
    deEsser.connect(compressor)
  } else air.connect(compressor)
  compressor.connect(gate)
  compressor.connect(preDelay).connect(damping)
  gate.connect(monitor).connect(context.destination)
  wet.connect(gate)
  gate.connect(output)
  gate.connect(meter)
  const smooth = (p: AudioParam, value: number) => p.setTargetAtTime(value, context.currentTime, 0.008)
  return {
    meter,
    configure(s: VocalSettings) {
      if (s.space !== preset) {
        damping.disconnect()
        space?.disconnect()
        space = undefined
        preset = s.space
        const effect = spaces[preset]
        if (effect.wet) {
          preDelay.delayTime.value = effect.delay
          damping.frequency.value = effect.cutoff
          if (effect.duration) {
            space = context.createConvolver()
            space.buffer = reverbImpulse(context, effect.duration)
            damping.connect(space).connect(wet)
          } else damping.connect(wet)
        }
        smooth(wet.gain, effect.wet)
      }
      pitch?.port.postMessage({ shift: s.shift, scale: s.scale, root: s.root, strength: s.strength })
      smooth(input.gain, s.input)
      smooth(monitor.gain, s.monitor ? 0.35 : 0)
    },
    transmit(on: boolean) { gate.gain.value = on ? 1 : 0 },
    disconnect() {
      if (pitch) disposePitch(pitch)
      for (const n of [input, rumble, lowMids, presence, air, sibilance, compressor, preDelay, damping, wet, gate, monitor, meter]) n.disconnect()
      if (deEsser) disposePitch(deEsser)
      space?.disconnect()
    },
  }
}
