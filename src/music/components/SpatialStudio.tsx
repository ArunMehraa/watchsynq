import { Headphones, Move3D, Rotate3D, Waves } from 'lucide-react'
import { OutputMeter } from './OutputMeter'
import { DualSpectrum } from './DualSpectrum'
import { type SpatialMode, type SpatialSettings } from '../lib/spatial'

type Props = {
  settings: SpatialSettings
  onChange: (next: SpatialSettings) => void
  angle: number
  available: boolean
  playing: boolean
  analyser: AnalyserNode | null
  originalAnalyser: AnalyserNode | null
}

const MODES: { id: SpatialMode; title: string; detail: string; icon: typeof Waves }[] = [
  { id: 'off', title: 'Original', detail: 'Direct stereo bypass', icon: Waves },
  { id: '3d', title: '3D position', detail: 'Place sound around you', icon: Move3D },
  { id: '8d', title: '8D motion', detail: 'Rotate sound continuously', icon: Rotate3D },
]

function SpatialSlider({ label, value, min, max, step = 1, display, disabled, onChange }: {
  label: string; value: number; min: number; max: number; step?: number; display: string; disabled?: boolean; onChange: (value: number) => void
}) {
  return <label className="spatial-control"><span><strong>{label}</strong><b>{display}</b></span><input type="range" min={min} max={max} step={step} value={value} disabled={disabled} aria-label={label} onChange={event => onChange(Number(event.target.value))} style={{ '--progress': `${(value - min) / (max - min) * 100}%` } as React.CSSProperties} /></label>
}

export function SpatialStudio({ settings, onChange, angle, available, playing, analyser, originalAnalyser }: Props) {
  const update = (changes: Partial<SpatialSettings>) => onChange({ ...settings, ...changes })
  const active = settings.mode !== 'off' && settings.intensity > 0 && available
  const radians = angle * Math.PI / 180
  const markerStyle = { left: `${50 + Math.sin(radians) * 35}%`, top: `${50 - Math.cos(radians) * 35}%` }

  return <>
    <div className="spatial-hero">
      <div className="spatial-hero-copy">
        <h3>Sound field</h3>
        <p>Use stereo headphones for 3D and 8D.</p>
        <div className="spatial-modes">{MODES.map(item => <button key={item.id} type="button" className={settings.mode === item.id ? 'active' : ''} aria-pressed={settings.mode === item.id} disabled={!available && item.id !== 'off'} onClick={() => update({ mode: item.id })}><item.icon size={22} /><strong>{item.title}</strong><small>{item.detail}</small></button>)}</div>
      </div>
      <div className={`spatial-field ${active && settings.mode === '8d' && playing ? 'is-moving' : ''}`} role="img" aria-label={`Sound position ${Math.round(angle)} degrees around the listener`}><div className="spatial-field-ring outer" /><div className="spatial-field-ring middle" /><div className="spatial-field-ring inner" /><span className="spatial-field-front">FRONT</span><span className="spatial-field-back">BACK</span><span className="spatial-field-left">L</span><span className="spatial-field-right">R</span><div className="spatial-listener"><Headphones size={27} /></div><div className={`spatial-marker ${active ? 'active' : ''}`} style={markerStyle}><Waves size={19} /></div></div>
    </div>
    <div className="spatial-section-head"><div><span className="section-overline">SOUND FIELD CONTROLS</span><h3>Spatial controls</h3></div></div>
    <div className="spatial-controls"><SpatialSlider label="Intensity" value={settings.intensity} min={0} max={100} display={`${settings.intensity}% spatial`} disabled={!available} onChange={intensity => update({ intensity })} /><SpatialSlider label="Stereo spread" value={settings.spread} min={0} max={60} display={`±${Math.round(settings.spread)}°`} disabled={!available} onChange={spread => update({ spread })} /><SpatialSlider label="Position" value={settings.azimuth} min={-180} max={180} display={`${settings.azimuth > 0 ? '+' : ''}${Math.round(settings.azimuth)}°`} disabled={!available || settings.mode === '8d'} onChange={azimuth => update({ azimuth })} /><SpatialSlider label="Elevation" value={settings.elevation} min={-45} max={45} display={`${settings.elevation > 0 ? '+' : ''}${Math.round(settings.elevation)}°`} disabled={!available} onChange={elevation => update({ elevation })} /><SpatialSlider label="Distance" value={settings.distance} min={1} max={5} step={0.1} display={`${settings.distance.toFixed(1)} m`} disabled={!available} onChange={distance => update({ distance })} /><SpatialSlider label="Room ambience" value={settings.room} min={0} max={50} display={`${settings.room}%`} disabled={!available} onChange={room => update({ room })} /><SpatialSlider label="8D orbit time" value={settings.orbitSeconds} min={4} max={30} display={`${Math.round(settings.orbitSeconds)} sec / circle`} disabled={!available || settings.mode !== '8d'} onChange={orbitSeconds => update({ orbitSeconds })} /></div>
    {playing && <><div className="spatial-spectrum"><DualSpectrum original={originalAnalyser} processed={analyser} playing={playing} hasChanges title="Source versus listening output" processedLabel="Listening output" /></div>
    <OutputMeter analyser={analyser} playing={playing} /></>}
  </>
}
