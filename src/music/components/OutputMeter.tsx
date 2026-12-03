import { useEffect, useState } from 'react'

function decibels(value: number): string {
  return value < 0.0001 ? '−∞' : `${(20 * Math.log10(value)).toFixed(1)}`
}

export function OutputMeter({ analyser, playing }: { analyser: AnalyserNode | null; playing: boolean }) {
  const [levels, setLevels] = useState({ peak: 0, rms: 0 })

  useEffect(() => {
    if (!analyser || !playing) { setLevels({ peak: 0, rms: 0 }); return }
    const samples = new Float32Array(analyser.fftSize)
    const timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(samples)
      let peak = 0
      let power = 0
      for (const sample of samples) {
        const absolute = Math.abs(sample)
        if (absolute > peak) peak = absolute
        power += sample * sample
      }
      setLevels({ peak, rms: Math.sqrt(power / samples.length) })
    }, 100)
    return () => window.clearInterval(timer)
  }, [analyser, playing])

  const peakPercent = Math.min(100, Math.max(0, (20 * Math.log10(Math.max(levels.peak, 0.001)) + 60) / 60 * 100))
  const rmsPercent = Math.min(100, Math.max(0, (20 * Math.log10(Math.max(levels.rms, 0.001)) + 60) / 60 * 100))
  return <div className="output-meter"><div className="output-meter-head"><span>OUTPUT LEVEL <small>LIVE · SAMPLE VALUES</small></span><strong className={levels.peak >= 0.99 ? 'meter-clipping' : ''}>{levels.peak >= 0.99 ? 'CLIPPING' : playing ? 'SIGNAL' : 'IDLE'}</strong></div><div className="meter-line"><span>PEAK</span><div className="meter-track"><i style={{ width: `${peakPercent}%` }} /></div><b>{decibels(levels.peak)} dBFS</b></div><div className="meter-line"><span>RMS</span><div className="meter-track rms"><i style={{ width: `${rmsPercent}%` }} /></div><b>{decibels(levels.rms)} dBFS</b></div><div className="meter-scale"><span>−60</span><span>−40</span><span>−20</span><span>0 dBFS</span></div></div>
}
