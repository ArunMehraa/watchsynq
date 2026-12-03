export type Cue = { start: number; end: number; text: string }
export type SubtitleTrack = { source: string; cues: Cue[] }
export type StageEffects = { brightness: number; contrast: number; sharpness: number; oled: boolean; ambient: boolean; captions: boolean; captionSize: number; captionOffset: number }

export const defaultEffects: StageEffects = {
  brightness: 100, contrast: 100, sharpness: 0, oled: false, ambient: false, captions: true, captionSize: 22, captionOffset: 0,
}

function seconds(value: string) {
  const parts = value.replace(',', '.').split(':').map(Number)
  return parts.reduce((time, part) => time * 60 + part, 0)
}

export function parseSubtitles(input: string): Cue[] {
  return input.replace(/^\uFEFF/, '').replace(/\r/g, '').trim().split(/\n[ \t]*\n/).flatMap(block => {
    const lines = block.split('\n')
    if (/^(NOTE|STYLE|REGION|WEBVTT)(\s|$)/.test(lines[0] ?? '')) return []
    const index = lines.findIndex(line => line.includes('-->'))
    const times = /^\s*((?:\d+:)?\d{2}:\d{2}[.,]\d{3})\s*-->\s*((?:\d+:)?\d{2}:\d{2}[.,]\d{3})(?:\s.*)?$/.exec(lines[index] ?? '')
    if (!times?.[1] || !times[2]) return []
    const start = seconds(times[1])
    const end = seconds(times[2])
    const text = lines.slice(index + 1).join('\n').replace(/<[^>]*>/g, '').trim().slice(0, 600)
    return end > start && text ? [{ start, end, text }] : []
  }).sort((a, b) => a.start - b.start)
}

export function stageStyle(effects: StageEffects) {
  return { filter: `brightness(${effects.brightness}%) contrast(${effects.contrast}%)${effects.sharpness > 0 ? ' url(#synq-sharpness)' : ''}` }
}
