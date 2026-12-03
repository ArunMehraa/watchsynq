export const EQ_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const

export type EqualizerSettings = {
  enabled: boolean
  gains: number[]
  parametric: {
    enabled: boolean
    frequency: number
    gain: number
    q: number
  }
}

export type EqualizerProfile = {
  id: string
  name: string
  settings: EqualizerSettings
}

export const FLAT_EQ: EqualizerSettings = {
  enabled: true,
  gains: Array(10).fill(0),
  parametric: { enabled: false, frequency: 1000, gain: 0, q: 1 },
}

export const EQ_PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  'Bass Boost': [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
  'Treble Boost': [0, 0, 0, 0, 0, 0, 1, 3, 5, 5],
  Vocal: [-2, -1, 0, 0, 1, 3, 4, 2, 0, -1],
  Classical: [2, 1, 0, 0, 0, 0, 1, 2, 2, 1],
  Electronic: [5, 4, 2, 0, -1, 0, 1, 3, 4, 3],
  Jazz: [2, 1, 0, 1, 2, 1, 1, 2, 1, 0],
  Rock: [3, 2, 1, -1, -2, 1, 3, 3, 2, 1],
  Acoustic: [0, 0, 1, 2, 2, 1, 1, 2, 1, 0],
}

export function eqHasChanges(settings: EqualizerSettings): boolean {
  return settings.enabled && (settings.gains.some(value => value !== 0) || (settings.parametric.enabled && settings.parametric.gain !== 0))
}

export function eqBoostDb(settings: EqualizerSettings): number {
  if (!settings.enabled) return 0
  let boost = 0
  settings.gains.forEach((gain, index) => {
    const adjacent = Math.max(0, settings.gains[index - 1] || 0, settings.gains[index + 1] || 0)
    boost = Math.max(boost, gain + adjacent * 0.35)
  })
  if (settings.parametric.enabled) boost += Math.max(0, settings.parametric.gain)
  return Math.max(0, boost)
}

export function normalizeEqualizer(saved: EqualizerSettings | undefined): EqualizerSettings {
  if (!saved) return { ...FLAT_EQ, gains: [...FLAT_EQ.gains], parametric: { ...FLAT_EQ.parametric } }
  return {
    enabled: saved.enabled !== false,
    gains: EQ_FREQUENCIES.map((_, index) => Math.max(-12, Math.min(12, Number(saved.gains?.[index]) || 0))),
    parametric: {
      enabled: !!saved.parametric?.enabled,
      frequency: Math.max(20, Math.min(20000, Number(saved.parametric?.frequency) || 1000)),
      gain: Math.max(-12, Math.min(12, Number(saved.parametric?.gain) || 0)),
      q: Math.max(0.3, Math.min(8, Number(saved.parametric?.q) || 1)),
    },
  }
}
