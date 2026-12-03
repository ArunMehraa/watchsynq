export type SpatialMode = 'off' | '3d' | '8d'

export type SpatialSettings = {
  mode: SpatialMode
  azimuth: number
  elevation: number
  distance: number
  intensity: number
  room: number
  orbitSeconds: number
  spread: number
}

export const DEFAULT_SPATIAL: SpatialSettings = {
  mode: 'off', azimuth: 0, elevation: 0, distance: 1.8,
  intensity: 75, room: 12, orbitSeconds: 12, spread: 28,
}

export const SPATIAL_SPEAKER_GAIN = 0.65
export const SPATIAL_WET_GAIN = 0.95
export const ORBIT_STEP_SECONDS = 0.025

export function speakerPosition(angle: number, channel: number, settings: SpatialSettings) {
  const radians = (angle + (channel === 0 ? -settings.spread : settings.spread)) * Math.PI / 180
  const elevation = settings.elevation * Math.PI / 180
  const horizontal = settings.distance * Math.cos(elevation)
  return {
    x: Math.sin(radians) * horizontal,
    y: Math.sin(elevation) * settings.distance,
    z: -Math.cos(radians) * horizontal,
  }
}

export function normalizeSpatial(value: Partial<SpatialSettings> | null | undefined): SpatialSettings {
  const number = (input: unknown, fallback: number, min: number, max: number) =>
    typeof input === 'number' && Number.isFinite(input) ? Math.max(min, Math.min(max, input)) : fallback
  return {
    mode: value?.mode === '3d' || value?.mode === '8d' ? value.mode : 'off',
    azimuth: number(value?.azimuth, 0, -180, 180),
    elevation: number(value?.elevation, 0, -45, 45),
    distance: number(value?.distance, 1.8, 1, 5),
    intensity: number(value?.intensity, 75, 0, 100),
    room: number(value?.room, 12, 0, 50),
    orbitSeconds: number(value?.orbitSeconds, 12, 4, 30),
    spread: number(value?.spread, 28, 0, 60),
  }
}

function smooth(param: AudioParam, value: number, context: AudioContext, time = 0.045) {
  const now = context.currentTime
  param.cancelScheduledValues(now)
  param.setTargetAtTime(value, now, time)
}

export function createRoomImpulse(context: BaseAudioContext): AudioBuffer {
  const length = Math.floor(context.sampleRate * 0.42)
  const buffer = context.createBuffer(2, length, context.sampleRate)
  let seed = 271828
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel)
    let lowpass = 0
    let energy = 0
    for (let index = 0; index < length; index++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const noise = seed / 0xffffffff * 2 - 1
      lowpass += (noise - lowpass) * 0.17
      const envelope = Math.exp(-index / (context.sampleRate * 0.085))
      data[index] = lowpass * envelope
      energy += data[index]! * data[index]!
    }
    const scale = 0.22 / Math.sqrt(Math.max(energy, 1e-12))
    for (let index = 0; index < length; index++) data[index] = data[index]! * scale
  }
  return buffer
}

export class SpatialAudioGraph {
  readonly input: GainNode
  private readonly context: AudioContext
  private readonly dry: GainNode
  private readonly stereoInput: GainNode
  private readonly split: ChannelSplitterNode
  private readonly channelGains: GainNode[]
  private readonly panners: PannerNode[]
  private readonly spatialBus: GainNode
  private readonly room: ConvolverNode
  private readonly roomGain: GainNode
  private readonly wet: GainNode
  private readonly onAngle: (angle: number) => void
  private settings: SpatialSettings = DEFAULT_SPATIAL
  private playing = false
  private connected = false
  private disconnectTimer: number | null = null
  private orbitTimer: number | null = null
  private readonly trackTime: () => number
  private scheduledUntil = 0
  private angle = 0

  constructor(context: AudioContext, output: AudioNode, onAngle: (angle: number) => void, trackTime: () => number) {
    this.trackTime = trackTime
    this.context = context
    this.onAngle = onAngle
    this.input = context.createGain()
    this.dry = context.createGain()
    this.stereoInput = context.createGain()
    this.stereoInput.channelCount = 2
    this.stereoInput.channelCountMode = 'explicit'
    this.stereoInput.channelInterpretation = 'speakers'
    this.split = context.createChannelSplitter(2)
    this.channelGains = [context.createGain(), context.createGain()]
    this.panners = [context.createPanner(), context.createPanner()]
    this.spatialBus = context.createGain()
    this.room = context.createConvolver()
    this.room.normalize = false
    this.room.buffer = createRoomImpulse(context)
    this.roomGain = context.createGain()
    this.wet = context.createGain()
    this.dry.gain.value = 1
    this.wet.gain.value = 0
    this.roomGain.gain.value = 0
    this.input.connect(this.dry).connect(output)
    this.wet.connect(output)
    this.stereoInput.connect(this.split)
    this.split.connect(this.channelGains[0]!, 0)
    this.split.connect(this.channelGains[1]!, 1)
    this.channelGains.forEach((gain, index) => {
      gain.gain.value = SPATIAL_SPEAKER_GAIN
      gain.connect(this.panners[index]!)
      const panner = this.panners[index]!
      panner.panningModel = 'HRTF'
      panner.distanceModel = 'inverse'
      panner.refDistance = 1
      panner.rolloffFactor = 0.18
      panner.maxDistance = 20
      panner.connect(this.spatialBus)
    })
    this.spatialBus.connect(this.wet)
    this.spatialBus.connect(this.room)
    this.room.connect(this.roomGain).connect(this.wet)
    this.position(0)
  }

  update(settings: SpatialSettings, playing: boolean) {
    const previousMode = this.settings.mode
    if (this.orbitTimer !== null) this.stopOrbit()
    this.settings = normalizeSpatial(settings)
    this.playing = playing
    const active = this.settings.mode !== 'off' && this.settings.intensity > 0
    if (this.disconnectTimer !== null) { window.clearTimeout(this.disconnectTimer); this.disconnectTimer = null }
    if (active && !this.connected) { this.input.connect(this.stereoInput); this.connected = true }
    const mix = active ? this.settings.intensity / 100 : 0
    smooth(this.dry.gain, 1 - mix, this.context)
    smooth(this.wet.gain, mix * SPATIAL_WET_GAIN, this.context)
    smooth(this.roomGain.gain, this.settings.room / 100 * 0.32, this.context)
    if (!active && this.connected) {
      this.disconnectTimer = window.setTimeout(() => {
        this.input.disconnect(this.stereoInput)
        this.connected = false
        this.disconnectTimer = null
      }, 300)
    }
    if (this.settings.mode === '3d' || (this.settings.mode === '8d' && previousMode !== '8d')) this.angle = this.settings.azimuth
    this.position(this.angle)
    if (active && this.settings.mode === '8d' && playing) this.startOrbit()
  }

  private position(degrees: number) {
    this.panners.forEach((panner, index) => {
      const point = speakerPosition(degrees, index, this.settings)
      smooth(panner.positionX, point.x, this.context, 0.065)
      smooth(panner.positionY, point.y, this.context, 0.065)
      smooth(panner.positionZ, point.z, this.context, 0.065)
    })
    this.onAngle(degrees)
  }

  private startOrbit() {
    if (this.orbitTimer !== null) return
    this.scheduledUntil = this.context.currentTime
    this.scheduleOrbit()
    this.orbitTimer = window.setInterval(() => this.scheduleOrbit(), 50)
  }

  private scheduleOrbit() {
    if (!this.playing || this.settings.mode !== '8d') return
    const now = this.context.currentTime
    const currentAngle = this.settings.azimuth + this.trackTime() * 360 / this.settings.orbitSeconds
    this.angle = ((currentAngle + 180) % 360 + 360) % 360 - 180
    this.onAngle(this.angle)
    const horizon = now + 0.15
    for (let at = Math.max(now + ORBIT_STEP_SECONDS, this.scheduledUntil + ORBIT_STEP_SECONDS); at <= horizon + 0.0001; at += ORBIT_STEP_SECONDS) {
      const angle = currentAngle + (at - now) * 360 / this.settings.orbitSeconds
      this.panners.forEach((panner, index) => {
        const point = speakerPosition(angle, index, this.settings)
        panner.positionX.linearRampToValueAtTime(point.x, at)
        panner.positionY.linearRampToValueAtTime(point.y, at)
        panner.positionZ.linearRampToValueAtTime(point.z, at)
      })
      this.scheduledUntil = at
    }
  }

  private stopOrbit() {
    if (this.orbitTimer !== null) {
      const angle = this.settings.azimuth + this.trackTime() * 360 / this.settings.orbitSeconds
      this.angle = ((angle + 180) % 360 + 360) % 360 - 180
      window.clearInterval(this.orbitTimer)
      this.orbitTimer = null
    }
  }

  dispose() {
    this.stopOrbit()
    if (this.disconnectTimer !== null) window.clearTimeout(this.disconnectTimer)
    this.input.disconnect()
    this.dry.disconnect()
    this.stereoInput.disconnect()
    this.split.disconnect()
    this.channelGains.forEach(node => node.disconnect())
    this.panners.forEach(node => node.disconnect())
    this.spatialBus.disconnect()
    this.room.disconnect()
    this.roomGain.disconnect()
    this.wet.disconnect()
  }
}
