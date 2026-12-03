import { ArrowUp, Play } from 'lucide-react'
import type { ReactNode } from 'react'

type Row = { id: string; title: string; detail?: string; art?: ReactNode; votes: number; voted: boolean }
export function QueueList({ rows, vote, play, busy, playDisabled }: {
  rows: Row[]; vote: (id: string) => void; play?: (id: string) => void; busy?: boolean; playDisabled?: boolean
}) {
  return <ol className="queue-list">{rows.map(item => <li key={item.id}>
    {item.art}<div className="queue-info"><strong>{item.title}</strong>{item.detail && <small>{item.detail}</small>}</div>
    <div className="queue-item-actions">{play && <button type="button" className="icon-button" disabled={playDisabled}
      aria-label={`Play ${item.title}`} onClick={() => play(item.id)}><Play size={14}/></button>}
      <button type="button" className="vote-button" disabled={busy} aria-pressed={item.voted}
        aria-label={`${item.voted ? 'Remove upvote for' : 'Upvote'} ${item.title}`} onClick={() => vote(item.id)}><ArrowUp size={15}/> {item.votes}</button>
    </div></li>)}</ol>
}
