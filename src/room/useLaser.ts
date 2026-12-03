import { useEffect, useRef, useState } from 'react'
import type { PeerMessage } from './usePeerChannel'

type Sample = { x: number; y: number; stroke: string | null; sequence: number }
type Point = Sample & { at: number }
export type Laser = { id: string; name: string; color: string; points: Point[] }

const colors = ['#ff7474', '#78efd2', '#ffe475', '#a7a7ff', '#ffa5db']
const batchInterval = 50
const trailLifetime = 1100
const batchSize = 16

function readSample(value: unknown): value is Sample {
  if (!value || typeof value !== 'object') return false
  const { x, y, stroke, sequence } = value as Record<string, unknown>
  return typeof x === 'number' && x >= 0 && x <= 1 && typeof y === 'number' && y >= 0 && y <= 1 &&
    (stroke === null || typeof stroke === 'string' && stroke.length === 36) &&
    typeof sequence === 'number' && Number.isSafeInteger(sequence) && sequence > 0
}

export function useLaser(sender: string, name: string, share: string | null, available: boolean,
  send: (event: string, data: Record<string, unknown>) => Promise<boolean>) {
  const [enabled, setEnabled] = useState(false)
  const [lasers, setLasers] = useState<Laser[]>([])
  const sequence = useRef(0)
  const latestSamples = useRef(new Map<string, Sample>())
  const pending = useRef({ points: [] as Sample[], sent: 0, inFlight: 0, timer: 0, lastSample: -Infinity })
  useEffect(() => { setEnabled(false) }, [share])
  useEffect(() => {
    const buffer = pending.current
    latestSamples.current.clear()
    setLasers([])
    return () => {
      window.clearTimeout(buffer.timer)
      pending.current = { points: [], sent: 0, inFlight: 0, timer: 0, lastSample: -Infinity }
    }
  }, [share, available])

  const hasLasers = lasers.length > 0
  useEffect(() => {
    if (!hasLasers) return
    const timer = window.setInterval(() => {
      const cutoff = performance.now() - trailLifetime
      setLasers(current => current.flatMap(laser => {
        const points = laser.points.filter(point => point.at > cutoff)
        return points.length ? [{ ...laser, points }] : []
      }))
    }, 100)
    return () => window.clearInterval(timer)
  }, [hasLasers])

  function add(id: string, label: string, points: Sample[], anchor?: Sample) {
    const at = performance.now()
    const color = colors[Array.from(id).reduce((sum, char) => sum + char.charCodeAt(0), 0) % colors.length]!
    setLasers(current => {
      const before = current.find(laser => laser.id === id)
      if (!before && current.length >= 20) return current
      const previous = before?.points ?? (anchor?.stroke && anchor.stroke === points[0]?.stroke ? [{ ...anchor, at }] : [])
      return [...current.filter(laser => laser.id !== id), {
        id, name: label, color, points: [...previous, ...points.map(point => ({ ...point, at }))].slice(-48),
      }]
    })
  }

  function flush(buffer: typeof pending.current) {
    if (pending.current !== buffer || !share || !available || buffer.inFlight >= 3) return
    const last = buffer.points.at(-1)
    if (!last || last.sequence === buffer.sent) return
    buffer.sent = last.sequence
    buffer.inFlight++
    void send('laser', { share, name, points: buffer.points }).finally(() => {
      buffer.inFlight--
      if (buffer.sent !== buffer.points.at(-1)?.sequence) schedule(buffer)
    })
  }

  function schedule(buffer: typeof pending.current) {
    if (pending.current !== buffer || buffer.timer || buffer.inFlight >= 3) return
    buffer.timer = window.setTimeout(() => { buffer.timer = 0; flush(buffer) }, batchInterval)
  }

  function move(x: number, y: number, stroke: string | null, immediate = false) {
    if (!share || !available || !enabled) return
    const buffer = pending.current
    const now = performance.now()
    if (!immediate && now - buffer.lastSample < 14) return
    buffer.lastSample = now
    const point = { x, y, stroke, sequence: ++sequence.current }
    add(sender, name, [point])
    // Repeat the trailing samples so a delayed or dropped batch can still draw a continuous stroke.
    buffer.points = [...buffer.points.slice(1 - batchSize), point]
    if (immediate) flush(buffer)
    else schedule(buffer)
  }

  function receive(message: PeerMessage) {
    if (message.event !== 'laser' || !available || !share || message.data.share !== share) return
    const { points, name: label } = message.data
    if (!Array.isArray(points) || points.length > batchSize || typeof label !== 'string') return
    const prior = latestSamples.current.get(message.sender)
    const last = prior?.sequence ?? 0
    const samples = points.filter(readSample).sort((a, b) => a.sequence - b.sequence)
      .filter((point, index, list) => point.sequence > last && point.sequence !== list[index - 1]?.sequence)
    const newest = samples.at(-1)
    if (!newest) return
    if (latestSamples.current.size >= 100 && !prior) return
    latestSamples.current.set(message.sender, newest)
    add(message.sender, label.slice(0, 60), samples, prior)
  }
  return { available, enabled: available && enabled, setEnabled, lasers, move, receive }
}
