import { ProgressiveImage } from '../ProgressiveImage'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { memoryThread } from './memoryThread'
import { spotlightTakeover } from './spotlightTakeover'
import { acousticRibbon } from './acousticRibbon'
import { goldenConnection } from './goldenConnection'
import { phase } from './chapterArtwork'
import './cinematic-prototype.css'

gsap.registerPlugin(ScrollTrigger)

type Props = {
  home: string
  join: string
  hasInvite: boolean
  signedIn: boolean
  loading: boolean
  busy: boolean
  error: string
  openRooms: () => void
  openSetup: (setup: 'create' | 'join') => void
  enterTv: () => void
}

const chapters = [
  {
    id: 'together', art: 'hero', name: '01 Together', kicker: 'Private rooms for friends & family',
    title: 'Same room.', italic: 'Different cities.',
    description: 'Watch films, listen to music, sing karaoke, share photos, and talk in one encrypted room.',
    alt: 'Warm and blue apartments connected by strings of photographs.',
  },
  {
    id: 'watch', art: 'watch', name: '02 Watch', kicker: '02 / Watch & screen share',
    title: 'One screen.', italic: 'Every source.',
    description: 'Sync YouTube, Vimeo, Twitch, streaming parties, live screen shares, or local movie files to the exact frame.',
    features: 'Video queue · Live screen · Offline sync',
    alt: 'An ocean sunset plays on a screen in the blue apartment.',
  },
  {
    id: 'listen', art: 'listen', name: '03 Listen', kicker: '03 / Listen together',
    title: 'Pass the aux.', italic: 'Hear the room.',
    description: 'Play from your shared upload library, Spotify, or YouTube with timed lyrics, spatial EQ, and effortless crossfades.',
    features: 'Pass the aux · Timed lyrics · Spatial audio',
    alt: 'A glowing ribbon of sound circles a turntable beside an amber lamp.',
  },
  {
    id: 'karaoke', art: 'karaoke', name: '04 Karaoke', kicker: '04 / Karaoke',
    title: 'Take the stage.', italic: 'Solo or duet.',
    description: 'Queue backing tracks, follow synced lyrics, shape your vocal mix, and sing live duets together from anywhere.',
    features: 'Solo & duet seating · Vocal mix · Live mics',
    alt: 'Two microphones face one another beneath warm spotlights.',
  },
  {
    id: 'gallery', art: 'gallery', name: '05 Gallery', kicker: '05 / Gallery, chat & your room',
    title: 'Your room', italic: 'is waiting.',
    description: 'Flip through shared photo galleries, talk over voice, and keep your encrypted conversation in one reusable space.',
    alt: 'Snapshots hang between two apartments with a sunset photograph lit in the center.',
  },
]

function Line({ children }: { children: ReactNode }) {
  return <span className="cp-mask"><span className="cp-line"><span className="cp-enter">{children}</span></span></span>
}

export default function CinematicPrototype({ home, join, hasInvite, signedIn, loading, busy, error, openRooms, openSetup, enterTv }: Props) {
  const root = useRef<HTMLElement>(null)
  const jump = useRef<(index: number) => void>(() => {})
  const [chapter, setChapter] = useState(0)
  const [flow, setFlow] = useState(false)

  useLayoutEffect(() => {
    const stage = root.current!
    const acts = Array.from(stage.querySelectorAll<HTMLElement>('.cp-act'))
    const stops = Array.from(stage.querySelectorAll<HTMLButtonElement>('.cp-chapter-button'))
    const dot = stage.querySelector<HTMLElement>('.cp-dot')!
    const rail = stage.querySelector<HTMLElement>('.cp-rail')!
    const markerOffset = (i: number) => i === 0 ? 0 : stops[i]!.offsetLeft + stops[i]!.offsetWidth / 2 - dot.offsetLeft
    const last = acts.length - 1
    const media = gsap.matchMedia()
    media.add({
      flow: '(prefers-reduced-motion: reduce), (max-height: 530px), (max-width: 767px)',
      compact: '(max-width: 767px), (max-height: 530px) and (pointer: coarse)',
      reduced: '(prefers-reduced-motion: reduce)',
      all: 'all',
    }, context => {
      const reduced = Boolean(context.conditions?.reduced)
      const sticky = Boolean(context.conditions?.compact) && !reduced
      const naturalScroll = Boolean(context.conditions?.flow) && !sticky
      const track = stage.parentElement!
      if (reduced) {
        setFlow(true)
        stage.dataset.flow = 'true'
        const header = stage.querySelector<HTMLElement>('.cp-header')!
        const selected = () => {
          const middle = window.innerHeight / 2
          const next = acts.findIndex(act => act.getBoundingClientRect().bottom > middle)
          setChapter(next === -1 ? last : next)
        }
        jump.current = i => window.scrollTo({ top: window.scrollY + acts[i]!.getBoundingClientRect().top - header.offsetHeight, behavior: 'instant' })
        selected()
        window.addEventListener('scroll', selected, { passive: true })
        window.addEventListener('resize', selected)
        return () => {
          window.removeEventListener('scroll', selected)
          window.removeEventListener('resize', selected)
          delete stage.dataset.flow
        }
      }
      const connection = context.conditions?.reduced ? null : goldenConnection(stage, acts[0]!, acts[1]!, naturalScroll)
      const ribbon = acousticRibbon(stage, acts[1]!, acts[2]!, naturalScroll, Boolean(context.conditions?.reduced))
      const spotlights = spotlightTakeover(stage, acts[2]!, acts[3]!, naturalScroll, Boolean(context.conditions?.reduced))
      const memories = memoryThread(stage, acts[3]!, acts[4]!, naturalScroll, Boolean(context.conditions?.reduced))
      function drawPinned(time: number, refresh = false) {
        connection?.draw(time, refresh)
        ribbon.draw(time - 1, refresh)
        spotlights.draw(time - 2, refresh)
        memories.draw(time - 3, refresh)
      }
      setFlow(naturalScroll)
      if (sticky) {
        stage.dataset.flow = 'true'
        stage.dataset.mobile = 'true'
        track.dataset.mobile = 'true'
        let frame = 0
        let start = 0
        let distance = 1
        let current = -1
        let previous = -1
        let visibleFrom = -1
        let visibleTo = -1
        const render = (refresh = false) => {
          frame = 0
          const time = Math.max(0, Math.min(last, (window.scrollY - start) / distance))
          if (time === previous && !refresh) return
          previous = time
          const first = Math.floor(time)
          const second = Math.ceil(time)
          if (first !== visibleFrom || second !== visibleTo) {
            visibleFrom = first
            visibleTo = second
            acts.forEach((act, i) => {
              act.style.visibility = i === first || i === second ? 'visible' : 'hidden'
              act.style.removeProperty('--outgoing-copy')
            })
          }
          if (first !== second) {
            acts[first]!.style.setProperty('--outgoing-copy', String(1 - phase(time - first, .25, .45)))
          }
          drawPinned(time, refresh)
          const active = Math.round(time)
          if (active !== current) {
            current = active
            setChapter(active)
            if (dot.offsetWidth) {
              const offset = markerOffset(active)
              dot.style.transform = `translateX(${offset}px)`
              rail.style.width = `${offset}px`
            }
            const next = acts[Math.min(last, active + 1)]!.querySelector('img')!
            void next.decode().catch(() => {})
          }
        }
        const measure = () => {
          start = track.getBoundingClientRect().top + window.scrollY
          const nextDistance = Math.max(1, (track.offsetHeight - stage.offsetHeight) / last)
          // Dynamic toolbar changes resize both boxes equally. A real resize
          // changes the scroll interval, so retain the chapter position.
          if (previous >= 0 && Math.abs(nextDistance - distance) > 1) {
            window.scrollTo({ top: start + previous * nextDistance, behavior: 'instant' })
          }
          distance = nextDistance
          cancelAnimationFrame(frame)
          render(true)
        }
        const onScroll = () => {
          if (!frame) frame = requestAnimationFrame(() => render())
        }
        const observer = new ResizeObserver(measure)
        observer.observe(track)
        observer.observe(stage)
        window.addEventListener('scroll', onScroll, { passive: true })
        jump.current = i => window.scrollTo({ top: start + i * distance, behavior: 'instant' })
        measure()
        return () => {
          observer.disconnect()
          window.removeEventListener('scroll', onScroll)
          cancelAnimationFrame(frame)
          connection?.reset()
          ribbon.reset()
          spotlights.reset()
          memories.reset()
          acts.forEach(act => {
            act.style.removeProperty('visibility')
            act.style.removeProperty('--outgoing-copy')
          })
          delete stage.dataset.flow
          dot.style.removeProperty('transform')
          rail.style.removeProperty('width')
          delete stage.dataset.mobile
          delete track.dataset.mobile
        }
      }
      if (naturalScroll) {
        stage.dataset.flow = 'true'
        const moveDot = gsap.quickSetter(dot, 'x', 'px')
        const extendRail = gsap.quickSetter(rail, 'width', 'px')
        const update = (refresh = false) => {
          const header = stage.querySelector<HTMLElement>('.cp-header')!.offsetHeight
          const top = header - stage.getBoundingClientRect().top
          const first = acts[0]!.offsetTop
          const second = acts[1]!.offsetTop
          // On short phones let the entire invitation scroll into reach before holding the artwork.
          const leadingScroll = Math.max(0, second - first - (window.innerHeight - header - rail.parentElement!.offsetHeight))
          const progress = (top - first - leadingScroll) / Math.max(1, second - first - leadingScroll)
          connection?.draw(progress, refresh, leadingScroll)
          const third = acts[2]!.offsetTop
          const watchLead = Math.max(0, third - second - (window.innerHeight - header - rail.parentElement!.offsetHeight))
          ribbon.draw((top - second - watchLead) / Math.max(1, third - second - watchLead), refresh, watchLead)
          const fourth = acts[3]!.offsetTop
          const listenLead = Math.max(0, fourth - third - (window.innerHeight - header - rail.parentElement!.offsetHeight))
          const listenOffset = top - third - listenLead
          spotlights.draw(listenOffset / Math.max(1, fourth - third - listenLead), refresh, listenOffset, top - fourth)
          const fifth = acts[4]!.offsetTop
          const karaokeLead = Math.max(0, fifth - fourth - (window.innerHeight - header - rail.parentElement!.offsetHeight))
          // A short final chapter can reach the end of the page before it reaches the header.
          const finalTop = Math.min(fifth, header + stage.offsetHeight - window.innerHeight)
          memories.draw((top - fourth - karaokeLead) / Math.max(1, finalTop - fourth - karaokeLead),
            refresh, top, karaokeLead, fifth - finalTop)
          let current = 0
          for (let i = 1; i < acts.length; i++) {
            if (acts[i]!.offsetTop - top + header > window.innerHeight / 2) break
            current = i
          }
          setChapter(current)
          const offset = stops[current]!.offsetWidth ? markerOffset(current) : 0
          moveDot(offset)
          extendRail(offset)
        }
        const onScroll = () => update()
        window.addEventListener('scroll', onScroll, { passive: true })
        ScrollTrigger.create({ trigger: stage, start: 'top top', end: 'bottom bottom', onRefresh: () => update(true) })
        jump.current = index => {
          const top = stage.getBoundingClientRect().top + window.scrollY + acts[index]!.offsetTop - stage.querySelector<HTMLElement>('.cp-header')!.offsetHeight
          window.scrollTo({ top, behavior: matchMedia('(max-width: 767px) and (prefers-reduced-motion: no-preference)').matches ? 'smooth' : 'instant' })
        }
        update()
        return () => {
          window.removeEventListener('scroll', onScroll)
          connection?.reset()
          ribbon.reset()
          spotlights.reset()
          memories.reset()
          delete stage.dataset.flow
          dot.style.removeProperty('transform')
          rail.style.removeProperty('width')
        }
      }

      const path = gsap.timeline({
        defaults: { ease: 'none' },
        scrollTrigger: {
          trigger: stage, pin: true, start: 'top top', end: () => '+=' + stage.clientHeight * last * 1.45,
          onRefresh: self => drawPinned(self.animation?.time() ?? self.progress * last, true),
          scrub: .38, invalidateOnRefresh: true, anticipatePin: 1,
        },
        onUpdate(this: gsap.core.Timeline) {
          const time = this.time()
          drawPinned(time)
          setChapter(Math.min(last, Math.floor(time + .45)))
        },
      })

      for (let index = 1; index <= last; index++) {
        const next = acts[index]!
        const start = index - 1
        gsap.set(next, { visibility: 'visible' })
        path.fromTo(dot, { x: () => markerOffset(index - 1) },
            { x: () => markerOffset(index), duration: 1, immediateRender: false }, start)
          .fromTo(rail, { width: () => markerOffset(index - 1) },
            { width: () => markerOffset(index), duration: 1, immediateRender: false }, start)
      }
      jump.current = index => {
        const trigger = path.scrollTrigger!
        window.scrollTo({ top: trigger.start + (trigger.end - trigger.start) * index / last, behavior: 'smooth' })
      }
      drawPinned(path.time(), true)
      return () => { connection?.reset(); ribbon.reset(); spotlights.reset(); memories.reset() }
    }, stage)
    let mounted = true
    void document.fonts.ready.then(() => { if (mounted) ScrollTrigger.refresh() })
    return () => { mounted = false; media.revert() }
  }, [])

  useEffect(() => {
    if (!matchMedia('(max-width: 767px)').matches) return
    const rail = root.current?.querySelector<HTMLElement>('.cp-chapters')
    const active = rail?.querySelector<HTMLElement>('[aria-current]')
    if (rail && active) rail.scrollTo({ left: active.offsetLeft - (rail.clientWidth - active.clientWidth) / 2,
      behavior: 'instant' })
  }, [chapter])

  const authLabel = loading ? 'Checking session…' : busy ? 'Opening Google…' : signedIn ? 'Open rooms' : hasInvite ? 'Sign in to join room' : 'Continue with Google'
  return <div className="cp-scroll-track"><main ref={root} className="cp-stage">
    <header className="cp-header">
      <a className="cp-brand" href={home} aria-label="Synq home">synq</a>
      <nav aria-label="Main navigation">
        <button onClick={openRooms} disabled={loading || busy}>Rooms</button>
        <button onClick={enterTv}>TV Mode</button>
      </nav>
      <button className="cp-signin" onClick={openRooms} disabled={loading || busy}>{busy || loading ? authLabel : signedIn ? 'Open rooms' : 'Sign in'}</button>
    </header>
    {chapters.map(({ id, art, kicker, title, italic, description, features, alt }, index) => {
      const Heading = index === 0 ? 'h1' : 'h2'
      return <section key={id} className={'cp-act cp-' + id} aria-labelledby={'cp-title-' + id} inert={!flow && chapter !== index}>
        <div className="cp-plane"><div className="cp-frame">
          <ProgressiveImage src={'/transform/' + art + '-master.png'} alt={alt} width="1672" height="941" decoding="async" sizes="(max-width: 767px) 100vw, 65vw" previewOnly={Math.abs(chapter - index) > 1} loading={index <= chapter + 1 ? 'eager' : 'lazy'} fetchPriority={index === chapter ? 'high' : 'low'} />
          {id === 'karaoke' && <span className="cp-lyric">— I have always found my way<br />back to your melody</span>}
          {id === 'gallery' && <canvas className="cp-memory-thread" aria-hidden="true" hidden />}
          {id === 'gallery' && <span className="cp-photo-caption">Remember this evening?</span>}
        </div></div>
        {id === 'listen' && <canvas className="cp-ribbon" hidden aria-hidden="true" />}
        <div className="cp-copy">
          <p className="cp-kicker"><Line>{kicker}</Line></p>
          <Heading id={'cp-title-' + id}><Line>{title}</Line><Line><em>{italic}</em></Line></Heading>
          <p className="cp-description"><Line>{description}</Line></p>
          {features && <p className="cp-features"><Line>{features}</Line></p>}
          {(id === 'together' || id === 'gallery') && <div className="cp-actions"><Line>
            <button onClick={openRooms} disabled={loading || busy}><span className="cp-wide-label">{authLabel}</span><span className="cp-phone-label">{busy || loading || signedIn ? authLabel : 'Sign in to join room'}</span> <span aria-hidden="true">→</span></button>
            {id === 'gallery' && <button className="cp-create" onClick={() => openSetup('create')} disabled={loading || busy}>Create a room</button>}
            {id === 'gallery'
              ? <button className="cp-join-code" onClick={() => openSetup('join')} disabled={loading || busy}>Join with code <span aria-hidden="true">→</span></button>
              : <><a className="cp-wide-label" href={join}>Join a room <span aria-hidden="true">→</span></a><button className="cp-phone-label cp-join-code" onClick={() => openSetup('join')} disabled={loading || busy}>Join a room →</button></>}

          </Line></div>}
        </div>
      </section>
    })}
    <canvas className="cp-spotlights" hidden aria-hidden="true" />
    <canvas className="cp-connection" hidden aria-hidden="true" />

    {error && <p className="cp-error" role="alert">{error}</p>}
    <nav className="cp-chapters" aria-label="Chapters">
      <i className="cp-rail" aria-hidden="true" />
      <i className="cp-dot" aria-hidden="true" />
      {chapters.map(({ name }, i) =>
        <button key={name} className="cp-chapter-button" aria-current={i === chapter ? 'step' : undefined} onClick={() => jump.current(i)}>{name}</button>)}
      <label className="cp-mobile-chapters">
        <span aria-hidden="true">{chapters[chapter]!.name.slice(0, 2)} / 05 · Scroll to explore</span>
        <select aria-label="Go to landing chapter" value={chapter} onChange={event => jump.current(Number(event.target.value))}>
          {chapters.map(({ name }, i) => <option key={name} value={i}>{name}</option>)}
        </select>
      </label>
      <span className="cp-company"><a href="/about.html">About Synq</a><a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a></span>
    </nav>
  </main>
    <footer className="cp-phone-footer"><button onClick={enterTv}>TV Mode</button><a href="/about.html">About Synq</a><a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a></footer>
  </div>
}
