import { useEffect, useEffectEvent } from 'react'
import { isRoomId, supabase } from '../lib/supabase'

export function useRoomDirectoryChanges(userId: string, onRemoved: (roomId: string) => void, onConnected?: () => void) {
  const remove = useEffectEvent(onRemoved)
  const connected = useEffectEvent(() => onConnected?.())

  useEffect(() => {
    const client = supabase
    if (!client) return
    let active = true
    let channel: ReturnType<typeof client.channel> | undefined
    void client.realtime.setAuth().then(() => {
      if (!active) return
      channel = client.channel(`synq:room-directory:${userId}`, { config: { private: true } })
        .on('broadcast', { event: 'room-removed' }, ({ payload }) => {
          if (active && typeof payload?.room_id === 'string' && isRoomId(payload.room_id)) remove(payload.room_id)
        }).subscribe(status => {
          if (active && status === 'SUBSCRIBED') connected()
        })
    }).catch(() => undefined)
    return () => {
      active = false
      if (channel) void client.removeChannel(channel)
    }
  }, [userId])
}
