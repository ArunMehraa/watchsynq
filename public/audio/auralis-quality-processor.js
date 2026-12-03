class AuralisQualityProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'width', defaultValue: 1, minValue: 1, maxValue: 1.65, automationRate: 'a-rate' },
      { name: 'leveling', defaultValue: 0, minValue: 0, maxValue: 1, automationRate: 'a-rate' },
    ]
  }

  constructor() {
    super()
    this.delayLength = Math.max(1, Math.ceil(sampleRate * 0.005))
    this.leftDelay = new Float32Array(this.delayLength)
    this.rightDelay = new Float32Array(this.delayLength)
    this.delayIndex = 0
    this.rmsPower = 0.015
    this.levelGain = 1
    this.limiterGain = 1
    this.rmsCoefficient = Math.exp(-1 / (sampleRate * 0.4))
    this.levelCoefficient = Math.exp(-1 / (sampleRate * 0.25))
    this.releaseCoefficient = 1 - Math.exp(-1 / (sampleRate * 0.12))
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0]
    const output = outputs[0]
    if (!output || output.length < 2) return true
    const leftIn = input && input[0]
    const rightIn = input && (input[1] || input[0])
    const leftOut = output[0]
    const rightOut = output[1]
    const widths = parameters.width
    const levelings = parameters.leveling
    for (let i = 0; i < leftOut.length; i++) {
      const left = leftIn ? leftIn[i] : 0
      const right = rightIn ? rightIn[i] : 0
      const width = widths.length === 1 ? widths[0] : widths[i]
      const leveling = levelings.length === 1 ? levelings[0] : levelings[i]
      const mid = (left + right) * 0.5
      const side = (left - right) * 0.5 * width
      const wideLeft = mid + side
      const wideRight = mid - side

      const power = (wideLeft * wideLeft + wideRight * wideRight) * 0.5
      this.rmsPower = this.rmsCoefficient * this.rmsPower + (1 - this.rmsCoefficient) * power
      const rms = Math.sqrt(Math.max(this.rmsPower, 1e-8))
      const targetGain = Math.max(0.72, Math.min(1.6, 0.12 / rms))
      const desiredLevelGain = 1 + (targetGain - 1) * leveling
      this.levelGain = this.levelCoefficient * this.levelGain + (1 - this.levelCoefficient) * desiredLevelGain
      const processedLeft = wideLeft * this.levelGain
      const processedRight = wideRight * this.levelGain

      const peak = Math.max(Math.abs(processedLeft), Math.abs(processedRight), 1e-8)
      const ceiling = 0.89
      const desiredLimiterGain = Math.min(1, ceiling / peak)
      if (desiredLimiterGain < this.limiterGain) this.limiterGain = desiredLimiterGain
      else this.limiterGain += (desiredLimiterGain - this.limiterGain) * this.releaseCoefficient

      const index = this.delayIndex
      const delayedLeft = this.leftDelay[index]
      const delayedRight = this.rightDelay[index]
      this.leftDelay[index] = processedLeft
      this.rightDelay[index] = processedRight
      this.delayIndex = index + 1 === this.delayLength ? 0 : index + 1
      const delayedPeak = Math.max(Math.abs(delayedLeft), Math.abs(delayedRight), 1e-8)
      const safeGain = Math.min(this.limiterGain, ceiling / delayedPeak)
      leftOut[i] = delayedLeft * safeGain
      rightOut[i] = delayedRight * safeGain
    }
    return true
  }
}

registerProcessor('auralis-quality', AuralisQualityProcessor)
