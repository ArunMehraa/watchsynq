import type { Room } from './supabase'

const maxAge = 5 * 60_000
const cacheKey = (userId: string) => `synq.room-directory.v1.${userId}`

export function readRoomDirectory(userId: string): { rooms: Room[]; savedAt: number } | null {
  try {
    const entry = JSON.parse(sessionStorage.getItem(cacheKey(userId)) ?? 'null')
    if (Array.isArray(entry?.rooms) && Number.isFinite(entry.savedAt) && Date.now() - entry.savedAt < maxAge) return entry
  } catch {
    // The directory still works when browser storage is unavailable.
  }
  return null
}

export function saveRoomDirectory(userId: string, rooms: Room[], savedAt = Date.now()) {
  try {
    sessionStorage.setItem(cacheKey(userId), JSON.stringify({ rooms, savedAt }))
  } catch {
    // Browser storage is optional.
  }
}

export function updateCachedRoom(userId: string, { id, host_id, name, created_at, slug, invite_code, picture }: Room) {
  const entry = readRoomDirectory(userId)
  if (!entry) return
  const room = { id, host_id, name, created_at, slug, invite_code, picture }
  const existing = entry.rooms.find(item => item.id === id)
  const rooms = existing
    ? entry.rooms.map(item => item.id === id ? room : item)
    : [...entry.rooms, room].sort((a, b) => b.created_at.localeCompare(a.created_at))
  saveRoomDirectory(userId, rooms, entry.savedAt)
}

export function clearRoomDirectory(userId: string) {
  try {
    sessionStorage.removeItem(cacheKey(userId))
  } catch {
    // Browser storage is optional.
  }
}
