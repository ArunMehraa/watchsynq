import { supabase } from './supabase'

export type DeviceJoinState = {
  id: string
  code: string | null
  status: 'waiting' | 'invited' | 'joined'
  room_id: string | null
  room_name: string | null
  host_name: string
  remaining_ms: number
}

export type DeviceJoinAction = 'read' | 'accept' | 'leave'

export function normalizeDeviceCode(input: string) {
  const code = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(code) ? code : ''
}

export async function inviteDevice(room: string, device_code: string) {
  if (!supabase) throw new Error('Supabase is unavailable.')
  const { data, error } = await supabase.rpc('invite_device_to_room', { room, device_code })
  if (error) throw error
  return data
}

export function deviceJoinError(error: unknown, fallback: string) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : ''
  if (code === 'anonymous_provider_disabled' || code === 'device_account_required') return 'Sign in with Google to get a device code on this installation.'
  if (code === 'PGRST202') return 'Device joining needs the Supabase database update.'
  if (code === 'over_request_rate_limit') return 'Too many attempts. Try again shortly.'
  return fallback
}
