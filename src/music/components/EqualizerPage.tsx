import { AnimatePresence } from 'framer-motion'
import { DialogFrame } from '../../room/DialogFrame'
import { useMemo, useState } from 'react'
import { Plus, Save, SlidersHorizontal, Trash2, X } from 'lucide-react'
import { DualSpectrum } from './DualSpectrum'
import { OutputMeter } from './OutputMeter'
import { EQ_FREQUENCIES, EQ_PRESETS, eqHasChanges, type EqualizerProfile, type EqualizerSettings } from '../lib/equalizer'
import type { ComparisonMode } from '../lib/enhancement'

type Props = {
  mobileSheet?: boolean
  settings: EqualizerSettings
  preset: string
  profiles: EqualizerProfile[]
  onChange: (settings: EqualizerSettings) => void
  onChoosePreset: (name: string) => void
  onToggle: () => void
  onSaveProfile: (name: string) => void
  onLoadProfile: (profile: EqualizerProfile) => void
  onDeleteProfile: (id: string) => void
  comparisonBlend: number
  onCompare: (mode: ComparisonMode) => void
  onBlend: (value: number) => void
  originalAnalyser: AnalyserNode | null
  processedAnalyser: AnalyserNode | null
  outputAnalyser: AnalyserNode | null
  playing: boolean
  qualityError: boolean
}

function frequencyLabel(frequency: number): string {
  return frequency >= 1000 ? `${frequency / 1000}k` : `${frequency}`
}

function responsePath(settings: EqualizerSettings): string {
  try {
    const context = new OfflineAudioContext(2, 1, 48000)
    const count = 256
    const frequencies = Float32Array.from({ length: count }, (_, index) => 20 * Math.pow(1000, index / (count - 1)))
    const combined = new Float32Array(count).fill(1)
    const magnitude = new Float32Array(count)
    const phase = new Float32Array(count)
    EQ_FREQUENCIES.forEach((frequency, index) => {
      if (!settings.enabled || (settings.gains[index] ?? 0) === 0) return
      const filter = context.createBiquadFilter()
      filter.type = 'peaking'
      filter.frequency.value = frequency
      filter.Q.value = 1.4
      filter.gain.value = (settings.gains[index] ?? 0)
      filter.getFrequencyResponse(frequencies, magnitude, phase)
      combined.forEach((_, bin) => { combined[bin] = combined[bin]! * magnitude[bin]! })
    })
    if (settings.enabled && settings.parametric.enabled && settings.parametric.gain !== 0) {
      const filter = context.createBiquadFilter()
      filter.type = 'peaking'
      filter.frequency.value = settings.parametric.frequency
      filter.Q.value = settings.parametric.q
      filter.gain.value = settings.parametric.gain
      filter.getFrequencyResponse(frequencies, magnitude, phase)
      combined.forEach((_, bin) => { combined[bin] = combined[bin]! * magnitude[bin]! })
    }
    return Array.from(combined, (value, index) => {
      const db = Math.max(-18, Math.min(18, 20 * Math.log10(Math.max(value, 0.0001))))
      return `${index ? 'L' : 'M'}${(index / (count - 1) * 800).toFixed(1)},${(105 - db * 4.6).toFixed(1)}`
    }).join(' ')
  } catch {
    return 'M0,105 L800,105'
  }
}

export function EqualizerPage({ mobileSheet, settings, preset, profiles, onChange, onChoosePreset, onToggle, onSaveProfile, onLoadProfile, onDeleteProfile, comparisonBlend, onCompare, onBlend, originalAnalyser, processedAnalyser, outputAnalyser, playing, qualityError }: Props) {
  const [saveOpen, setSaveOpen] = useState(false)
  const [saveName, setSaveName] = useState('')
  const path = useMemo(() => responsePath(settings), [settings])
  const active = eqHasChanges(settings)

  const changeBand = (index: number, gain: number) => {
    const gains = [...settings.gains]
    gains[index] = gain
    onChange({ ...settings, gains })
  }
  const changeParametric = (changes: Partial<EqualizerSettings['parametric']>) => onChange({ ...settings, parametric: { ...settings.parametric, ...changes } })
  const save = () => {
    const name = saveName.trim()
    if (!name) return
    onSaveProfile(name)
    setSaveOpen(false)
    setSaveName('')
  }

  return <>
    <div className="page-heading"><div><span className="section-overline">PRECISION SOUND SHAPING</span><h1>Equalizer<span className="heading-period">.</span></h1><p>Adjust frequency bands.</p></div><button type="button" className={`eq-power ${settings.enabled ? 'active' : ''}`} onClick={onToggle} aria-label={settings.enabled ? 'Bypass equalizer' : 'Enable equalizer'}><span className="status-dot" /> EQ {settings.enabled ? 'ON' : 'OFF'}</button></div>
    <div className="eq-response"><div className="eq-response-head"><div><span className="section-overline">FREQUENCY RESPONSE</span><h3>Frequency response</h3></div><span>{settings.enabled ? '' : 'EQUALIZER BYPASSED'}</span></div><svg viewBox="0 0 800 210" preserveAspectRatio="none" role="img" aria-label="Equalizer frequency response curve"><defs><linearGradient id="eq-line" gradientUnits="userSpaceOnUse" x1="0" x2="800"><stop offset="0" stopColor="#9474ff" /><stop offset="1" stopColor="#6be0eb" /></linearGradient></defs>{[-12,-6,0,6,12].map(db => <g key={db}><line x1="0" x2="800" y1={105-db*4.6} y2={105-db*4.6} stroke={db === 0 ? '#ffffff28' : '#ffffff0e'} strokeWidth="1" /><text x="5" y={100-db*4.6} fill="#666979" fontSize="9">{db > 0 ? `+${db}` : db}</text></g>)}<path d={path} fill="none" stroke="url(#eq-line)" strokeWidth="3" vectorEffect="non-scaling-stroke" /></svg><div className="spectrum-axis"><span>20 Hz</span><span>100 Hz</span><span>1 kHz</span><span>10 kHz</span><span>20 kHz</span></div></div>
    <div className="eq-toolbar"><div><span className="section-overline">GRAPHIC EQ</span><h3>Graphic EQ</h3></div><div><button type="button" className="button-ghost" onClick={() => onChoosePreset('Flat')}>Reset flat <X size={15} /></button><button type="button" className="button-primary" onClick={() => setSaveOpen(true)}><Save size={15} />Save profile</button></div></div>
    <fieldset className="eq-bands" disabled={qualityError}>{EQ_FREQUENCIES.map((frequency, index) => <label key={frequency} className="eq-band"><strong>{(settings.gains[index] ?? 0) > 0 ? '+' : ''}{(settings.gains[index] ?? 0).toFixed(1)}</strong><div className="eq-band-track"><input type="range" min="-12" max="12" step="0.5" value={(settings.gains[index] ?? 0)} onChange={event => changeBand(index, Number(event.target.value))} aria-label={`${frequencyLabel(frequency)} Hz gain`} style={{ '--progress': `${((settings.gains[index] ?? 0) + 12) / 24 * 100}%` } as React.CSSProperties} /></div><span>{frequencyLabel(frequency)}</span></label>)}</fieldset>
    <div className="eq-presets"><div className="presets-heading"><div><span className="section-overline">EQ PRESETS</span><h3>Presets</h3></div></div><div className="preset-list">{Object.keys(EQ_PRESETS).map(name => <button type="button" key={name} className={preset === name ? 'active' : ''} disabled={qualityError} onClick={() => onChoosePreset(name)}>{name}</button>)}</div>{profiles.length > 0 && <><div className="eq-saved-title">YOUR SAVED PROFILES</div><div className="eq-saved-list">{profiles.map(profile => <div key={profile.id}><button type="button" className={preset === profile.id ? 'active' : ''} onClick={() => onLoadProfile(profile)}>{profile.name}</button><button type="button" aria-label={`Delete ${profile.name} profile`} onClick={() => onDeleteProfile(profile.id)}><Trash2 size={14} /></button></div>)}</div></>}</div>
    <div className="eq-parametric"><div className="eq-parametric-heading"><div><span className="section-overline">PARAMETRIC BAND</span><h3>Parametric band</h3></div><label className="eq-param-toggle"><input type="checkbox" checked={settings.parametric.enabled} onChange={event => changeParametric({ enabled: event.target.checked })} /><span className="toggle" /></label></div><fieldset disabled={!settings.parametric.enabled || qualityError}><label>FREQUENCY <strong>{Math.round(settings.parametric.frequency)} Hz</strong><input type="range" min="0" max="1000" step="1" value={Math.round(Math.log(settings.parametric.frequency / 20) / Math.log(1000) * 1000)} onChange={event => changeParametric({ frequency: 20 * Math.pow(1000, Number(event.target.value) / 1000) })} style={{ '--progress': `${Math.log(settings.parametric.frequency / 20) / Math.log(1000) * 100}%` } as React.CSSProperties} /></label><label>GAIN <strong>{settings.parametric.gain > 0 ? '+' : ''}{settings.parametric.gain.toFixed(1)} dB</strong><input type="range" min="-12" max="12" step="0.5" value={settings.parametric.gain} onChange={event => changeParametric({ gain: Number(event.target.value) })} style={{ '--progress': `${(settings.parametric.gain + 12) / 24 * 100}%` } as React.CSSProperties} /></label><label>Q / WIDTH <strong>{settings.parametric.q.toFixed(1)}</strong><input type="range" min="0.3" max="8" step="0.1" value={settings.parametric.q} onChange={event => changeParametric({ q: Number(event.target.value) })} style={{ '--progress': `${(settings.parametric.q - 0.3) / 7.7 * 100}%` } as React.CSSProperties} /></label></fieldset></div>
    <div className="eq-compare"><div className="enhancer-bar"><div><span className="section-overline">BEFORE / AFTER</span><h3>Compare audio</h3></div><div className="compare-toggle"><button type="button" className={comparisonBlend === 0 ? 'active' : ''} onClick={() => onCompare('original')}>A · Original</button><button type="button" className={comparisonBlend === 100 ? 'active' : ''} disabled={qualityError} onClick={() => onCompare('processed')}>B · Processed</button></div></div>{playing && <DualSpectrum original={originalAnalyser} processed={processedAnalyser} playing hasChanges={active} />}<div className="blend-control"><span>ORIGINAL</span><input type="range" min="0" max="100" value={comparisonBlend} disabled={qualityError} aria-label="Equalizer original to processed blend" onChange={event => onBlend(Number(event.target.value))} style={{ '--progress': `${comparisonBlend}%` } as React.CSSProperties} /><span>PROCESSED · {comparisonBlend}%</span></div></div>
    {playing && <OutputMeter analyser={outputAnalyser} playing />}
    <AnimatePresence>{saveOpen && <DialogFrame mobileSheet={mobileSheet} label="Save EQ profile" close={() => setSaveOpen(false)}><form className="modal" onSubmit={event => { event.preventDefault(); save() }}><div className="modal-head"><div className="modal-icon"><SlidersHorizontal size={20} /></div><button type="button" className="icon-button" aria-label="Close" onClick={() => setSaveOpen(false)}><X size={18} /></button></div><h2>Save EQ profile</h2><p>Keep this sound for another listening session.</p><label>PROFILE NAME<input autoFocus maxLength={60} value={saveName} onChange={event => setSaveName(event.target.value)} placeholder="My headphones" /></label><div className="modal-actions"><button type="button" className="button-ghost" onClick={() => setSaveOpen(false)}>Cancel</button><button type="submit" className="button-primary" disabled={!saveName.trim()}><Plus size={16} />Save profile</button></div></form></DialogFrame>}</AnimatePresence>
  </>
}
