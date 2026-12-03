import { ProgressiveImage } from './ProgressiveImage'
import { ArrowRight, Clapperboard, Images, Link2, MonitorUp, Pause, Play, Plus, UsersRound } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useStudioMotion } from './useStudioMotion'

const StudioScene = lazy(() => import('./StudioScene').catch(() => ({
  default: () => <></>,
})))

type LandingProps = {
  signIn: () => void
  disabled: boolean
  busy: boolean
  loading: boolean
  error: string
  hasInvite: boolean
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#4285F4" d="M43.6 20.5H24v7.2h11.2c-.9 5.2-5.5 8-11.2 8v7.1c11.5 0 19.8-8 19.8-19.3l-.2-3Z" />
      <path fill="#34A853" d="M24 43c5.6 0 10.3-1.9 13.7-5.1l-6.5-5c-1.7 1.9-4.2 2.9-7.2 2.9-5.4 0-10-3.7-11.6-8.6l-6.7 5.1C9 38.7 16 43 24 43Z" />
      <path fill="#FBBC05" d="M12.4 27.2a12 12 0 0 1 0-6.4l-6.7-5.1a19.1 19.1 0 0 0 0 16.6Z" />
      <path fill="#EA4335" d="M24 12.2c3.1 0 5.9 1.1 8 3.1l6-6C34.3 5.9 29.6 4 24 4 16 4 9 8.5 5.7 15.7l6.7 5.1c1.6-5 6.2-8.6 11.6-8.6Z" />
    </svg>
  )
}

const steps = [
  { icon: Plus, title: 'Create a room', description: 'Sign in and name your room.' },
  { icon: Link2, title: 'Send the invite', description: 'Share the room link.' },
  { icon: UsersRound, title: 'Meet in your room', description: 'Guests open the link to join.' },
]

const features = [
  { icon: Clapperboard, art: 'tapes', title: 'Synchronized playback', description: 'Shared play, pause, and queue.' },
  { icon: MonitorUp, art: 'mouse', title: 'Live screen sharing', description: 'Share a tab, window, or display.' },
  { icon: Images, art: 'prints', title: 'Shared photo galleries', description: 'Take turns showing photos.' },
]

function RoomPreview() {
  const movie = useRef<HTMLVideoElement>(null)
  const screens = useRef<HTMLCanvasElement>(null)
  const [playing, setPlaying] = useState(false)
  const [unavailable, setUnavailable] = useState(false)

  useEffect(() => {
    const video = movie.current
    const canvas = screens.current
    const ctx = canvas?.getContext('2d')
    if (!video || !ctx) return

    let frame = 0
    function paint() {
      if (!ctx || !video || video.readyState < 2) return
      // Both televisions are painted in the same pass from one decoded frame.
      ctx.drawImage(video, 231, 194, 505, 284)
      ctx.drawImage(video, 956, 195, 514, 286)
    }
    function advance() {
      cancelAnimationFrame(frame)
      paint()
      if (!video?.paused) frame = requestAnimationFrame(advance)
    }
    function stop() {
      cancelAnimationFrame(frame)
    }
    const preview = canvas?.closest('figure')
    const visibility = new IntersectionObserver(entries => {
      if (!entries[0]?.isIntersecting) video.pause()
    })
    if (preview) visibility.observe(preview)
    video.addEventListener('playing', advance)
    video.addEventListener('pause', stop)
    video.addEventListener('waiting', stop)
    video.addEventListener('loadeddata', paint)
    video.addEventListener('seeked', paint)
    return () => {
      cancelAnimationFrame(frame)
      visibility.disconnect()
      video.removeEventListener('playing', advance)
      video.removeEventListener('pause', stop)
      video.removeEventListener('waiting', stop)
      video.removeEventListener('loadeddata', paint)
      video.removeEventListener('seeked', paint)
    }
  }, [])

  function togglePlayback() {
    const video = movie.current
    if (!video) return
    if (video.paused) void video.play().catch(() => setUnavailable(true))
    else video.pause()
  }

  return (
    <section className="friday-preview" id="friday-preview" aria-labelledby="preview-heading">
      <div className="friday-intro" data-reveal>
        <h2 id="preview-heading">Two apartments.<br /><em>One wave.</em></h2>
        <p>A wave rolls in at Kalaloch Beach. Press play to send it to both apartments, or pause to hold the crest on both screens.</p>
        {unavailable ? <p role="status">The film preview is unavailable.</p> :
          <button className="button button-outline" type="button" onClick={togglePlayback}>
            {playing ? <Pause size={16} /> : <Play size={16} />} {playing ? 'Pause both screens' : 'Play both screens'}
          </button>}
      </div>
      <figure>
        <div className="friday-rooms" role="img" aria-label="Two friends in separate apartments watching the same wave">
          <span className="friday-screen first" /><span className="friday-screen second" />
          <canvas ref={screens} width="1672" height="941" aria-hidden="true" />
        </div>
        <video hidden ref={movie} src="/friday/kalaloch.webm" muted playsInline loop preload="none"
          onPlaying={() => setPlaying(true)} onPause={() => setPlaying(false)} onError={() => setUnavailable(true)} />
        <figcaption>Wave footage by <a href="https://commons.wikimedia.org/wiki/File:Waves_crashing_on_rocks_off_Beach_4,_Kalaloch_Beach,_Washington_02.webm">Joe Mabel</a> · <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a></figcaption>
      </figure>
    </section>
  )
}

export function Landing({ signIn, disabled, busy, loading, error, hasInvite }: LandingProps) {
  const root = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [film, setFilm] = useState<HTMLVideoElement | null>(null)
  const [enhanced, setEnhanced] = useState(false)
  const [ready, setReady] = useState(false)
  const [paused, setPaused] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [filmStarted, setFilmStarted] = useState(false)
  const [filmFailed, setFilmFailed] = useState(false)
  const [reduced, setReduced] = useState(false)
  useStudioMotion(root, reduced)

  useEffect(() => {
    const wide = matchMedia('(min-width: 800px) and (hover: hover) and (pointer: fine)')
    const calm = matchMedia('(prefers-reduced-motion: reduce)')
    const update = () => {
      setReduced(calm.matches)
      setEnhanced(wide.matches && !calm.matches)
    }
    update()
    wide.addEventListener('change', update)
    calm.addEventListener('change', update)
    return () => {
      wide.removeEventListener('change', update)
      calm.removeEventListener('change', update)
    }
  }, [])

  useEffect(() => {
    const page = root.current
    if (!film || !page || !enhanced || paused) return
    const visible = new Set<Element>()
    const sync = () => {
      if (visible.size && !document.hidden) void film.play().catch(() => {})
      else film.pause()
    }
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) visible.add(entry.target)
        else visible.delete(entry.target)
      })
      sync()
    })
    page.querySelectorAll('[data-scene-anchor]').forEach(el => observer.observe(el))
    document.addEventListener('visibilitychange', sync)
    return () => {
      observer.disconnect()
      document.removeEventListener('visibilitychange', sync)
      film.pause()
    }
  }, [enhanced, film, paused])

  useEffect(() => {
    if (!film || !playing || reduced || !film.requestVideoFrameCallback) return
    let frame = 0
    const advance: VideoFrameRequestCallback = (_, metadata) => {
      // Both the six-second camera push and the headline settle at the half-loop.
      const shift = (1 - Math.cos(metadata.mediaTime * Math.PI / 3)) * 2.5
      heading.current?.style.setProperty('--film-shift', shift + 'px')
      frame = film.requestVideoFrameCallback(advance)
    }
    frame = film.requestVideoFrameCallback(advance)
    return () => film.cancelVideoFrameCallback(frame)
  }, [film, playing, reduced])

  function toggleScene() {
    if (enhanced) setPaused(value => !value)
    else if (film && playing) film.pause()
    else if (film) void film.play().catch(() => setFilmFailed(true))
  }

  const motionActive = enhanced ? !paused : playing
  return (
    <main ref={root} className="landing studio-landing" data-studio-ready={enhanced && ready || undefined}>
      {enhanced && root.current && film && <Suspense fallback={null}>
        <StudioScene page={root.current} film={film} paused={paused} onReady={setReady} />
      </Suspense>}
      <section className="friday-hero" aria-labelledby="hero-title">

        <div className="friday-copy">
          <p className="studio-kicker"><span aria-hidden="true" />Private watch rooms</p>
          <h1 ref={heading} id="hero-title">Friday <br /><em>at 9.</em></h1>
          <p className="hero-description">Your place and theirs. One private watch room for the film, the conversation, and every pause in between.</p>
          {hasInvite && <p className="invite-notice"><Link2 size={16} /> You’ve been invited to a room.</p>}
          <div className="hero-actions">
            <button className="button button-primary google-button" onClick={signIn} disabled={disabled}>
              <GoogleIcon /> {loading ? 'Checking session…' : busy ? 'Opening Google…' : 'Continue with Google'}
              <ArrowRight size={17} />
            </button>
            <a className="friday-watch" href="#friday-preview"><Play size={15} /> Watch the preview</a>
          </div>
          <p className="hero-sign-in-note">Synq uses your Google email to identify your account and your name and profile picture to identify you in rooms. <a href="/privacy.html">Privacy Policy</a></p>
          {error && <p className="notice hero-error" role="alert">{error}</p>}
        </div>
        <figure className="studio-exhibit">
          <div className="studio-photo" data-scene-anchor>
            <ProgressiveImage src="/cinema/twin-set.webp" fetchPriority="high" alt="Two vintage televisions tuned to the same coastal sunset." />
            <video ref={setFilm} playsInline muted loop preload="none" aria-hidden="true"
              src="/cinema/twin-set.webm" onPlaying={() => { setPlaying(true); setFilmStarted(true) }} onPause={() => setPlaying(false)}
              onError={() => setFilmFailed(true)} className={filmStarted && !ready && !filmFailed ? 'has-frame' : undefined} />
          </div>
          <figcaption><span><i aria-hidden="true" />Synchronized playback</span>
            {(!filmFailed || enhanced) && <button type="button" onClick={toggleScene} aria-pressed={motionActive}>
              {motionActive ? <Pause size={13} /> : <Play size={13} />} {motionActive ? 'Pause scene' : 'Play scene'}
            </button>}
          </figcaption>
        </figure>
      </section>

      <div className="landing-overview">
        <section className="how" id="product" aria-labelledby="product-title">
          <div className="section-heading"><h2 id="product-title">Inside a Synq room</h2></div>
          <p className="friday-product-note">Synq is an independent software startup building private watch rooms for friends and family.</p>
          <ul className="feature-grid" data-reveal>
            {features.map(({ icon: Icon, art, title, description }) => (
              <li key={title} className="feature-card">
                <div className="feature-art"><ProgressiveImage src={`/cinema/${art}.webp`} loading="lazy" alt="" /></div>
                <div className="step-icon"><Icon size={20} aria-hidden="true" /></div>
                <div><h3>{title}</h3><p>{description}</p></div>
              </li>
            ))}
          </ul>
        </section>
        <RoomPreview />
        <section className="how guide" id="how-it-works" aria-labelledby="how-title">
          <div className="section-heading">
            <h2 id="how-title">How it works</h2>
          </div>
          <ol className="steps" data-reveal>
            {steps.map(({ icon: Icon, title, description }) => (
              <li key={title}>
                <div className="step-icon"><Icon size={20} aria-hidden="true" /></div>
                <div><h3>{title}</h3><p>{description}</p></div>
              </li>
            ))}
          </ol>
          <div className="guide-art" aria-hidden="true" data-scene-anchor>
            <ProgressiveImage src="/cinema/telephone.webp" loading="lazy" alt="" />
          </div>
        </section>
      </div>
      <div className="friday-ending">
        <p>Who’s watching<br /><em>with you?</em></p>
        <button className="button button-primary google-button" onClick={signIn} disabled={disabled}>
          <GoogleIcon /> {loading ? 'Checking session…' : busy ? 'Opening Google…' : 'Continue with Google'} <ArrowRight size={17} />
        </button>
        {error && <p className="notice hero-error">{error}</p>}
      </div>
    </main>
  )
}
