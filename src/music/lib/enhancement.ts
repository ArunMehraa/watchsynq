import { EQ_FREQUENCIES, eqBoostDb, eqHasChanges, type EqualizerSettings } from './equalizer'

export type EnhancerSettings = {
  subBass: number
  bass: number
  vocals: number
  treble: number
  warmth: number
  brightness: number
  width: number
  compression: number
  leveling: number
}

export type ComparisonMode = 'original' | 'processed'

export const FLAT_SETTINGS: EnhancerSettings = {
  subBass: 0, bass: 0, vocals: 0, treble: 0, warmth: 0,
  brightness: 0, width: 0, compression: 0, leveling: 0,
}

export const ENHANCER_PRESETS: Record<string, EnhancerSettings> = {
  Audiophile: { subBass: 12, bass: 10, vocals: 12, treble: 12, warmth: 5, brightness: 5, width: 12, compression: 0, leveling: 0 },
  'Deep Bass': { subBass: 68, bass: 55, vocals: 0, treble: 6, warmth: 12, brightness: 0, width: 10, compression: 20, leveling: 0 },
  'Crystal Clear': { subBass: 0, bass: 5, vocals: 38, treble: 25, warmth: 0, brightness: 30, width: 10, compression: 0, leveling: 0 },
  'Vocal Focus': { subBass: 0, bass: 0, vocals: 65, treble: 12, warmth: 5, brightness: 8, width: 0, compression: 10, leveling: 0 },
  'Warm Sound': { subBass: 8, bass: 20, vocals: 5, treble: 0, warmth: 58, brightness: 0, width: 0, compression: 0, leveling: 0 },
  'Studio Reference': { ...FLAT_SETTINGS },
  Cinematic: { subBass: 42, bass: 32, vocals: 25, treble: 20, warmth: 16, brightness: 8, width: 38, compression: 20, leveling: 18 },
  Balanced: { subBass: 8, bass: 12, vocals: 12, treble: 10, warmth: 8, brightness: 5, width: 8, compression: 0, leveling: 0 },
}

export function hasProcessing(settings: EnhancerSettings): boolean {
  return Object.values(settings).some(value => value > 0)
}

export function headroomDb(settings: EnhancerSettings, equalizer?: EqualizerSettings): number {
  const low = settings.subBass * 0.09 + settings.bass * 0.08 + settings.warmth * 0.04
  const high = settings.vocals * 0.05 + settings.treble * 0.06 + settings.brightness * 0.04
  const width = settings.width * 0.025
  const eqBoost = equalizer ? eqBoostDb(equalizer) : 0
  return Math.min(12, (Math.max(low, high) + eqBoost) * 0.55 + width * 0.4 + 0.5)
}

function smooth(param: AudioParam, value: number, context: AudioContext, timeConstant = 0.025) {
  const now = context.currentTime
  param.cancelScheduledValues(now)
  param.setTargetAtTime(value, now, timeConstant)
}

type FilterSpec = { type: BiquadFilterType; frequency: number; q?: number; gain: keyof EnhancerSettings; maxDb: number }

const FILTERS: FilterSpec[] = [
  { type: 'lowshelf', frequency: 48, gain: 'subBass', maxDb: 9 },
  { type: 'lowshelf', frequency: 125, gain: 'bass', maxDb: 8 },
  { type: 'peaking', frequency: 280, q: 0.8, gain: 'warmth', maxDb: 4 },
  { type: 'peaking', frequency: 2400, q: 0.9, gain: 'vocals', maxDb: 5 },
  { type: 'highshelf', frequency: 5300, gain: 'treble', maxDb: 6 },
  { type: 'highshelf', frequency: 9800, gain: 'brightness', maxDb: 4 },
]

export class AudioEnhancementGraph {
  private readonly context: AudioContext
  private readonly source: AudioNode
  private readonly bypass: GainNode
  private readonly processed: GainNode
  readonly originalAnalyser: AnalyserNode
  readonly processedAnalyser: AnalyserNode
  private readonly inputGain: GainNode
  private readonly filters: BiquadFilterNode[]
  private readonly eqFilters: BiquadFilterNode[]
  private readonly parametric: BiquadFilterNode
  private readonly compressor: DynamicsCompressorNode
  private worklet: AudioWorkletNode | null = null
  private connected = false
  private processedConnected = false
  private ready = false
  private disposed = false
  private disconnectTimer: number | null = null

  constructor(context: AudioContext, source: AudioNode, destination: AudioNode) {
    this.context = context
    this.source = source
    this.bypass = context.createGain()
    this.processed = context.createGain()
    this.originalAnalyser = context.createAnalyser()
    this.processedAnalyser = context.createAnalyser()
    this.originalAnalyser.fftSize = 2048
    this.processedAnalyser.fftSize = 2048
    this.originalAnalyser.smoothingTimeConstant = 0.72
    this.processedAnalyser.smoothingTimeConstant = 0.72
    this.inputGain = context.createGain()
    this.filters = FILTERS.map(spec => {
      const filter = context.createBiquadFilter()
      filter.type = spec.type
      filter.frequency.value = spec.frequency
      if (spec.q) filter.Q.value = spec.q
      filter.gain.value = 0
      return filter
    })
    this.eqFilters = EQ_FREQUENCIES.map(frequency => {
      const filter = context.createBiquadFilter()
      filter.type = 'peaking'
      filter.frequency.value = frequency
      filter.Q.value = 1.4
      filter.gain.value = 0
      return filter
    })
    this.parametric = context.createBiquadFilter()
    this.parametric.type = 'peaking'
    this.parametric.frequency.value = 1000
    this.parametric.Q.value = 1
    this.parametric.gain.value = 0
    this.compressor = context.createDynamicsCompressor()
    this.compressor.threshold.value = -6
    this.compressor.knee.value = 12
    this.compressor.ratio.value = 1
    this.compressor.attack.value = 0.008
    this.compressor.release.value = 0.18
    this.bypass.gain.value = 1
    this.processed.gain.value = 0
    source.connect(this.originalAnalyser)
    this.originalAnalyser.connect(this.bypass)
    this.bypass.connect(destination)
    this.processed.connect(destination)
    this.processedAnalyser.connect(this.processed)
  }

  async initialize(onFailure: () => void): Promise<void> {
    await this.context.audioWorklet.addModule('/audio/auralis-quality-processor.js')
    if (this.disposed) return
    const worklet = new AudioWorkletNode(this.context, 'auralis-quality', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
    })
    worklet.onprocessorerror = () => {
      this.ready = false
      const now = this.context.currentTime
      this.bypass.gain.cancelScheduledValues(now)
      this.processed.gain.cancelScheduledValues(now)
      this.bypass.gain.setValueAtTime(1, now)
      this.processed.gain.setValueAtTime(0, now)
      this.setEnabled(false)
      onFailure()
    }
    this.worklet = worklet
    let node: AudioNode = this.inputGain
    for (const filter of this.filters) { node.connect(filter); node = filter }
    for (const filter of this.eqFilters) { node.connect(filter); node = filter }
    node.connect(this.parametric)
    node = this.parametric
    node.connect(this.compressor)
    this.compressor.connect(worklet)
    this.ready = true
  }

  update(settings: EnhancerSettings, equalizer: EqualizerSettings, blend: number, compareVisible: boolean): void {
    if (!this.ready || !this.worklet) return
    FILTERS.forEach((spec, index) => smooth(this.filters[index]!.gain, settings[spec.gain] / 100 * spec.maxDb, this.context))
    this.eqFilters.forEach((filter, index) => smooth(filter.gain, equalizer.enabled ? (equalizer.gains[index] ?? 0) : 0, this.context))
    smooth(this.parametric.frequency, equalizer.parametric.frequency, this.context, 0.04)
    smooth(this.parametric.Q, equalizer.parametric.q, this.context, 0.04)
    smooth(this.parametric.gain, equalizer.enabled && equalizer.parametric.enabled ? equalizer.parametric.gain : 0, this.context)
    smooth(this.inputGain.gain, Math.pow(10, -headroomDb(settings, equalizer) / 20), this.context, 0.04)
    smooth(this.compressor.threshold, -6 - settings.compression * 0.23, this.context)
    smooth(this.compressor.ratio, 1 + settings.compression * 0.045, this.context)
    const width = this.worklet.parameters.get('width')
    const leveling = this.worklet.parameters.get('leveling')
    if (width) smooth(width, 1 + settings.width * 0.0065, this.context)
    if (leveling) smooth(leveling, settings.leveling / 100, this.context, 0.08)
    const changed = hasProcessing(settings) || eqHasChanges(equalizer)
    const mix = Math.max(0, Math.min(1, blend / 100))
    this.setEnabled(changed && (mix > 0 || compareVisible), changed ? mix : 0)
  }

  private setEnabled(enabled: boolean, mix = 0): void {
    if (this.disconnectTimer !== null) { window.clearTimeout(this.disconnectTimer); this.disconnectTimer = null }
    if (enabled && !this.processedConnected && this.worklet) {
      this.worklet.connect(this.processedAnalyser)
      this.processedConnected = true
    }
    if (enabled && !this.connected) { this.source.connect(this.inputGain); this.connected = true }
    smooth(this.bypass.gain, enabled ? 1 - mix : 1, this.context, 0.035)
    smooth(this.processed.gain, enabled ? mix : 0, this.context, 0.035)
    if (!enabled && (this.connected || this.processedConnected)) {
      this.disconnectTimer = window.setTimeout(() => {
        if (this.connected) { this.source.disconnect(this.inputGain); this.connected = false }
        if (this.processedConnected && this.worklet) { this.worklet.disconnect(this.processedAnalyser); this.processedConnected = false }
        this.disconnectTimer = null
      }, 250)
    }
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.ready = false
    if (this.disconnectTimer !== null) window.clearTimeout(this.disconnectTimer)
    if (this.connected) this.source.disconnect(this.inputGain)
    this.source.disconnect(this.originalAnalyser)
    this.originalAnalyser.disconnect()
    this.processedAnalyser.disconnect()
    this.bypass.disconnect()
    this.processed.disconnect()
    this.inputGain.disconnect()
    this.filters.forEach(filter => filter.disconnect())
    this.eqFilters.forEach(filter => filter.disconnect())
    this.parametric.disconnect()
    this.compressor.disconnect()
    if (this.worklet) {
      this.worklet.onprocessorerror = null
      this.worklet.disconnect()
    }
  }
}
