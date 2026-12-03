import { useEffect, useId, useState } from 'react'

const WIDTH = 800
const HEIGHT = 190
const BUCKETS = 125

function spectrumPath(analyser: AnalyserNode, data: Uint8Array<ArrayBuffer>): string {
  analyser.getByteFrequencyData(data)
  const points: string[] = []
  const maxFrequency = Math.min(20000, analyser.context.sampleRate / 2)
  for (let bucket = 0; bucket < BUCKETS; bucket++) {
    const startFrequency = 20 * Math.pow(maxFrequency / 20, bucket / BUCKETS)
    const endFrequency = 20 * Math.pow(maxFrequency / 20, (bucket + 1) / BUCKETS)
    const start = Math.min(data.length - 1, Math.floor(startFrequency / analyser.context.sampleRate * analyser.fftSize))
    const end = Math.min(data.length, Math.max(start + 1, Math.ceil(endFrequency / analyser.context.sampleRate * analyser.fftSize)))
    let magnitude = 0
    for (let bin = start; bin < end; bin++) magnitude = Math.max(magnitude, data[bin]!)
    const x = bucket / (BUCKETS - 1) * WIDTH
    const y = HEIGHT - 8 - magnitude / 255 * (HEIGHT - 20)
    points.push(`${bucket ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`)
  }
  return points.join(' ')
}

export function DualSpectrum({ original, processed, playing, hasChanges, title = 'Frequency spectrum', processedLabel = 'Processed' }: { original: AnalyserNode | null; processed: AnalyserNode | null; playing: boolean; hasChanges: boolean; title?: string; processedLabel?: string }) {
  const gradientId = useId()
  const [paths, setPaths] = useState({ original: '', processed: '' })
  const [levels, setLevels] = useState({ original: '−∞', processed: '−∞' })

  useEffect(() => {
    if (!original || !processed || !playing || !hasChanges) { setPaths({ original: '', processed: '' }); setLevels({ original: '−∞', processed: '−∞' }); return }
    const originalData = new Uint8Array(original.frequencyBinCount)
    const processedData = new Uint8Array(processed.frequencyBinCount)
    const originalTime = new Float32Array(original.fftSize)
    const processedTime = new Float32Array(processed.fftSize)
    const rms = (samples: Float32Array) => {
      let power = 0
      for (const sample of samples) power += sample * sample
      return power < 1e-8 ? '−∞' : (10 * Math.log10(power / samples.length)).toFixed(1)
    }
    const update = () => {
      setPaths({ original: spectrumPath(original, originalData), processed: spectrumPath(processed, processedData) })
      original.getFloatTimeDomainData(originalTime)
      processed.getFloatTimeDomainData(processedTime)
      setLevels({ original: rms(originalTime), processed: rms(processedTime) })
    }
    update()
    const timer = window.setInterval(update, 90)
    return () => window.clearInterval(timer)
  }, [original, processed, playing, hasChanges])

  return <div className="dual-spectrum"><div className="dual-spectrum-head"><div><h3>{title}</h3></div><div className="spectrum-key"><span className="original-key" /> Original <span className="processed-key" /> {processedLabel}</div></div><div className="spectrum-chart"><svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" role="img" aria-label="Live original and processed frequency spectra"><defs><linearGradient id={gradientId} x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#8e75ff" /><stop offset="1" stopColor="#6be0e8" /></linearGradient></defs>{[0, 0.25, 0.5, 0.75, 1].map(value => <line key={value} x1="0" x2={WIDTH} y1={value * HEIGHT} y2={value * HEIGHT} stroke="#ffffff12" strokeWidth="1" />)}{paths.original && <path d={paths.original} fill="none" stroke="#a5a7b9" strokeWidth="2" opacity=".72" vectorEffect="non-scaling-stroke" />}{paths.processed && <path d={paths.processed} fill="none" stroke={`url(#${gradientId})`} strokeWidth="2.5" vectorEffect="non-scaling-stroke" />}</svg>{!paths.original && <div className="spectrum-placeholder">{!playing ? 'Play a track to compare its signals' : 'Adjust a sound setting to see the difference'}</div>}</div><div className="spectrum-axis"><span>20 Hz</span><span>100 Hz</span><span>1 kHz</span><span>10 kHz</span><span>20 kHz</span></div>{paths.original && <div className="compare-levels"><span>Original <strong>{levels.original} dBFS</strong></span><span>{processedLabel} <strong>{levels.processed} dBFS</strong></span></div>}</div>
}
