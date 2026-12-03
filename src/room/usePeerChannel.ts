import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'

export type PeerMessage = { sender: string; event: string; data: Record<string, unknown> }

export function usePeerChannel(roomId: string, sender: string, receive: (message: PeerMessage) => void) {
  const handler = useRef(receive)
  const current = useRef<RealtimeChannel | null>(null)
  const [active, setActive] = useState(false)
  useEffect(() => { handler.current = receive }, [receive])
  useEffect(() => {
    const client = supabase
    if (!client) return
    let active = true
    let channel: RealtimeChannel | undefined
    void client.realtime.setAuth().then(() => {
      if (!active) return
      channel = client.channel(`synq:peer:${roomId}`, { config: { private: true, broadcast: { self: false, ack: true } } })
      const peer = channel
      peer.on('broadcast', { event: 'peer' }, ({ payload }) => {
        if (!active || !payload || typeof payload.sender !== 'string' || payload.sender === sender ||
          payload.sender.length > 64 || typeof payload.event !== 'string' || !payload.data || typeof payload.data !== 'object') return
        handler.current(payload as PeerMessage)
      }).subscribe(status => {
        if (!active) return
        current.current = status === 'SUBSCRIBED' ? peer : null
        setActive(status === 'SUBSCRIBED')
      })
    }).catch(() => { if (active) setActive(false) })
    return () => {
      active = false
      current.current = null
      if (channel) void client.removeChannel(channel)
    }
  }, [roomId, sender])

  const send = useCallback((event: string, data: Record<string, unknown>) => {
    void current.current?.send({ type: 'broadcast', event: 'peer', payload: { sender, event, data } }).catch(() => undefined)
  }, [sender])
  return { active, send }
}
