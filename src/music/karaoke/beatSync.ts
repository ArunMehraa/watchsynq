import { useEffect, useRef, useState } from 'react'

type JitterSample = { delay: number; count: number }
async function transit(pc: RTCPeerConnection, samples: Map<string, JitterSample>) {
  const report = await pc.getStats()
  let pair: string | undefined, rtt: number | undefined, buffer: number | undefined
  report.forEach(stat => {
    if (stat.type === 'transport') pair = stat.selectedCandidatePairId
    if (stat.type === 'candidate-pair' && stat.nominated && stat.state === 'succeeded' && Number.isFinite(stat.currentRoundTripTime)) rtt = stat.currentRoundTripTime
    if (stat.type === 'inbound-rtp' && (stat.kind ?? stat.mediaType) === 'audio' && Number.isFinite(stat.jitterBufferDelay) && stat.jitterBufferEmittedCount > 0) {
      const previous = samples.get(stat.id)
      const delay = stat.jitterBufferDelay, count = stat.jitterBufferEmittedCount
      buffer = previous && count > previous.count && delay >= previous.delay
        ? (delay - previous.delay) / (count - previous.count) : delay / count
      samples.set(stat.id, { delay, count })
    }
  })
  if (pair && Number.isFinite(report.get(pair)?.currentRoundTripTime)) rtt = report.get(pair).currentRoundTripTime
  if (rtt === undefined && buffer === undefined) return
  const receiver = pc.getReceivers().find(item => item.track.kind === 'audio')
  const bufferMs = buffer === undefined ? receiver?.jitterBufferTarget ?? 75 : buffer * 1000
  return Math.min(1000, Math.max(0, (rtt === undefined ? 75 : rtt * 500) + bufferMs))
}

export function useTransit(lead: string | undefined, connection: (id: string) => RTCPeerConnection | undefined) {
  const current = useRef(connection)
  current.current = connection
  const [sample, setSample] = useState<{ pc: RTCPeerConnection; ms: number }>()
  useEffect(() => {
    if (!lead) return
    let cancelled = false, busy = false
    const samples = new WeakMap<RTCPeerConnection, Map<string, JitterSample>>()
    async function poll() {
      if (busy || !lead) return
      const pc = current.current(lead)
      if (pc?.connectionState !== 'connected') { setSample(undefined); return }
      busy = true
      if (!samples.has(pc)) samples.set(pc, new Map())
      const estimate = await transit(pc, samples.get(pc)!).catch(() => undefined)
      if (!cancelled && pc === current.current(lead) && pc.connectionState === 'connected' && estimate !== undefined) {
        setSample(previous => ({ pc, ms: Math.round(previous?.pc === pc ? previous.ms * 0.35 + estimate * 0.65 : estimate) }))
      }
      busy = false
    }
    void poll()
    const timer = window.setInterval(() => void poll(), 2000)
    return () => { cancelled = true; clearInterval(timer) }
  }, [lead])
  const pc = lead && connection(lead)
  return sample && pc === sample.pc && sample.pc.connectionState === 'connected' ? sample.ms : undefined
}
