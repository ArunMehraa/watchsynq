import { useEffect, useRef, useState } from 'react'
import { parseSubtitles, type SubtitleTrack, type Cue } from './stageEffects'
import type { PeerMessage } from './usePeerChannel'

type Signal = (event: string, data: Record<string, unknown>) => Promise<boolean>
export type Bookmark = { id: string; source: string; time: number; note: string; author: string }
export type Poll = { id: string; question: string; options: string[]; counts: number[]; closesAt: number }
export const emojis = ['🔥', '😂', '❤️', '🤯', '👏', '🎉', '😮', '😭']
type ToolsState = { bookmarks: Bookmark[]; poll: Poll | null }
const blank: ToolsState = { bookmarks: [], poll: null }

export function useWatchTools(host: boolean, sender: string, author: string, online: boolean, send: Signal,
  publish: (data: Record<string, unknown>) => Promise<boolean>) {
  const [state, setState] = useState<ToolsState>(blank)
  const latestState = useRef<ToolsState>(blank)
  const [track, setTrack] = useState<SubtitleTrack | null>(null)
  const trackRef = useRef<SubtitleTrack | null>(null)
  const [voted, setVoted] = useState<string | null>(null)
  const [clock, setClock] = useState(Date.now)
  const [subtitleError, setSubtitleError] = useState('')
  const votes = useRef(new Map<string, number>())
  const captionParts = useRef<{ id: string; source: string; total: number; parts: Map<number, Cue[]> } | null>(null)
  const synced = useRef(false)

  function setTools(next: ToolsState) {
    latestState.current = next
    setState(next)
  }

  function setCaptions(next: SubtitleTrack | null) {
    trackRef.current = next
    setTrack(next)
  }

  function sendCaptions(value: SubtitleTrack | null, to?: string) {
    if (!value) { publish({ type: 'captions-clear', to }); return }
    const id = crypto.randomUUID()
    const chunks: Cue[][] = [[]]
    const encoder = new TextEncoder()
    let bytes = 0
    for (const cue of value.cues) {
      const size = encoder.encode(JSON.stringify(cue)).length + 1
      if (bytes + size > 14_000) { chunks.push([]); bytes = 0 }
      chunks.at(-1)!.push(cue)
      bytes += size
    }
    chunks.forEach((cues, index) => publish({
      type: 'captions', id, to, source: value.source, index, total: chunks.length, cues,
    }))
  }

  useEffect(() => {
    if (host) {
      if (online) void publish({ type: 'state', ...latestState.current })
      return
    }
    setTools(blank)
    setCaptions(null)
    captionParts.current = null
    setVoted(null)
    synced.current = false
    if (!online) return
    const request = () => { if (!synced.current) void send('tools-request', {}) }
    request()
    const timer = window.setInterval(request, 3000)
    return () => window.clearInterval(timer)
  }, [online, host, send, publish])

  const activeTimer = Boolean(state.poll && clock < state.poll.closesAt)
  useEffect(() => {
    if (!activeTimer) return
    const timer = window.setInterval(() => {
      setClock(Date.now())
    }, 150)
    return () => window.clearInterval(timer)
  }, [activeTimer])

  function mutation(next: ToolsState) {
    setTools(next)
    publish({ type: 'state', ...next })
  }

  function saveBookmark(bookmark: Bookmark) {
    const now = latestState.current
    if (now.bookmarks.some(item => item.id === bookmark.id)) return
    const bookmarks = [...now.bookmarks, bookmark].slice(-60)
    while (new TextEncoder().encode(JSON.stringify(bookmarks)).length > 32_000) bookmarks.shift()
    mutation({ ...now, bookmarks })
  }

  function bookmark(source: string, time: number, note: string) {
    if (!online) return
    const item = { id: crypto.randomUUID(), source, time, note: note.trim().slice(0, 100), author }
    if (host) saveBookmark(item)
    else void send('tools-bookmark', item)
  }

  async function launch(question: string, options: string[]) {
    if (!host || !online) return 'Connect to encrypted room tools to launch a poll.'
    if ((latestState.current.poll?.closesAt ?? 0) > Date.now()) return 'Wait for the current poll to close.'
    const text = question.trim().slice(0, 120)
    const choices = options.map(option => option.trim()).filter(Boolean)
    if (!text) return 'Enter a poll question.'
    if (choices.length < 2 || choices.length > 4 || choices.some(choice => choice.length > 60)) {
      return 'Enter 2–4 options, up to 60 characters each.'
    }
    if (new Set(choices.map(choice => choice.toLowerCase())).size !== choices.length) return 'Enter a different answer on each line.'
    const poll = {
      id: crypto.randomUUID(), question: text, options: choices, counts: choices.map(() => 0), closesAt: Date.now() + 15000,
    }
    if (!await publish({ type: 'state', ...latestState.current, poll })) return 'Could not launch the poll. Try again.'
    votes.current.clear()
    setVoted(null)
    setClock(Date.now())
    setTools({ ...latestState.current, poll })
    return null
  }

  function recordVote(id: string, index: number, voter: string) {
    const now = latestState.current
    const poll = now.poll
    if (!poll || poll.id !== id || Date.now() >= poll.closesAt || votes.current.has(voter)
      || !Number.isInteger(index) || index < 0 || index >= poll.options.length) return
    votes.current.set(voter, index)
    mutation({ ...now, poll: { ...poll, counts: poll.counts.map((count, current) => current === index ? count + 1 : count) } })
    if (voter !== sender) publish({ type: 'voted', to: voter, poll: id })
  }

  function vote(index: number) {
    const poll = state.poll
    if (!online || !poll || Date.now() >= poll.closesAt || voted === poll.id) return
    if (host) { recordVote(poll.id, index, sender); setVoted(poll.id) }
    else void send('tools-vote', { id: poll.id, index })
  }

  async function loadSubtitles(file: File | undefined, source: string) {
    if (!host || !source || !online || !file) return
    try {
      if (!/\.(vtt|srt)$/i.test(file.name) || file.size > 180_000) throw new Error('Choose an SRT or VTT file up to 180 KB.')
      const cues = parseSubtitles(await file.text())
      if (!cues.length || cues.length > 1500) throw new Error('The file needs between 1 and 1,500 valid cues.')
      setSubtitleError('')
      const next = { source, cues }
      setCaptions(next)
      sendCaptions(next)
    } catch (error) {
      setSubtitleError(error instanceof Error ? error.message : 'Could not read the subtitle file.')
    }
  }

  function clearSubtitles() {
    if (!host || !online) return
    setCaptions(null)
    sendCaptions(null)
  }

  function receiveRequest({ event, data, sender: from }: PeerMessage) {
    if (!host || !online) return
    if (event === 'tools-request') {
      publish({ type: 'state', to: from, ...latestState.current })
      sendCaptions(trackRef.current, from)
      if (latestState.current.poll && votes.current.has(from)) publish({ type: 'voted', to: from, poll: latestState.current.poll.id })
    }
    if (event === 'tools-bookmark' && typeof data.id === 'string' && data.id.length === 36
      && typeof data.source === 'string' && data.source.length <= 2060
      && typeof data.time === 'number' && Number.isFinite(data.time) && data.time >= 0 && data.time <= 864000
      && typeof data.note === 'string' && typeof data.author === 'string') {
      saveBookmark({ id: data.id, source: data.source, time: data.time, note: data.note.slice(0, 100), author: data.author.slice(0, 100) })
    }
    if (event === 'tools-vote' && typeof data.id === 'string' && typeof data.index === 'number') recordVote(data.id, data.index, from)
  }

  function receiveState(data: Record<string, unknown>) {
    if (host || !online) return
    if (data.to !== undefined && data.to !== sender) return
    if (data.type === 'state' && Array.isArray(data.bookmarks) && data.bookmarks.length <= 60) {
      setClock(Date.now())
      if (data.to === sender) synced.current = true
      setTools({ bookmarks: data.bookmarks as Bookmark[], poll: (data.poll ?? null) as Poll | null })
      return
    }
    if (data.type === 'voted' && typeof data.poll === 'string') setVoted(data.poll)
    if (data.type === 'captions-clear') { setCaptions(null); captionParts.current = null }
    if (data.type !== 'captions' || typeof data.source !== 'string' || typeof data.id !== 'string' ||
      typeof data.index !== 'number' || typeof data.total !== 'number' || !Number.isInteger(data.index) ||
      !Number.isInteger(data.total) || data.total < 1 || data.total > 150 || data.index < 0 || data.index >= data.total ||
      !Array.isArray(data.cues) || data.cues.length > 1500) return
    if (captionParts.current?.id !== data.id) captionParts.current = { id: data.id, source: data.source, total: data.total, parts: new Map() }
    const incoming = captionParts.current
    if (incoming.total !== data.total || incoming.source !== data.source) return
    incoming.parts.set(data.index, data.cues as Cue[])
    if (incoming.parts.size === incoming.total) {
      const cues = [...incoming.parts.entries()].sort(([a], [b]) => a - b).flatMap(([, part]) => part)
      setCaptions({ source: incoming.source, cues })
      captionParts.current = null
    }
  }

  return { state, track, subtitleError, voted, clock, bookmark, launch, vote, loadSubtitles, clearSubtitles, receiveRequest, receiveState }
}
