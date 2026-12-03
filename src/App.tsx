import { ProgressiveImage } from './ProgressiveImage'
import { LoadingPage } from './LoadingView'
import { setSpotifyAccount } from './music/lib/spotify'
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { Session } from '@supabase/supabase-js'
import { ChevronDown, Hash, House, Info, LogOut, Moon, Sun, Tv } from 'lucide-react'
import { AnimatePresence, MotionConfig } from 'framer-motion'
import { clearIceCredentials, getIceServers } from './room/rtcConfig'
import { RoomMenu } from './room/RoomMenu'
import { clearRoomDirectory } from './lib/roomDirectoryCache'
import { Dashboard } from './Dashboard'
import { DeviceJoin } from './room/DeviceJoin'
import { useDeviceJoin } from './room/useDeviceJoin'
import { cleanAuthError, readAuthError, userProfile } from './lib/auth'
import { readTvMode, saveTvMode, useTvRemote } from './lib/tvRemote'
import { accountClient, deviceJoinUrl, inviteUrl, isDeviceJoinLocation, prepareRoomAuth, readRoomRoute, roomIdFromInput, setRoomAuthClient, supabase, watchRoomUrl } from './lib/supabase'

const loadRoomRoute = () => import('./room/RoomRoute').then(module => ({ default: module.RoomRoute }))
const RoomRoute = lazy(loadRoomRoute)
const CinematicPrototype = lazy(() => import('./prototype/CinematicPrototype'))
const currentRoomLocation = () => readRoomRoute(window.location.pathname) ??
  roomIdFromInput(new URLSearchParams(window.location.search).get('join') ?? '')

export function App() {
  const [dark, setDark] = useState(() => document.documentElement.dataset.theme === 'dark')
  const [tvMode, setTvMode] = useState(readTvMode)
  const [deviceActive, setDeviceActive] = useState(isDeviceJoinLocation)
  const [authDeviceMode, setAuthDeviceMode] = useState<boolean | null>(null)
  const directoryOwner = useRef<string | null>(null)
  const openedDeviceRoom = useRef(false)
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(Boolean(accountClient))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(readAuthError)
  const [roomId, setRoomId] = useState(currentRoomLocation)
  const [incomingInvite] = useState(() =>
    roomIdFromInput(new URLSearchParams(window.location.search).get('join') ?? ''),
  )
  const guestId = session?.user.is_anonymous ? session.user.id : null
  const selectingAuth = Boolean(accountClient && (loading || authDeviceMode !== deviceActive))
  const device = useDeviceJoin(deviceActive, session?.user.id ?? null, selectingAuth)
  const guestRoom = deviceActive && !selectingAuth && device.join?.status === 'joined' && session ? device.join.room_id : null
  const signedIn = Boolean(session)
  const activeRoom = deviceActive ? guestRoom : guestId ? null : roomId
  const showLanding = !loading && (!signedIn || (Boolean(guestId) && !activeRoom))
  const hasDeviceCode = Boolean(device.join)
  const profile = useMemo(() => session ? userProfile(session.user) : null, [session])

  useEffect(() => {
    if (!accountClient) return
    let active = true
    let unsubscribe: (() => void) | undefined
    const isCallback = new URLSearchParams(window.location.search).has('code')
    const hadAuthError = Boolean(readAuthError())
    void prepareRoomAuth(deviceActive).then(client => {
      if (!active || !client) return
      const { data: { subscription } } = client.auth.onAuthStateChange((event, nextSession) => {
        if (!active) return
        setRoomAuthClient(client)
        const accountId = client === accountClient && !nextSession?.user.is_anonymous ? nextSession?.user.id ?? null : null
        if (client === accountClient) {
          if (directoryOwner.current && directoryOwner.current !== accountId) clearRoomDirectory(directoryOwner.current)
          directoryOwner.current = accountId
        }
        setSpotifyAccount(accountId)
        setSession(nextSession)
        setAuthDeviceMode(deviceActive)
        setLoading(false)
        if (event === 'INITIAL_SESSION' && ((isCallback && !nextSession) || hadAuthError)) {
          if (!nextSession) setError('Google sign-in did not finish. Please try again.')
          cleanAuthError()
        }
      })
      unsubscribe = () => subscription.unsubscribe()
    }).catch(() => {
      if (!active) return
      setAuthDeviceMode(deviceActive)
      setLoading(false)
      setError('Could not load your sign-in session. Reload Synq to try again.')
    })
    return () => { active = false; unsubscribe?.() }
  }, [deviceActive])

  const locationChanged = useEffectEvent(() => {
    const nextDevice = isDeviceJoinLocation()
    if (!nextDevice && deviceActive && device.join) void device.respond('leave')
    setDeviceActive(nextDevice)
    setRoomId(currentRoomLocation())
  })
  useEffect(() => {
    const changed = () => locationChanged()
    window.addEventListener('popstate', changed)
    return () => window.removeEventListener('popstate', changed)
  }, [])

  useEffect(() => {
    const client = supabase
    if (!client || selectingAuth || !signedIn || (deviceActive && !activeRoom)) return
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
    if (!activeRoom && (connection?.saveData || /2g|3g/.test(connection?.effectiveType ?? '') || !navigator.onLine)) return
    void getIceServers()
    if (activeRoom) return
    const warm = () => {
      void loadRoomRoute().catch(() => undefined)
      const relay = import.meta.env.VITE_LIVEKIT_URL
      if (relay && import.meta.env.VITE_ENABLE_SFU === 'true') {
        void import('./room/sfuScreen').then(module => module.warmRelay(relay)).catch(() => undefined)
      }
    }
    const timer = window.setTimeout(warm, 50)
    return () => window.clearTimeout(timer)
  }, [signedIn, activeRoom, deviceActive, selectingAuth])

  useEffect(() => {
    if (!deviceActive) {
      openedDeviceRoom.current = false
      return
    }
    if (guestRoom) {
      openedDeviceRoom.current = true
      const url = deviceJoinUrl(guestRoom)
      if (window.location.href !== url) {
        window.history.pushState(null, '', url)
        window.scrollTo(0, 0)
      }
      return
    }
    if (isDeviceJoinLocation() && readRoomRoute(window.location.pathname) &&
      (openedDeviceRoom.current || device.ended || hasDeviceCode)) {
      window.history.replaceState(null, '', inviteUrl())
      setRoomId(null)
    }
  }, [deviceActive, guestRoom, device.ended, hasDeviceCode])

  useEffect(() => {
    if (!deviceActive || !guestId || guestRoom) return
    clearRoomDirectory(guestId)
    clearIceCredentials()
  }, [deviceActive, guestId, guestRoom])

  const navigateRoom = useCallback((id: string | null) => {
    window.history.pushState(null, '', id ? watchRoomUrl(id) : inviteUrl())
    setRoomId(id)
    window.scrollTo(0, 0)
  }, [])

  const backFromRoom = () => {
    if (guestRoom) void device.respond('leave')
    else navigateRoom(null)
  }
  useTvRemote(tvMode && !loading, activeRoom ?? (signedIn && !guestId ? 'lobby' : 'landing'), activeRoom ? backFromRoom : undefined)

  function closeDeviceDialog() {
    if (device.busy) return
    if (device.join) void device.respond('leave')
    setDeviceActive(false)
    if (isDeviceJoinLocation()) {
      window.history.replaceState(null, '', inviteUrl())
      setRoomId(null)
    }
  }

  function signIn() {
    return signInTo(deviceActive ? deviceJoinUrl() : roomId ? watchRoomUrl(roomId) : inviteUrl(incomingInvite ?? undefined))
  }

  function openRoomSetup(setup: 'create' | 'join') {
    const url = new URL(inviteUrl())
    url.searchParams.set('setup', setup)
    if (signedIn && !guestId) window.location.assign(url)
    else void signInTo(url.href)
  }

  async function signInTo(redirectTo: string) {
    if (!accountClient) {
      setError('Sign-in is unavailable until this installation is connected to Supabase.')
      return
    }
    setError('')
    setBusy(true)
    try {
      const result = await accountClient.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo },
      })
      if (result.error) throw result.error
    } catch {
      setError('Could not start Google sign-in. Please try again.')
      setBusy(false)
    }
  }

  async function signOut() {
    setBusy(true)
    setError('')
    try {
      if (deviceActive && device.join) await device.respond('leave')
      const result = await supabase?.auth.signOut({ scope: 'local' })
      if (result?.error) throw result.error
      clearIceCredentials()
      if (session) clearRoomDirectory(session.user.id)
      setSpotifyAccount(null)
      setSession(null)
      if (deviceActive) closeDeviceDialog()
    } catch {
      setError('Could not sign out. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  function toggleTheme() {
    const next = dark ? 'light' : 'dark'
    document.documentElement.dataset.theme = next
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',
      getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim())
    setDark(!dark)
    try { localStorage.setItem('synq.theme', next) } catch { /* The current tab can still switch themes. */ }
  }

  const themeLabel = dark ? 'Light mode' : 'Dark mode'
  const ThemeIcon = dark ? Sun : Moon
  const showRoomHome = Boolean(session && activeRoom && !guestRoom)

  function renderThemeToggle(closeMenu?: () => void) {
    return <button type="button" className={closeMenu ? undefined : 'icon-button theme-toggle'}
      aria-label={themeLabel} title={themeLabel} onClick={() => { toggleTheme(); closeMenu?.() }}>
      <ThemeIcon size={16} aria-hidden="true" />{!closeMenu && activeRoom && <span className="rn-theme-pair" aria-hidden="true"><Sun size={15}/><Moon size={15}/></span>}{closeMenu && themeLabel}
    </button>
  }

  const showDeviceCode = () => setDeviceActive(true)

  const cinematicLanding = <Suspense fallback={<LoadingPage />}>
    <CinematicPrototype home={inviteUrl()} join={deviceJoinUrl()}
      openRooms={() => { if (signedIn && !guestId) window.location.assign(inviteUrl()); else void signIn() }}
      signedIn={signedIn && !guestId} loading={loading} busy={busy} error={error}
      openSetup={openRoomSetup} hasInvite={Boolean(incomingInvite || roomId)}
      enterTv={() => {
        saveTvMode(true)
        setTvMode(true)
      }} />
  </Suspense>

  return (
    <MotionConfig reducedMotion="user">
      <div className="app-shell" data-tv={tvMode || undefined}>
        {(!showLanding || tvMode) && <header className="site-header">
          <div className="frame header-inner">
            <a className="brand" href={guestRoom ? deviceJoinUrl() : inviteUrl()} aria-label="Synq home" onClick={event => {
              if ((!guestRoom && !showRoomHome) || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
              event.preventDefault()
              backFromRoom()
            }}>
              <span className="brand-glyph" aria-hidden="true" />
              <span>synq</span>
              {showRoomHome && <House className="room-home" size={25} aria-hidden="true" />}
            </a>
            <div className="header-actions">
              {renderThemeToggle()}
              {guestRoom ? (
                <button className="button button-outline device-disconnect" type="button" disabled={device.busy}
                  onClick={() => void device.respond('leave')}>Disconnect</button>
              ) : profile && !guestId ? (
                <RoomMenu label={`${profile.name} profile`} className="profile-menu" content={close => <>
                  <div className="ah-phone profile-extras">{renderThemeToggle(close)}<a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a></div>
                  <a href="/about.html" onClick={close}><Info size={16} aria-hidden="true" /> About Synq</a>
                  <button type="button" disabled={busy} onClick={() => { close(); void signOut() }}>
                    <LogOut size={16} aria-hidden="true" /><span>Sign out</span>
                  </button>
                </>}>
                  {profile.avatar ? <ProgressiveImage className="account-avatar" src={profile.avatar} alt="" referrerPolicy="no-referrer" /> :
                    <span className="account-avatar avatar-fallback" aria-hidden="true">{profile.name.slice(0, 1).toUpperCase()}</span>}
                  <span className="account-name">{profile.name}</span>
                  <ChevronDown className="profile-chevron" size={14} aria-hidden="true" />
                </RoomMenu>
              ) : !tvMode && !loading ? (
                <nav className="header-nav" aria-label="Main navigation">
                  <a className="public-nav-product" href="#product">Product</a>
                  <a href="/about.html">About</a>
                  <button className="button button-outline" onClick={signIn} disabled={busy || loading}>Sign in</button>
                </nav>
              ) : null}
              {showLanding && <button type="button" className="button button-outline tv-toggle" data-tv-toggle aria-pressed={tvMode}
                aria-label={tvMode ? 'Exit TV mode' : 'TV mode'} title={tvMode ? 'Exit TV mode' : 'TV mode'} onClick={() => {
                  saveTvMode(!tvMode)
                  setTvMode(!tvMode)
                }}><Tv size={17} aria-hidden="true" /> <span>{tvMode ? 'Exit TV mode' : 'TV mode'}</span></button>}
            </div>
          </div>
        </header>}
        {profile && error && <p className="frame notice account-error" role="alert">{error}</p>}
        {guestRoom && device.error && <p className="frame notice account-error" role="alert">{device.error}</p>}
        {loading ? (
          <LoadingPage room={Boolean(roomId)} />
        ) : session && activeRoom ? (
          <Suspense fallback={<LoadingPage room />}>
            <RoomRoute key={`${activeRoom}:${session.user.id}`} roomId={activeRoom} tvMode={tvMode}
              guest={Boolean(guestRoom)} back={backFromRoom} renderThemeToggle={renderThemeToggle}
              userId={session.user.id} profile={profile ?? { name: 'Viewer', avatar: '' }} />
          </Suspense>
        ) : session && !guestId ? (
          <Dashboard key={session.user.id} userId={session.user.id} incomingInvite={incomingInvite} openRoom={navigateRoom}
            showDeviceCode={showDeviceCode} tvMode={tvMode} />
        ) : tvMode ? (
          <main className="tv-landing" aria-labelledby="tv-landing-title">
            <div className="frame tv-landing-content">
              <h1 id="tv-landing-title">{incomingInvite || roomId ? 'Join your watch room' : 'Watch together'}</h1>
              <p>Show your device code, have the host invite you, then accept to join the room.</p>
              <div className="tv-landing-actions">
                <button className="button button-primary" type="button" data-tv-primary aria-haspopup="dialog" onClick={showDeviceCode}>
                  <Hash size={22} aria-hidden="true" /> Show my device code
                </button>
                <button className="button button-outline" type="button" disabled={loading || busy} onClick={signIn}>
                  {busy ? 'Opening Google…' : 'Sign in with Google'}
                </button>
              </div>
              <p className="tv-remote-hint">Use the arrow buttons to move, OK to select, and Back to close.</p>
              {error && !deviceActive && <p className="notice" role="alert">{error}</p>}
            </div>
          </main>
        ) : (
          <div>{cinematicLanding}</div>
        )}
        {!loading && (!showLanding || tvMode) && !(session && activeRoom) && <footer className={session && !guestId ? 'frame public-footer lobby-footer' : 'frame public-footer'}>
          <nav aria-label="Company information">
            <a href="/about.html">About Synq</a>
            <a href="/privacy.html">Privacy</a>
            <a href="/terms.html">Terms</a>
          </nav>
        </footer>}
        <AnimatePresence>{deviceActive && !guestRoom && <DeviceJoin admission={device} close={closeDeviceDialog} tvMode={tvMode}
          signIn={session ? undefined : signIn} signInBusy={busy || selectingAuth} authError={profile ? '' : error} />}</AnimatePresence>
      </div>
    </MotionConfig>
  )
}
