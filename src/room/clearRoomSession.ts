import { clearRoomDirectory } from '../lib/roomDirectoryCache'
import { clearRoomDevice } from './roomDeviceStore'

export function clearRoomSession(userId: string, roomId: string) {
  clearRoomDirectory(userId)
  try { sessionStorage.removeItem(`synq:playback:${roomId}:${userId}`) } catch { /* Storage is optional. */ }
  void clearRoomDevice(JSON.stringify([userId, roomId])).catch(() => undefined)
}
