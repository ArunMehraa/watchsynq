import MusicControls from './App'
import './room.css'
import './listening-stage.css'
import './listen-console.css'
import './listening-room.css'
import './mobile-listening.css'
import type { StudioProps } from './sync'

export default function RoomMusic(props: StudioProps) {
  return <div className="room-music-panel"><MusicControls {...props} /></div>
}
