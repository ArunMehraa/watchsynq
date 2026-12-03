const CLIENT_KEY = 'auralis.spotify.clientId'
const TOKEN_KEY = 'auralis.spotify.tokens'
const OAUTH_KEY = 'auralis.spotify.oauth'
const SCOPES = 'streaming user-read-email user-read-private user-library-read user-follow-read playlist-read-private playlist-read-collaborative user-modify-playback-state user-read-playback-state'

type Tokens = { access_token: string; refresh_token: string; expires_at: number }
type OAuthPending = { state: string; verifier: string; redirect: string; account: string; clientId: string }
let account: string | null = null
let generation = 0
let refreshing: { key: string; promise: Promise<string> } | undefined

export const spotifyRedirectUri = () => new URL(import.meta.env.BASE_URL + 'music-callback.html', window.location.origin).href
export function spotifyClientId() {
  try { return localStorage.getItem(CLIENT_KEY) || import.meta.env.VITE_MUSIC_SPOTIFY_CLIENT_ID || '' }
  catch { return import.meta.env.VITE_MUSIC_SPOTIFY_CLIENT_ID || '' }
}
export function saveSpotifyClientId(value: string) {
  const clientId = value.trim()
  if (clientId === spotifyClientId()) return
  localStorage.setItem(CLIENT_KEY, clientId)
  generation++
  notifyConnection()
}

const notifyConnection = () => window.dispatchEvent(new Event('auralis:spotify-auth'))
const tokenKey = () => account ? `${TOKEN_KEY}:${account}:${spotifyClientId()}` : null

export function setSpotifyAccount(id: string | null) {
  if (id === account) return
  account = id
  generation++
  // Previous versions did not record which Synq account owned these tokens.
  try { sessionStorage.removeItem(TOKEN_KEY) } catch { /* Storage is unavailable. */ }
  notifyConnection()
}

export function rememberMusicRoom() {
  const id = sessionStorage.getItem('synq.music.currentRoom')
  if (id) sessionStorage.setItem('synq.music.oauthRoom', id)
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export async function beginSpotifyLogin(clientId: string): Promise<void> {
  if (!account) throw new Error('Sign in to Synq before connecting Spotify.')
  const owner = account
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(64)))
  const state = base64Url(crypto.getRandomValues(new Uint8Array(24)))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  const redirect = spotifyRedirectUri()
  sessionStorage.setItem(OAUTH_KEY, JSON.stringify({ state, verifier, redirect, account: owner, clientId } satisfies OAuthPending))
  const query = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: redirect, scope: SCOPES, code_challenge_method: 'S256', code_challenge: base64Url(digest), state })
  sessionStorage.setItem('synq.music.returnUrl', window.location.href)
  rememberMusicRoom()
  window.location.assign(`https://accounts.spotify.com/authorize?${query}`)
}

async function tokenRequest(body: URLSearchParams, previous?: Tokens): Promise<Tokens | null> {
  const response = await fetch('https://accounts.spotify.com/api/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body })
  const data = await response.json().catch(() => null)
  if (response.status === 400 && data?.error === 'invalid_grant') return null
  if (!response.ok) throw new Error(`Spotify sign-in failed (${response.status}).`)
  if (typeof data?.access_token !== 'string' || !Number.isFinite(data.expires_in)) throw new Error('Spotify returned an invalid session.')
  return {
    access_token: data.access_token,
    refresh_token: typeof data.refresh_token === 'string' ? data.refresh_token : previous?.refresh_token || '',
    expires_at: Date.now() + data.expires_in * 1000,
  }
}

function parseTokens(value: string | null): Tokens | null {
  try {
    const tokens = JSON.parse(value || 'null')
    return typeof tokens?.access_token === 'string' && typeof tokens?.refresh_token === 'string' &&
      Number.isFinite(tokens.expires_at) ? tokens : null
  } catch { return null }
}

function readTokens(key: string) {
  try { return parseTokens(localStorage.getItem(key) ?? sessionStorage.getItem(key)) }
  catch { return parseTokens(sessionStorage.getItem(key)) }
}

function writeTokens(key: string, value: Tokens | null) {
  const outgoing = value ? JSON.stringify(value) : null
  try {
    if (outgoing) localStorage.setItem(key, outgoing)
    else localStorage.removeItem(key)
    sessionStorage.removeItem(key)
  } catch {
    if (outgoing) sessionStorage.setItem(key, outgoing)
    else sessionStorage.removeItem(key)
  }
}

export function spotifySignedIn(): boolean {
  const key = tokenKey()
  const tokens = key && readTokens(key)
  return Boolean(tokens && (tokens.refresh_token || tokens.expires_at > Date.now()))
}

export function spotifySignOut(): void {
  const key = tokenKey()
  if (key) writeTokens(key, null)
  generation++
  sessionStorage.removeItem(OAUTH_KEY)
  notifyConnection()
}

export async function finishSpotifyLogin(): Promise<boolean> {
  const params = new URLSearchParams(sessionStorage.getItem('synq.music.spotifyResponse') || '')
  const pendingText = sessionStorage.getItem(OAUTH_KEY)
  if (!params.has('code') && !params.has('error')) return false
  sessionStorage.removeItem('synq.music.spotifyResponse')
  sessionStorage.removeItem(OAUTH_KEY)
  if (!pendingText || params.get('error')) throw new Error(params.get('error_description') || params.get('error') || 'Spotify sign-in was cancelled.')
  const pending = JSON.parse(pendingText) as OAuthPending
  const key = tokenKey()
  const clientId = spotifyClientId()
  if (!key || params.get('state') !== pending.state || pending.account !== account || pending.clientId !== clientId) {
    throw new Error('Spotify sign-in could not be verified. Please try again.')
  }
  const revision = generation
  const tokens = await tokenRequest(new URLSearchParams({ client_id: clientId, grant_type: 'authorization_code', code: params.get('code') || '', redirect_uri: pending.redirect, code_verifier: pending.verifier }))
  if (revision !== generation) return false
  if (!tokens) throw new Error('Spotify sign-in expired. Please try again.')
  writeTokens(key, tokens)
  notifyConnection()
  return true
}

export async function spotifyToken(rejectedToken?: string): Promise<string> {
  const key = tokenKey()
  const tokens = key && readTokens(key)
  if (!key || !tokens) throw new Error('Connect your Spotify account first.')
  if (tokens.access_token !== rejectedToken && tokens.expires_at > Date.now() + 60_000) return tokens.access_token
  if (refreshing?.key === key) return refreshing.promise
  const clientId = spotifyClientId()
  const revision = generation
  const refresh = async () => {
    const current = readTokens(key)
    if (revision !== generation || !current?.refresh_token) throw new Error('Spotify session expired. Connect again.')
    if (current.access_token !== rejectedToken && current.expires_at > Date.now() + 60_000) return current.access_token
    const next = await tokenRequest(new URLSearchParams({ client_id: clientId, grant_type: 'refresh_token', refresh_token: current.refresh_token }), current)
    const latest = readTokens(key)
    if (revision !== generation || !latest) throw new Error('The Spotify connection changed.')
    if (latest.access_token !== current.access_token) return latest.access_token
    if (next) {
      writeTokens(key, next)
      return next.access_token
    }
    spotifySignOut()
    throw new Error('Spotify access expired. Connect again.')
  }
  const promise = Promise.resolve(navigator.locks ? navigator.locks.request(key, refresh) : refresh())
  refreshing = { key, promise }
  try { return await promise }
  finally { if (refreshing?.promise === promise) refreshing = undefined }
}

export async function spotifyApi<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const request = (token: string) => fetch(`https://api.spotify.com/v1${path}`, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
  const token = await spotifyToken()
  let response = await request(token)
  if (response.status === 401) response = await request(await spotifyToken(token))
  if (!response.ok) {
    const detail = await response.json().catch(() => null) as { error?: { message?: string } } | null
    throw new Error(detail?.error?.message || `Spotify request failed (${response.status}).`)
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>
}
