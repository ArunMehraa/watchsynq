import { useId } from 'react'
import { Check, ChevronUp, Headphones, Mic, MicOff, Volume2 } from 'lucide-react'
import type { useRoomVoice } from './useRoomVoice'
import { voiceFilters, type VoiceFilter } from './voiceProcessing'
import { microphoneKind } from './microphoneInputs'
import { RoomMenu } from './RoomMenu'

function MicrophoneMenu({ voice }: { voice: ReturnType<typeof useRoomVoice> }) {
  const { inputs, selected, choose, refresh } = voice.microphones
  const options = inputs.filter(input => input.deviceId)
  return <RoomMenu label="Choose microphone" className="voice-input-menu" onOpen={() => { void refresh() }} content={close =>
    <div className="voice-input-options" role="group" aria-label="Microphones">
      <button type="button" aria-pressed={!selected} onClick={() => { choose(''); close() }}>
        <span><strong>Automatic</strong><small>Prefer a built-in mic during music</small></span>
        {!selected && <Check size={16} aria-hidden="true" />}
      </button>
      {options.map((input, index) => {
        const kind = microphoneKind(input.label)
        const checked = selected === input.deviceId
        return <button key={input.deviceId} type="button" aria-pressed={checked} onClick={() => { choose(input.deviceId); close() }}>
          <span><strong>{input.label || (input.deviceId === 'default' ? 'System default' : `Microphone ${index + 1}`)}</strong>
            {kind && <small data-kind={kind}>{kind === 'bluetooth' ? 'Lowers music quality' : 'Recommended for HD music'}</small>}
          </span>
          {checked && <Check size={16} aria-hidden="true" />}
        </button>
      })}
      {selected && !options.some(input => input.deviceId === selected) && <p>Saved microphone is currently unavailable.</p>}
      {(!options.length || options.some(input => !input.label)) && <p>Unmute to let your browser show microphone names.</p>}
      {(voice.openMic || voice.transmitting) && <p>Changes apply the next time you unmute.</p>}
    </div>}><ChevronUp size={17} aria-hidden="true" /></RoomMenu>
}

export function VoicePanel({ voice, online, showHeading = true }: {
  voice: ReturnType<typeof useRoomVoice>; online: boolean; showHeading?: boolean
}) {
  const micAction = voice.openMic ? 'Mute microphone' : 'Unmute microphone'
  const title = useId()
  if (voice.suspended) return <p className="voice-panel">The karaoke stage controls the room microphones.</p>
  return <section className="voice-panel" aria-labelledby={showHeading ? title : undefined}>
    {showHeading && <h3 id={title}><Headphones size={16} aria-hidden="true" /> Voice chat</h3>}
    {!voice.joined ? <>
      <p>Join to listen. Enable your microphone when you’re ready to talk.</p>
      <button className="button button-primary" disabled={!online} onClick={voice.join}>Join voice</button>
    </> : <>
      <div className="voice-actions">
        <div className="voice-mic-controls">
          <button type="button" className="icon-button room-toggle" aria-pressed={voice.openMic} aria-label={micAction} title={micAction}
            disabled={voice.requesting && !voice.openMic} onClick={voice.toggleOpenMic}>
            {voice.openMic ? <Mic size={16} /> : <MicOff size={16} />}
          </button>
          <MicrophoneMenu voice={voice} />
        </div>
        <button className="button button-outline" onClick={voice.leave}>Leave voice</button>
      </div>
      <button className="button voice-talk" aria-pressed={voice.transmitting && !voice.openMic}
        onPointerDown={event => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          voice.startTalking()
        }}
        onPointerUp={voice.stopTalking} onPointerCancel={voice.stopTalking} onLostPointerCapture={voice.stopTalking}
        onKeyDown={event => { if (event.code === 'Space' || event.code === 'Enter') { event.preventDefault(); voice.startTalking() } }}
        onKeyUp={event => { if (event.code === 'Space' || event.code === 'Enter') voice.stopTalking() }}
        onBlur={voice.stopTalking}>
        <Mic size={15} /> Hold to talk <kbd>V</kbd>
      </button>
      <p role="status">{voice.requesting ? 'Waiting for microphone permission…' : voice.localSpeaking ? 'Speaking' : voice.transmitting ? 'Microphone live' : 'Microphone muted'}</p>
      {voice.audioBlocked && <button className="button button-outline" onClick={() => void voice.unlock()}>Enable voice audio</button>}
      <fieldset className="voice-filters">
        <legend>Voice filter</legend>
        <div className="voice-filter-options">
          {(Object.keys(voiceFilters) as VoiceFilter[]).map(filter => <button type="button"
            key={filter} className="button button-outline" aria-pressed={voice.filter === filter}
            onClick={() => voice.chooseFilter(filter)}>{voiceFilters[filter]}</button>)}
        </div>
      </fieldset>
      {voice.canReduceNoise && <label className="voice-noise-reduction">
        <span>Noise reduction</span>
        <input type="checkbox" checked={voice.noiseReduction} disabled={voice.requesting || voice.updatingNoiseReduction}
          onChange={() => void voice.toggleNoiseReduction()} />
      </label>}
      {voice.participants.length === 0 && <p>Waiting for someone else to join voice.</p>}
      {voice.participants.length > 0 && <ul className="voice-list" aria-label="Voice participants">{voice.participants.map(person => <li key={person.id}>
        <div><strong>{person.name}</strong><small>{
          person.status === 'failed' ? 'Connection failed · leave and rejoin' :
            person.speaking ? 'Speaking' : person.status === 'connected' ? 'Listening' : 'Connecting…'
        }</small></div>
        <label><Volume2 size={14} aria-hidden="true" />
          <input type="range" min={0} max={100} step={1} value={Math.round(person.volume * 100)}
            aria-label={`Voice volume for ${person.name}`} onChange={event => voice.setVolume(person.id, Number(event.target.value) / 100)} />
        </label>
      </li>)}</ul>}
    </>}
    <details className="voice-audio-settings">
      <summary>Room audio settings</summary>
      <label className="voice-noise-reduction">
        <span>Studio Voice Enhancement</span>
        <input type="checkbox" checked={voice.studioEnhancement} onChange={voice.toggleStudioEnhancement} />
      </label>
      <label className="voice-noise-reduction">
        <span>Auto-Duck Media Volume</span>
        <input type="checkbox" checked={voice.autoDuck} onChange={event => voice.setAutoDuck(event.target.checked)} />
      </label>
      {voice.autoDuck && <label className="voice-duck-level">
        <span>Media volume while speaking <strong>{Math.round(voice.duckLevel * 100)}%</strong></span>
        <input type="range" min={10} max={90} step={5} value={Math.round(voice.duckLevel * 100)}
          onChange={event => voice.setDuckLevel(Number(event.target.value) / 100)} />
      </label>}
    </details>
    {voice.error && <p className="notice" role="alert">{voice.error}</p>}
  </section>
}
