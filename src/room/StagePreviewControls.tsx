import { Maximize, Pause, Play, X } from 'lucide-react'

export function StagePreviewControls({ onRestore, onClose, closing, playback }: {
  onRestore: () => void
  onClose?: () => void
  closing: boolean
  playback?: { playing: boolean; disabled?: boolean; toggle: () => void }
}) {
  const label = playback?.playing ? 'Pause room video' : 'Play room video'
  return <div className="stage-preview-controls" role="group" aria-label="Mini-player controls">
    {playback && <button type="button" className="icon-button" disabled={playback.disabled}
      onClick={playback.toggle} aria-label={label} title={label}>
      {playback.playing ? <Pause size={16} /> : <Play size={16} />}
    </button>}
    <button type="button" className="icon-button" onClick={onRestore} aria-label="Return to room player" title="Return to room player">
      <Maximize size={16} />
    </button>
    {onClose && <button type="button" className="icon-button" disabled={closing} onClick={onClose} aria-label="Close room video" title="Close room video">
      <X size={16} />
    </button>}
  </div>
}
