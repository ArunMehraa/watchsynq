import { useLayoutEffect, useRef, useState } from 'react'
import type { ChatMessage } from '../lib/supabase'

export function useChatScroll(messages: ChatMessage[]) {
  const viewport = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const position = useRef<{ id?: string; offset: number; scrollTop: number } | null>(null)
  const [showLatest, setShowLatest] = useState(false)

  function find(id: string) {
    return content.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`)
  }

  function onScroll() {
    const log = viewport.current
    if (!log?.clientHeight) return
    const pinned = log.scrollHeight - log.scrollTop - log.clientHeight < 48
    if (pinned) position.current = null
    else {
      const row = Array.from(content.current?.querySelectorAll<HTMLElement>(':scope > [data-message-id]') ?? [])
        .find(element => element.offsetTop + element.offsetHeight > log.scrollTop)
      position.current = { id: row?.dataset.messageId, offset: row ? row.offsetTop - log.scrollTop : 0, scrollTop: log.scrollTop }
    }
    setShowLatest(!pinned)
  }

  function restore() {
    const log = viewport.current
    if (!log?.clientHeight) return
    const previous = position.current
    const row = previous?.id ? find(previous.id) : undefined
    const next = previous ? row ? row.offsetTop - previous.offset : previous.scrollTop : log.scrollHeight - log.clientHeight
    if (Math.abs(log.scrollTop - next) >= 1) log.scrollTop = next
  }

  const lastMessage = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    const latest = messages.at(-1)?.id
    if (latest && lastMessage.current && latest !== lastMessage.current && viewport.current?.clientHeight &&
      messages.some(message => message.id === lastMessage.current)) {
      find(latest)?.setAttribute('data-arrived', '')
    }
    lastMessage.current = latest
    restore()
  }, [messages])
  useLayoutEffect(() => {
    if (!viewport.current || !content.current || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(restore)
    observer.observe(viewport.current)
    observer.observe(content.current)
    return () => observer.disconnect()
  }, [])

  return {
    viewport, content, showLatest, onScroll,
    latest() { position.current = null; setShowLatest(false); restore() },
    jump(id: string) {
      const log = viewport.current
      const row = find(id)
      if (!log || !row) return
      log.scrollTop = Math.max(0, row.offsetTop - 8)
      onScroll()
      row.focus({ preventScroll: true })
    },
  }
}
