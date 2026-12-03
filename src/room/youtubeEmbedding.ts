import { useSyncExternalStore } from 'react'

const key = 'synq.youtube.embed-blocks'
const expiry = 7 * 24 * 60 * 60 * 1000
const validId = /^[\w-]{11}$/
let blocked: Map<string, number> | undefined
let revision = 0
const listeners = new Set<() => void>()

function blocks() {
  if (blocked) return blocked
  blocked = new Map()
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (stored && typeof stored === 'object') {
      for (const [id, until] of Object.entries(stored)) {
        if (validId.test(id) && typeof until === 'number' && until > Date.now()) blocked.set(id, until)
      }
    }
  } catch { /* A browser without storage still filters for this page. */ }
  return blocked
}

export function isYouTubeEmbedBlocked(id: string) {
  return (blocks().get(id) ?? 0) > Date.now()
}

export function recordYouTubeEmbedError(id: string | undefined, code: number) {
  if ((code !== 101 && code !== 150) || !id || !validId.test(id)) return
  const current = blocks()
  current.delete(id)
  current.set(id, Date.now() + expiry)
  for (const [item, until] of current) if (until <= Date.now() || current.size > 250) current.delete(item)
  try { localStorage.setItem(key, JSON.stringify(Object.fromEntries(current))) } catch { /* Keep the in-memory list. */ }
  revision++
  listeners.forEach(listener => listener())
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function useYouTubeEmbedBlocks() {
  return useSyncExternalStore(subscribe, () => revision)
}
