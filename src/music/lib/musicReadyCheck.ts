import { supabase } from '../../lib/supabase'

const eventFor = (id: string) => 'synq:music-start:' + id
const canPlayEvent = (id: string) => 'synq:music-can-play:' + id

async function withStartDeadline<T>(signal: AbortSignal, request: (signal: AbortSignal) => PromiseLike<T>, timeoutMs = 1800) {
  const controller = new AbortController()
  const cancel = () => controller.abort()
  const timeout = window.setTimeout(cancel, timeoutMs)
  if (signal.aborted) cancel()
  else signal.addEventListener('abort', cancel, { once: true })
  try { return await request(controller.signal) }
  finally { window.clearTimeout(timeout); signal.removeEventListener('abort', cancel) }
}

export function notifyMusicStart(id: string) {
  window.dispatchEvent(new Event(eventFor(id)))
}
export function notifyMusicCanPlay(id: string) {
  window.dispatchEvent(new Event(canPlayEvent(id)))
}

function wait(ms: number, signal: AbortSignal, events: string[] = []) {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>(resolve => {
    const done = () => {
      window.clearTimeout(timer)
      signal.removeEventListener('abort', done)
      for (const event of events) window.removeEventListener(event, done)
      resolve()
    }
    const timer = window.setTimeout(done, Math.max(0, ms))
    for (const event of events) window.addEventListener(event, done, { once: true })
    signal.addEventListener('abort', done, { once: true })
  })
}

/** Returns seconds elapsed since the server's scheduled start. */
export async function waitForMusicStart(room: string, id: string, trackId: string, ready: () => boolean, signal: AbortSignal) {
  const client = supabase
  if (!client) return
  const deadline = performance.now() + 4500
  let reported: boolean = false
  while (!signal.aborted && performance.now() < deadline) {
    const playerReady: boolean = !reported && ready()
    const before = Date.now()
    const { data, error } = await withStartDeadline(signal, request =>
      client.rpc('room_music_player_ready', { room, requested_start: id, player_ready: playerReady }).abortSignal(request),
      Math.min(1800, Math.max(1, deadline - performance.now())))
    const after = Date.now()
    if (signal.aborted || error?.code === 'PGRST202' || (!error && data === null)) return
    let delay = 400
    if (!error && data && typeof data === 'object' && !Array.isArray(data)) {
      reported ||= playerReady
      const { starts_at, server_now, deadline: readyDeadline } = data
      if (typeof starts_at === 'number' && typeof server_now === 'number') {
        const start = (before + after) / 2 + starts_at - server_now
        await wait(start - after, signal)
        if (!signal.aborted) return Math.max(0, (Date.now() - start) / 1000)
        return
      }
      if (typeof readyDeadline === 'number' && typeof server_now === 'number') {
        delay = Math.max(100, Math.min(3000, readyDeadline - server_now + 100))
      }
    }
    if (!reported && !playerReady && ready()) continue
    await wait(Math.min(delay, deadline - performance.now()), signal,
      reported ? [eventFor(id)] : [eventFor(id), canPlayEvent(trackId)])
  }
}
