import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'

export function parseLrc(text: string) {
  const offset = Number(/\[offset:([+-]?\d+)\]/i.exec(text)?.[1] || 0)
  return text.split(/\r?\n/).flatMap(line => {
    const words = line.replace(/\[.*?\]/g, '').trim()
    return [...line.matchAll(/\[(\d+):(\d{2}(?:\.\d+)?)\]/g)].map(match => ({
      timeMs: (Number(match[1]) * 60 + Number(match[2])) * 1000 - offset, text: words,
    }))
  }).sort((a, b) => a.timeMs - b.timeMs)
}

export function lyricFrame(lines: ReturnType<typeof parseLrc>, position: number) {
  const elapsed = position * 1000
  const next = lines.findIndex(line => line.timeMs > elapsed)
  const active = (next < 0 ? lines.length : next) - 1
  const cue = lines[active]
  const gap = next >= 0 && (cue ? elapsed - cue.timeMs >= 6000 : (lines[next]?.timeMs ?? 0) > 6000)
  return { active, gap, preview: gap ? undefined : cue?.text }
}

export function Lyrics({ text, position, playing, reducedMotion, immersive = false, onSeek }: {
  immersive?: boolean; text: string; position: number; playing: boolean; reducedMotion: boolean; onSeek?: (position: number) => void
}) {
  const lines = useMemo(() => parseLrc(text), [text])
  const { active, gap } = lyricFrame(lines, position)
  const [manual, setManual] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  useLayoutEffect(() => () => window.clearTimeout(timer.current), [])
  const list = useRef<HTMLDivElement>(null)
  const scrollFrame = useRef(0)
  const [viewport, setViewport] = useState(0)
  useLayoutEffect(() => {
    const box = list.current
    if (!box || !immersive) return
    const observer = new ResizeObserver(() => setViewport(value => value + 1))
    observer.observe(box)
    return () => observer.disconnect()
  }, [immersive, lines.length])
  const previous = useRef<{ text: string; active: number; viewport: number } | null>(null)
  const stopScroll = useCallback(() => cancelAnimationFrame(scrollFrame.current), [])
  useLayoutEffect(() => {
    const box = list.current
    const last = previous.current
    if (manual) { previous.current = null; return }
    previous.current = { text, active, viewport }
    if (!box || (last?.text === text && last.active === active && last.viewport === viewport)) return
    const cueIndex = immersive && gap && active < 0 ? -1 : Math.max(0, active)
    const line = box.querySelector<HTMLElement>(`[data-cue="${cueIndex}"]`)
    const center = line ? line.offsetTop + line.offsetHeight / 2 - box.clientHeight * (immersive ? .45 : .5) : 0
    const target = Math.max(0, Math.min(box.scrollHeight - box.clientHeight, center))
    const from = box.scrollTop
    const distance = target - from
    const smooth = playing && !reducedMotion && last?.text === text && (immersive || active > last.active) &&
      Math.abs(distance) < box.clientHeight &&
      !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (!smooth || Math.abs(distance) < 1) {
      box.scrollTop = target
      return
    }

    const started = performance.now()
    const advance = (now: number) => {
      const time = Math.min(1, Math.max(0, (now - started) / (immersive ? 500 : 520)))
      const eased = immersive ? 1 - (1 - time) ** 3 : time * time * (3 - 2 * time)
      box.scrollTop = from + distance * eased
      if (time < 1) scrollFrame.current = requestAnimationFrame(advance)
    }
    scrollFrame.current = requestAnimationFrame(advance)
    return stopScroll
  }, [active, text, playing, reducedMotion, stopScroll, manual, immersive, viewport, gap])
  if (!lines.length) return <p className="now-playing-plain-lyrics">{text}</p>
  function browse() {
    stopScroll()
    if (!immersive) return
    setManual(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setManual(false), 5000)
  }
  return <><div ref={list} className="now-playing-lines" data-playing={playing && !reducedMotion ? true : undefined}
    aria-label="Synchronized lyrics" tabIndex={0} onWheel={browse} onTouchMove={browse} onPointerDown={event => {
      if (event.target === event.currentTarget) browse()
    }} onKeyDown={event => { if (['ArrowUp','ArrowDown','PageUp','PageDown','Home','End','Tab'].includes(event.key)) browse() }}>
    {immersive && active < 0 && gap && <p aria-current="step" data-cue={-1}><span aria-label="Instrumental">• • •</span></p>}
    {lines.map((line, index) => {
      const current = active === index
      const seconds = Math.max(0, line.timeMs / 1000)
      const content = immersive && current && (gap || !line.text) ? <span aria-label="Instrumental">• • •</span> : line.text
      return <p key={index} data-cue={index} hidden={immersive && !line.text && !current} aria-current={current ? immersive ? 'step' : 'true' : undefined}
        data-distance={immersive ? Math.min(4, Math.abs(index - active)) : undefined}>
        <span>{onSeek ? <button type="button" className="listen-lyric-seek" title={`Jump to ${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`}
          onClick={() => { setManual(false); onSeek(seconds) }}>{content}</button> : content}</span>
      </p>
    })}
  </div>{immersive && manual && active >= 0 && <button className="listen-current-line" onClick={() => {
    window.clearTimeout(timer.current); setManual(false); list.current?.focus({ preventScroll: true })
  }}>↓ Current line</button>}</>
}
