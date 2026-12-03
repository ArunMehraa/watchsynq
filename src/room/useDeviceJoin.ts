import { useCallback, useEffect, useRef, useState } from 'react'
import { deviceJoinError, type DeviceJoinAction, type DeviceJoinState } from '../lib/deviceJoin'
import { accountClient, supabase } from '../lib/supabase'

let signingIn: Promise<void> | null = null

function signInGuest() {
  const client = supabase
  if (!client) return Promise.reject(new Error('Supabase is unavailable.'))
  if (client === accountClient) return Promise.reject({ code: 'device_account_required' })
  signingIn ??= client.auth.signInAnonymously({ options: { data: { name: 'Guest' } } })
    .then(({ error }) => { if (error) throw error })
    .finally(() => { signingIn = null })
  return signingIn
}

async function updateJoin(id: string, action: DeviceJoinAction, signal: AbortSignal) {
  if (!supabase) throw new Error('Supabase is unavailable.')
  const { data, error } = await supabase.rpc('update_device_join', { join_id: id, action }).abortSignal(signal)
  if (error) throw error
  return data
}

export function useDeviceJoin(enabled: boolean, userId: string | null, authLoading: boolean) {
  const [join, setJoin] = useState<DeviceJoinState | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const state = useRef<DeviceJoinState | null>(null)
  const expiredJoin = useRef<string | null>(null)
  const acting = useRef(false)
  const previousUser = useRef(userId)
  const revision = useRef(0)
  const leaseTimer = useRef<number | undefined>(undefined)
  const [ended, setEnded] = useState(false)

  const publish = useCallback((next: DeviceJoinState | null, requestedAt: number) => {
    window.clearTimeout(leaseTimer.current)
    if (!next && state.current?.status === 'joined') setEnded(true)
    state.current = next
    setJoin(next)
    if (next?.status === 'joined') {
      setEnded(false)
      const deadline = requestedAt + next.remaining_ms
      leaseTimer.current = window.setTimeout(() => {
        revision.current++
        expiredJoin.current = next.id
        state.current = null
        setJoin(null)
        setEnded(true)
        setAttempt(value => value + 1)
      }, Math.max(0, deadline - performance.now()))
    }
  }, [])

  useEffect(() => () => { window.clearTimeout(leaseTimer.current) }, [])

  useEffect(() => {
    if (previousUser.current === userId) return
    previousUser.current = userId
    revision.current++
    expiredJoin.current = null
    publish(null, performance.now())
  }, [userId, publish])

  useEffect(() => {
    if (!enabled || authLoading) return
    const client = supabase
    if (!client) {
      setError('Device joining is unavailable until Synq is connected to Supabase.')
      return
    }
    const controller = new AbortController()
    let timer: number | undefined

    async function poll() {
      if (!client || controller.signal.aborted) return
      if (acting.current) {
        timer = window.setTimeout(() => void poll(), 1000)
        return
      }
      const version = revision.current
      const requestedAt = performance.now()
      let delay = 1500
      try {
        if (!userId) {
          await signInGuest()
          return
        }
        if (expiredJoin.current) {
          await updateJoin(expiredJoin.current, 'leave', controller.signal)
          if (controller.signal.aborted || version !== revision.current) return
          expiredJoin.current = null
        }
        let next: DeviceJoinState | null
        if (state.current) {
          next = await updateJoin(state.current.id, 'read', controller.signal)
        } else {
          const result = await client.rpc('open_device_join').abortSignal(controller.signal)
          if (result.error) throw result.error
          next = result.data
        }
        if (controller.signal.aborted || version !== revision.current || acting.current) return
        publish(next, requestedAt)
        setError('')
        if (next?.status === 'joined') delay = 15000
      } catch (cause) {
        if (controller.signal.aborted || version !== revision.current) return
        setError(deviceJoinError(cause, userId ? 'Could not reach the room service. Try again.' : 'Could not start guest sign-in. Try again.'))
        if (!userId) return
        delay = 5000
      } finally {
        if (userId && !controller.signal.aborted) timer = window.setTimeout(() => void poll(), delay)
      }
    }

    setError('')
    timer = window.setTimeout(() => void poll(), 0)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [enabled, userId, authLoading, attempt, publish])

  async function respond(action: 'accept' | 'leave') {
    const current = state.current
    if (!current || acting.current) return false
    acting.current = true
    const version = ++revision.current
    setBusy(true)
    setError('')
    const controller = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 10000)
    try {
      const requestedAt = performance.now()
      const next = await updateJoin(current.id, action, controller.signal)
      if (version !== revision.current) return false
      publish(next, requestedAt)
      if (action === 'leave') setEnded(false)
      if (!next || action === 'accept') setAttempt(value => value + 1)
      return action === 'leave' || next?.status === 'joined'
    } catch (cause) {
      if (version === revision.current) setError(deviceJoinError(cause, action === 'leave' ? 'Could not disconnect. Try again.' : 'Could not accept the invitation. Try again.'))
      return false
    } finally {
      window.clearTimeout(timer)
      revision.current++
      acting.current = false
      setBusy(false)
    }
  }

  return { join, error, busy, ended, respond, retry: () => setAttempt(value => value + 1) }
}
