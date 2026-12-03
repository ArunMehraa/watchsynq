import { createClient } from '@supabase/supabase-js'
import { normalizeRoomAddress, parseRoomAddress, uuidPattern } from './roomAddress'
import type { DeviceJoinAction, DeviceJoinState } from './deviceJoin'
import type { Json } from '../room/mediaSource'

export type Room = {
  id: string
  host_id: string
  name: string
  created_at: string
  slug?: string | null
  invite_code?: string | null
  picture?: string | null
}

export type WatchRoom = Room & {
  video_id: string | null
  queue_item_id: string | null
  playback_id?: string
  watch_party_url?: string | null
  watch_party_starts_at?: string | null
  media_source: Json
  controller_id?: string | null
  control_epoch?: number
}

export type ControlMember = { id: string; name: string; can_control: boolean }
export type RoomControls = { controller_id: string; control_epoch: number; members: ControlMember[] }
export type JoinRequest = {
  room_id: string
  room_name: string
  requester_id: string
  requester_name: string
  requested_at: string
}
export type RoomAdmission = {
  status: 'ready' | 'missing' | 'available' | 'pending' | 'denied'
  room_name: string | null
  retry_at: string | null
}

export type WatchHistoryEntry = {
  id: string
  room_id: string
  media_source: Json
  title: string | null
  started_at: string
}

export type ChatMessage = {
  id: string
  room_id: string
  user_id: string | null
  author: string
  body: string
  video_id: string | null
  video_time: number | null
  created_at: string
  entry_kind?: 'message' | 'reaction' | 'playback' | 'join'
  has_image?: boolean
  key_epoch?: string | null
  image_type?: string | null
  locked?: boolean
  reply_to?: string
  delivered_at?: string | null
  delivery?: 'pending' | 'sent' | 'delivered' | 'failed'
}

export type ChatRecord = Omit<ChatMessage, 'body' | 'entry_kind' | 'image_type' | 'locked' | 'reply_to' | 'delivery'> & {
  body: string | null; sealed_body: string | null; entry_kind?: Exclude<ChatMessage['entry_kind'], 'join'>
}
export type ChatKeyEnvelope = { epoch: string; commitment: string; publisher_key: string; envelope: string }

export type QueueItem = {
  queued_by?: string | null
  id: string
  video_id: string | null
  media_source: Json
  title: string
  channel_name: string | null
  duration: number | null
  votes: number
  voted: boolean
}

type ReadOnlyTable<Row, Relationships extends unknown[] = []> = {
  Row: Row
  Insert: never
  Update: never
  Relationships: Relationships
}

export type RoomCryptoDevice = { peer_id: string; user_id: string; display_name: string; public_key: string }

type Database = {
  public: {
    Tables: {
      rooms: Omit<ReadOnlyTable<WatchRoom & { creation_key: string }>, 'Update'> & {
        Update: { video_id?: string | null; queue_item_id?: string | null; media_source?: Json }
      }
      room_queue: ReadOnlyTable<{id: string; room_id: string; title: string; channel_name: string | null; queued_by: string | null}>
      room_watch_history: ReadOnlyTable<WatchHistoryEntry>
      room_chat: ReadOnlyTable<ChatMessage>
      profiles: ReadOnlyTable<{
        id: string
        display_name: string
        avatar_url: string | null
        updated_at: string
      }>
      room_members: ReadOnlyTable<{
        room_id: string
        user_id: string
        joined_at: string
      }, [{
        foreignKeyName: 'room_members_room_id_fkey'
        columns: ['room_id']
        isOneToOne: false
        referencedRelation: 'rooms'
        referencedColumns: ['id']
      }]>
    }
    Views: Record<never, never>
    Functions: {
      desktop_room_summaries: { Args: Record<never, never>; Returns: { room_id: string; mode: string; present: number; delegated: boolean; avatars: string[] }[] }
      sync_live_room: { Args: { room: string }; Returns: Json }
      publish_live_room: { Args: { room: string; expected_epoch: number; stage_mode: string; media_url: string | null;
        video_key: string | null; expected_item: string | null; is_playing: boolean; anchor_seconds: number; playback_rate: number;
        duration_seconds?: number | null }; Returns: boolean }
      retain_room_music: { Args: { room: string; expected_epoch: string; author_peer: string; expected_control_epoch: number;
        packet_number: number; encrypted_payload: string }; Returns: string }
      read_retained_room_music: { Args: { room: string }; Returns: Json }
      leave_room: { Args: { room: string }; Returns: boolean }
      delete_room: { Args: { room: string }; Returns: boolean }
      register_room_crypto_device: { Args: { room: string; peer: string; device_key: string }; Returns: boolean }
      read_room_crypto_devices: { Args: { room: string; target_peer?: string }; Returns: RoomCryptoDevice[] }
      open_device_join: { Args: Record<never, never>; Returns: DeviceJoinState }
      update_device_join: { Args: { join_id: string; action: DeviceJoinAction }; Returns: DeviceJoinState | null }
      invite_device_to_room: { Args: { room: string; device_code: string }; Returns: boolean }
      read_room_chat_key_state: { Args: { room: string; device_key: string }; Returns: { epoch: string; commitment: string | null; envelopes: ChatKeyEnvelope[] }[] }
      publish_room_chat_key: { Args: { room: string; expected_epoch: string; key_commitment: string; publisher_peer: string; recipient_peer: string; recipient_public_key: string; key_envelope: string }; Returns: boolean }
      reset_room_chat_key: { Args: { room: string; expected_epoch: string }; Returns: boolean }
      recover_room_chat_key: { Args: { room: string; expected_epoch: string; requester_peer: string }; Returns: boolean }
      send_room_private_chat: { Args: { room: string; message_id: string; expected_epoch: string; author_peer: string; sealed_content: string; sealed_attachment: string | null; kind: 'message' | 'reaction' }; Returns: boolean }
      begin_room_music_start: { Args: { room: string; start_id: string; connected_users: string[] }; Returns: boolean }
      room_music_player_ready: { Args: { room: string; requested_start: string; player_ready?: boolean }; Returns: Json }
      confirm_room_chat_delivery: { Args: { room: string; message_ids: string[] }; Returns: undefined }
      read_room_private_chat: { Args: { room: string }; Returns: ChatRecord[] }
      read_room_private_chat_image: { Args: { room: string; message_id: string }; Returns: { sealed_image: string }[] }
      publish_room_activity: { Args: { room: string; expected_epoch: string; author_peer: string; expected_control_epoch: number;
        scope: 'controller' | 'participant' | 'pointer'; packet_number: number; encrypted_payload: string };
        Returns: 'sent' | 'key-changed' | 'control-changed' | 'unavailable' }
      read_room_chat_image: { Args: { room: string; message_id: string }; Returns: { mime: string; base64: string }[] }
      clear_room_chat: { Args: { room: string }; Returns: string }
      update_room_watch_party: { Args: { room: string; action: 'set' | 'start' | 'end'; link: string }; Returns: { url: string | null; starts_at: string | null }[] }
      set_room_picture: { Args: { room: string; new_picture: string | null }; Returns: undefined }
      remove_room_member: { Args: { room: string; member: string }; Returns: boolean }
      read_room_controls: { Args: { room: string }; Returns: RoomControls[] }
      send_room_playback_command: { Args: { room: string; expected_source: string | null; expected_item: string | null; command: string; value?: number; queue_item?: string }; Returns: undefined }
      claim_room_control: { Args: { room: string }; Returns: undefined }
      set_room_control_access: { Args: { room: string; member: string; allowed: boolean }; Returns: undefined }
      request_room_access: { Args: { address: string; submit?: boolean; retry_denied?: boolean }; Returns: RoomAdmission[] }
      resolve_room_invite_code: { Args: { code: string }; Returns: string | null }
      read_room_join_requests: { Args: { room: string }; Returns: JoinRequest[] }
      decide_room_join_request: { Args: { room: string; requester: string; admit: boolean }; Returns: boolean }
      remove_watch_queue_item: { Args: { room: string; item: string }; Returns: undefined }
      read_media_queue: { Args: { room: string }; Returns: QueueItem[] }
      add_media_queue: { Args: { room: string; media: Json; media_title: string; media_channel: string | null; media_duration: number | null }; Returns: undefined }
      set_room_vote: { Args: { item: string; voted: boolean }; Returns: undefined }
      advance_media_queue: { Args: { room: string; expected_source: string | null; expected_item: string | null }; Returns: WatchRoom[] }
      play_room_queue_item: { Args: { room: string; expected_source: string | null; expected_item: string | null; selected_item: string }; Returns: WatchRoom[] }
      create_room_with_picture: { Args: { room_name: string; request_id: string; new_picture: string; requested_slug?: string | null }; Returns: WatchRoom[] }
      create_clubhouse: { Args: { room_name: string; request_id: string; requested_slug: string }; Returns: WatchRoom[] }
      set_clubhouse_slug: { Args: { room: string; requested_slug: string }; Returns: WatchRoom[] }
      join_clubhouse: { Args: { handle: string }; Returns: WatchRoom[] }
      record_room_play: { Args: { room: string; expected_source: string; expected_item: string | null; media_title?: string }; Returns: boolean }
      create_room: { Args: { room_name: string; request_id: string }; Returns: Room[] }
      join_room: { Args: { invite_id: string }; Returns: Room[] }
    }
    Enums: Record<never, never>
    CompositeTypes: Record<never, never>
  }
}

const url = import.meta.env.VITE_SUPABASE_URL?.trim()
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()

function isProjectUrl(value: string) {
  try {
    const parsed = new URL(value)
    return parsed.protocol === 'https:' || (
      parsed.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
    )
  } catch {
    return false
  }
}

export function isDeviceJoinLocation() {
  const params = new URLSearchParams(window.location.search)
  return params.get('device') === '1' || params.get('family') === 'display'
}

function guestStorage() {
  try {
    const storage = window.sessionStorage
    storage.setItem('synq.guest.storage-check', '1')
    storage.removeItem('synq.guest.storage-check')
    return storage
  } catch {
    return undefined
  }
}

// Keep the socket heartbeat independent of the media/UI thread where workers are available.
const realtime = { worker: typeof Worker !== 'undefined' }

export const accountClient = url && key?.startsWith('sb_publishable_') && isProjectUrl(url)
  ? createClient<Database>(url, key, { realtime, auth: { flowType: 'pkce' } })
  : null

export let supabase = accountClient
let guestClient: typeof accountClient = null

export function setRoomAuthClient(client: typeof accountClient) {
  supabase = client
}

export async function prepareRoomAuth(deviceJoin: boolean) {
  const account = accountClient
  if (!deviceJoin || !account) return account
  // Wait for any Google callback before choosing an isolated guest session.
  const { data } = await account.auth.getSession()
  if (data.session && !data.session.user.is_anonymous) return account
  if (!guestClient) {
    const storage = guestStorage()
    guestClient = createClient<Database>(url!, key!, { realtime, auth: {
      storageKey: 'synq.guest.auth', storage, persistSession: Boolean(storage), detectSessionInUrl: false,
    } })
  }
  return guestClient
}

export function roomIdFromInput(input: string) {
  const value = input.trim()
  try {
    const url = new URL(value)
    const invite = url.searchParams.get('join')
    if (invite) return normalizeRoomAddress(invite)
    return readRoomRoute(url.pathname)
  } catch {
    return parseRoomAddress(value) ?? normalizeRoomAddress(value)
  }
}

export function isRoomId(value: string) { return uuidPattern.test(value) }

export function inviteUrl(id?: string) {
  const url = new URL(import.meta.env.BASE_URL, window.location.origin)
  if (id) url.searchParams.set('join', id)
  return url.toString()
}

export function watchRoomUrl(id: string) {
  return new URL(`room/${id}`, inviteUrl()).toString()
}

export function readRoomRoute(pathname: string) {
  if (!pathname.startsWith(import.meta.env.BASE_URL)) return null
  return parseRoomAddress(pathname.slice(import.meta.env.BASE_URL.length))
}

export function deviceJoinUrl(room?: string) {
  const route = new URL(room ? watchRoomUrl(room) : inviteUrl())
  route.searchParams.set('device', '1')
  return route.toString()
}
