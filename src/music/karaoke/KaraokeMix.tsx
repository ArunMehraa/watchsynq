import { ProgressiveImage } from '../../ProgressiveImage'
import type { CSSProperties } from 'react'
import { Headphones, Mic2, Music2 } from 'lucide-react'
import { StageLevelMeter } from './VocalMeter'
import { roots, scales, spaces, type VocalSettings } from './vocals'

function Slider({ label, value, min = 0, max, unit, change, disabled }: {
  disabled?: boolean; label: string; value: number; min?: number; max: number; unit: string; change: (n: number) => void
}) {
  const fill = (value - min) * 100 / (max - min)
  return <label className="karaoke-slider"><span>{label}<output>{value}{unit}</output></span>
    <input type="range" disabled={disabled} style={{ '--mix-level': fill + '%' } as CSSProperties} aria-label={label} aria-valuetext={value + unit} min={min} max={max} value={value} onChange={e => change(+e.target.value)} /></label>
}

type Channel = { label: string; name?: string; avatar?: string; value: number; change: (value: number) => void }

function Fader({ channel, mic = false }: { channel: Channel; mic?: boolean }) {
  const maximum = mic ? 200 : 100
  return <label className="karaoke-fader">
    <output>{channel.value}%</output>
    <input type="range" min={0} max={maximum} value={channel.value} aria-label={[channel.name, channel.label].filter(Boolean).join(' · ')}
      aria-valuetext={channel.value + '%'} style={{ '--level': channel.value / maximum * 100 + '%' } as CSSProperties}
      onDoubleClick={() => channel.change(100)} onChange={event => channel.change(Number(event.target.value))} />
    {channel.avatar ? <ProgressiveImage src={channel.avatar} alt={channel.name} /> : mic || channel.name ? <Mic2 size={22} /> : <Music2 size={22} />}
    <span>{channel.label}</span>
  </label>
}

type Props = {
  phone: boolean
  readLevel: (peer?: string) => number
  channels: Channel[]
  automatic: boolean
  setAutomatic: (value: boolean) => void
  master: boolean
  singing: boolean
  online: boolean
  backing: number
  vocals: number
  setMusicVolume: (level: number) => void
  setVocalVolume: (level: number) => void
  transit?: number
  settings: VocalSettings
  configure: <K extends keyof VocalSettings>(key: K, value: VocalSettings[K]) => void
  setStrength: (value: number) => void
  previousStrength: number
  microphones: readonly { deviceId: string; label: string }[]
  inputDeviceId: string
  setInputDeviceId: (id: string) => void
  deviceLocked: boolean
  songKey: number
  setSongKey: (key: number) => void
  atDefaults: boolean
  reset: () => void
}

export function KaraokeMix({ phone, channels, readLevel, automatic, setAutomatic, master, singing, online, backing, vocals, setMusicVolume, setVocalVolume,
  transit, settings, configure, setStrength, previousStrength, microphones, inputDeviceId, setInputDeviceId,
  deviceLocked, songKey, setSongKey, atDefaults, reset }: Props) {
  return <div className="karaoke-mix-console">
    <div className="karaoke-mix-heading">{!phone && <h3>My mix</h3>}
      <div className="karaoke-switch" role="group" aria-label="Mix mode">
      <button aria-pressed={automatic} onClick={() => setAutomatic(true)}>Auto</button>
      <button aria-pressed={!automatic} onClick={() => {
        if (phone && automatic) {
          setMusicVolume(backing)
          setVocalVolume(vocals)
        }
        setAutomatic(false)
      }}>Manual</button>
    </div>{phone && <button className="karaoke-reset" disabled={atDefaults} onClick={reset}>↺ Reset</button>}</div>
    <p className="karaoke-mix-note">{automatic ? 'The lead singer sends the backing track and vocals as one balanced mix.' : phone ? 'Stage audio adjusts your headphones. Broadcast controls change what the room hears.' : 'Adjust what you hear on stage and in your headphones.'}</p>
    {transit !== undefined && <p>Estimated audio delay from the lead singer · {transit} ms</p>}
    {phone ? <>
      <div className="karaoke-master">{(master || channels.length > 0) && <StageLevelMeter read={readLevel} label="Stage monitor level" />}
        <Slider disabled={!master && !channels.length} label="Stage audio" value={vocals} max={150} unit="%" change={value => {
        if (automatic) setMusicVolume(backing)
        setAutomatic(false)
        setVocalVolume(value)
      }} /></div>
      {!automatic && (channels.length > 0 || singing) && <div className="karaoke-faders" role="group" aria-label="Channel levels">
        {master && <Fader channel={{ label: 'Backing · broadcast', value: backing, change: setMusicVolume }} />}
        {channels.map(channel => <Fader key={channel.label} channel={channel} />)}
        {singing && <Fader mic channel={{ label: 'My mic · broadcast', value: Math.round(settings.input * 100), change: v => configure('input', v / 100) }} />}
      </div>}
      <p className="karaoke-headphone-note"><Headphones size={15} /> Headphones keep backing track out of your mic</p>
    </> : automatic ? <dl className="karaoke-readout">
      {master && <div><dt>Backing music</dt><dd>{backing}%</dd></div>}
      <div><dt>Stage audio</dt><dd>{vocals}%</dd></div>
    </dl> : <fieldset className="karaoke-grid karaoke-levels" aria-label="Mix levels">
      {master && <Slider label="Backing music" value={backing} max={100} unit="%" change={setMusicVolume} />}
      <Slider label="Stage audio" value={vocals} max={150} unit="%" change={setVocalVolume} />
    </fieldset>}
    {singing && <section className="karaoke-studio" aria-label="Vocal studio"><h3>Vocal studio</h3>
      <p><Headphones size={15} /> Use wired headphones or a separate microphone to preserve music quality while singing.</p>
      <fieldset className="karaoke-grid"><legend>Microphone &amp; monitoring</legend>
        {(microphones.length > 0 || inputDeviceId) && <label>Microphone<select value={inputDeviceId}
          disabled={deviceLocked} onChange={event => setInputDeviceId(event.target.value)}>
          <option value="">System default</option>
          {inputDeviceId && !microphones.some(device => device.deviceId === inputDeviceId) && <option value={inputDeviceId}>Unavailable microphone</option>}
          {microphones.map((device, index) => <option key={device.deviceId} value={device.deviceId}>{device.label || `Microphone ${index + 1}`}</option>)}
        </select></label>}
        <Slider label="Vocal sync offset" value={settings.syncMs} min={-300} max={500} unit=" ms" change={v => configure('syncMs', v)} />
        <label><input type="checkbox" checked={settings.monitor} onChange={e => configure('monitor', e.target.checked)} />
          Hear my voice in wired headphones</label>
        {(!phone || automatic) && <Slider label="Mic input gain" value={Math.round(settings.input * 100)} max={200} unit="%" change={v => configure('input', v / 100)} />}
      </fieldset>
      <fieldset className="karaoke-grid"><legend>Vocal effects</legend>
        <label>Vocal space<select value={settings.space} onChange={e => configure('space', e.target.value as VocalSettings['space'])}>
          {Object.keys(spaces).map(name => <option key={name}>{name}</option>)}</select></label>
      <div className="karaoke-actions"><button aria-pressed={settings.strength > 0} onClick={() => setStrength(settings.strength ? 0 : previousStrength)}>Auto-Tune</button>
      </div>
        <label>Retune strength<select value={settings.strength} onChange={e => setStrength(+e.target.value)}>
          {['Off', 'Subtle · 30%', 'Pop · 70%', 'Hard · 100%'].map((v, i) => <option key={v} value={[0, .3, .7, 1][i]}>{v}</option>)}</select></label>
        <label>Song key<select value={songKey} disabled={!online} onChange={e => setSongKey(+e.target.value)}>
          {roots.map((v, i) => <option key={v} value={i}>{v}</option>)}</select></label>
        <label>Scale<select value={settings.scale} onChange={e => configure('scale', e.target.value as VocalSettings['scale'])}>
          {scales.map(v => <option key={v}>{v}</option>)}</select></label>
        <Slider label="Pitch shift" value={settings.shift} min={-12} max={12} unit=" st" change={v => configure('shift', v)} />

      </fieldset>
    </section>}
    {!phone && <button className="karaoke-reset" disabled={atDefaults} onClick={reset}>Reset my mix</button>}
  </div>
}
