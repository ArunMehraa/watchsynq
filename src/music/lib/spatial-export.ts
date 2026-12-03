import { createRoomImpulse, normalizeSpatial, ORBIT_STEP_SECONDS, speakerPosition, SPATIAL_SPEAKER_GAIN, SPATIAL_WET_GAIN, type SpatialSettings } from './spatial'

const MAX_WAV_BYTES = 256 * 1024 * 1024

function outputRate(sourceRate?: number): number {
  return sourceRate && Number.isFinite(sourceRate) && sourceRate >= 8000 && sourceRate <= 192000
    ? Math.round(sourceRate) : 48000
}

function encodeWav24(buffer: AudioBuffer): { file: Blob; peakGainDb: number } {
  const channels = [buffer.getChannelData(0), buffer.getChannelData(1)]
  const frames = buffer.length
  const dataBytes = frames * 6
  if (dataBytes > MAX_WAV_BYTES || dataBytes > 0xffffffff - 36) {
    throw new Error('This song is too long for a single browser WAV export. Try a shorter file.')
  }
  let peak = 0
  for (const channel of channels) for (const sample of channel) peak = Math.max(peak, Math.abs(sample))
  const gain = peak > 0.98 ? 0.98 / peak : 1
  const bytes = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(bytes)
  const ascii = (at: number, value: string) => { for (let index = 0; index < value.length; index++) view.setUint8(at + index, value.charCodeAt(index)) }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 2, true)
  view.setUint32(24, buffer.sampleRate, true)
  view.setUint32(28, buffer.sampleRate * 6, true)
  view.setUint16(32, 6, true)
  view.setUint16(34, 24, true)
  ascii(36, 'data')
  view.setUint32(40, dataBytes, true)
  let seed = 314159265
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000 }
  let offset = 44
  for (let frame = 0; frame < frames; frame++) {
    for (const channel of channels) {
      const dither = random() - random()
      const normalized = Math.max(-1, Math.min(1 - 1 / 8388608, channel[frame]! * gain))
      const sample = Math.max(-8388608, Math.min(8388607, Math.round(normalized * 8388608 + dither)))
      view.setUint8(offset++, sample & 255)
      view.setUint8(offset++, sample >> 8 & 255)
      view.setUint8(offset++, sample >> 16 & 255)
    }
  }
  return { file: new Blob([bytes], { type: 'audio/wav' }), peakGainDb: 20 * Math.log10(gain) }
}

export async function renderSpatialWav(sourceFile: Blob, sourceRate: number | undefined, value: SpatialSettings): Promise<{ file: Blob; sampleRate: number; peakGainDb: number }> {
  const settings = normalizeSpatial(value)
  if (settings.mode === 'off') throw new Error('Choose 3D or 8D mode before exporting.')
  const sampleRate = outputRate(sourceRate)
  const decoder = new OfflineAudioContext(2, 1, sampleRate)
  const decoded = await decoder.decodeAudioData(await sourceFile.arrayBuffer())
  const tailFrames = settings.room > 0 ? Math.ceil(sampleRate * 0.42) : 0
  const frames = decoded.length + tailFrames
  if (frames * 6 > MAX_WAV_BYTES) throw new Error('This song is too long for a single browser WAV export. Try a shorter file.')
  const context = new OfflineAudioContext(2, frames, sampleRate)
  const source = context.createBufferSource()
  source.buffer = decoded
  const dry = context.createGain()
  const stereoInput = context.createGain()
  stereoInput.channelCount = 2
  stereoInput.channelCountMode = 'explicit'
  stereoInput.channelInterpretation = 'speakers'
  const splitter = context.createChannelSplitter(2)
  const bus = context.createGain()
  const wet = context.createGain()
  const convolver = context.createConvolver()
  convolver.normalize = false
  convolver.buffer = createRoomImpulse(context)
  const roomGain = context.createGain()
  const mix = settings.intensity / 100
  dry.gain.value = 1 - mix
  wet.gain.value = mix * SPATIAL_WET_GAIN
  roomGain.gain.value = settings.room / 100 * 0.32
  source.connect(dry).connect(context.destination)
  source.connect(stereoInput).connect(splitter)
  wet.connect(context.destination)
  bus.connect(wet)
  bus.connect(convolver).connect(roomGain).connect(wet)
  const panners = [context.createPanner(), context.createPanner()]
  panners.forEach((panner, index) => {
    const gain = context.createGain()
    gain.gain.value = SPATIAL_SPEAKER_GAIN
    splitter.connect(gain, index)
    gain.connect(panner).connect(bus)
    panner.panningModel = 'HRTF'
    panner.distanceModel = 'inverse'
    panner.refDistance = 1
    panner.rolloffFactor = 0.18
    panner.maxDistance = 20
  })
  const schedulePosition = (degrees: number, at: number, first: boolean) => {
    panners.forEach((panner, index) => {
      const point = speakerPosition(degrees, index, settings)
      if (first) {
        panner.positionX.setValueAtTime(point.x, at)
        panner.positionY.setValueAtTime(point.y, at)
        panner.positionZ.setValueAtTime(point.z, at)
      } else {
        panner.positionX.linearRampToValueAtTime(point.x, at)
        panner.positionY.linearRampToValueAtTime(point.y, at)
        panner.positionZ.linearRampToValueAtTime(point.z, at)
      }
    })
  }
  if (settings.mode === '3d') schedulePosition(settings.azimuth, 0, true)
  else {
    const points = Math.ceil(decoded.duration / ORBIT_STEP_SECONDS)
    for (let index = 0; index <= points; index++) {
      const at = Math.min(decoded.duration, index * ORBIT_STEP_SECONDS)
      schedulePosition(settings.azimuth + at * 360 / settings.orbitSeconds, at, index === 0)
    }
  }
  source.start(0)
  const rendered = await context.startRendering()
  const { file, peakGainDb } = encodeWav24(rendered)
  return { file, sampleRate, peakGainDb }
}
