// Causal, two-grain overlap-add shifter. The analysis window looks only at
// past input. Voiced grains follow two detected pitch periods.
class SingingPitchProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.history = new Float32Array(8192)
    this.analysis = new Float32Array(1024)
    this.write = this.down = this.count = this.sum = this.phase = this.energy = 0
    this.window = this.targetWindow = Math.round(sampleRate * 0.020)
    this.reportEvery = Math.round(sampleRate / 40)
    this.ratio = 1
    this.target = 1
    this.mix = 0
    this.config = { root: 0, scale: 'Chromatic', strength: 0, shift: 0 }
    this.alive = true
    this.port.onmessage = ({ data }) => {
      if (data === null) this.alive = false
      else this.config = data
    }
  }

  pitch() {
    const rate = sampleRate / 4
    const maxLag = Math.min(384, Math.ceil(rate / 65))
    const size = maxLag + 8
    let previous = 1, before = 1, cumulative = 0
    // YIN cumulative mean normalized difference on a decimated vocal band.
    for (let lag = 1; lag <= maxLag; lag++) {
      let difference = 0
      for (let i = 0; i < size; i++) {
        const index = this.down - 1 - i
        const delta = this.analysis[index & 1023] - this.analysis[(index - lag) & 1023]
        difference += delta * delta
      }
      cumulative += difference
      const value = cumulative > 0 ? difference * lag / cumulative : 1
      if (lag > rate / 1200 && previous < 0.16 && previous <= before && previous < value) {
        const adjustment = (before - value) / (2 * (before + value - 2 * previous))
        return rate / (lag - 1 + adjustment)
      }
      before = previous
      previous = value
    }
    return 0
  }

  analyze() {
    const level = Math.sqrt(this.energy / this.reportEvery)
    const frequency = level > 0.005 ? this.pitch() : 0
    if (frequency) this.targetWindow = Math.min(this.history.length - 4,
      Math.max(sampleRate * 0.010, 2 * sampleRate / frequency))
    const { root, scale, strength, shift } = this.config
    let correction = 0
    if (frequency && strength) {
      const note = 69 + 12 * Math.log2(frequency / 440)
      const allowed = SingingPitchProcessor.scales[scale]
      let distance = Infinity
      for (let n = Math.round(note) - 6; n <= Math.round(note) + 6; n++) {
        if (allowed && !allowed.includes(((n - root) % 12 + 12) % 12)) continue
        if (Math.abs(n - note) < distance) {
          distance = Math.abs(n - note)
          correction = (n - note) * strength
        }
      }
    }
    this.target = 2 ** ((shift + correction) / 12)
    this.port.postMessage({ frequency, level })
    this.energy = this.count = 0
  }

  grain(phase) {
    const head = this.write - 2 - phase * this.window
    const i = Math.floor(head)
    return this.history[i & 8191] + (head - i) * (this.history[(i + 1) & 8191] - this.history[i & 8191])
  }

  process(inputs, outputs) {
    const input = inputs[0]?.[0], out = outputs[0]?.[0]
    if (!this.alive) return false
    const length = out?.length ?? input?.length ?? 0
    const glide = this.config.strength === 1 ? 0.008 : this.config.strength === 0.7 ? 0.028 : 0.055
    const slew = 1 - Math.exp(-1 / (sampleRate * glide))
    for (let i = 0; i < length; i++) {
      const x = input ? input[i] : 0
      this.history[this.write & 8191] = x
      this.sum += x
      if ((this.write & 3) === 3) {
        this.analysis[this.down++ & 1023] = this.sum * 0.25
        this.sum = 0
      }
      this.energy += x * x
      if (++this.count >= this.reportEvery) this.analyze()
      if (!out) { this.write++; continue }
      this.ratio += (this.target - this.ratio) * slew
      const shifting = Math.abs(this.target - 1) > 0.0001
      if (!shifting && this.mix < 0.0001) {
        this.mix = 0
        out[i] = x
        this.write++
        continue
      }
      this.window += (this.targetWindow - this.window) * slew
      this.phase += (1 - this.ratio) / this.window
      this.phase -= Math.floor(this.phase)
      const paired = (this.phase + 0.5) % 1
      const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * this.phase)
      this.mix += ((shifting ? 1 : 0) - this.mix) * 0.008
      out[i] = x + this.mix * (w * this.grain(this.phase) + (1 - w) * this.grain(paired) - x)
      this.write++
    }
    return true
  }
}
SingingPitchProcessor.scales = { Major: [0,2,4,5,7,9,11], 'Natural minor': [0,2,3,5,7,8,10], Pentatonic: [0,2,4,7,9] }
registerProcessor('singing-pitch', SingingPitchProcessor)

// The second input is a band-pass detector. Only strong sibilants reduce gain.
class VocalDeEsser extends AudioWorkletProcessor {
  constructor() {
    super()
    this.alive = true
    this.port.onmessage = ({ data }) => { if (data === null) this.alive = false }
    this.envelope = 0
    this.attack = Math.exp(-1 / (sampleRate * 0.001))
    this.release = Math.exp(-1 / (sampleRate * 0.045))
  }

  process(inputs, outputs) {
    if (!this.alive) return false
    const voice = inputs[0]?.[0], band = inputs[1]?.[0], out = outputs[0][0]
    for (let i = 0; i < out.length; i++) {
      const level = Math.abs(band?.[i] ?? 0)
      const coefficient = level > this.envelope ? this.attack : this.release
      this.envelope = level + coefficient * (this.envelope - level)
      const gain = 1 / (1 + 4 * Math.max(0, this.envelope - 0.06))
      out[i] = (voice?.[i] ?? 0) * Math.max(0.63, gain)
    }
    return true
  }
}
registerProcessor('vocal-deesser', VocalDeEsser)
