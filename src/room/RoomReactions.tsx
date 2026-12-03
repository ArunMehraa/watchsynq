import { useEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { SmilePlus } from 'lucide-react'
import { emojis } from './useWatchTools'
import { RoomMenu } from './RoomMenu'

type Reaction = { id: string; emoji: string; expires: number }
const reactionDuration = 2600
const particleCount = 56

const effects = [
  { name: 'Fire', hint: 'Turn up the heat', motion: 'ember' },
  { name: 'Laugh', hint: 'Start a laugh quake', motion: 'bounce' },
  { name: 'Heart', hint: 'Shower the room with love', motion: 'heartbeat' },
  { name: 'Mind blown', hint: 'Send a shockwave', motion: 'shockwave' },
  { name: 'Clap', hint: 'Give a standing ovation', motion: 'bounce' },
  { name: 'Party', hint: 'Throw a confetti party', motion: 'confetti' },
  { name: 'Wow', hint: 'Make the room gasp', motion: 'shockwave' },
  { name: 'Cry', hint: 'Make it rain tears', motion: 'rain' },
]

export function ReactionPicker({ online, react }: { online: boolean; react: (type: string) => void }) {
  return <RoomMenu label="Reactions" className="reaction-picker" content={close =>
    <div className="reaction-picks" role="group" aria-label="Send a reaction">
      {emojis.map((emoji, index) => <button type="button" key={emoji} disabled={!online} aria-label={effects[index]?.name} title={effects[index]?.hint}
        onClick={() => { react(emoji); close() }}>{emoji}</button>)}
    </div>}>
    <SmilePlus size={17} aria-hidden="true" />
  </RoomMenu>
}

function makeBurst(reaction: Reaction, document: Document) {
  const sprite = document.createElement('canvas')
  sprite.width = sprite.height = 88
  const context = sprite.getContext('2d')
  if (context) {
    context.font = '66px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(reaction.emoji, 44, 47)
  }

  let seed = parseInt(reaction.id.slice(0, 8), 16)
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  return {
    sprite,
    reaction,
    motion: effects[emojis.indexOf(reaction.emoji)]?.motion,
    particles: Array.from({ length: particleCount }, () => ({
      x: random(), y: random(), size: 24 + random() * 42,
      sway: random() - .5, spin: random() - .5,
      delay: random() * 720, flight: 1200 + random() * 650,
    })),
  }
}

function ReactionCanvas({ reactions, target }: {
  reactions: Reaction[]; target: Document
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const recent = useRef<ReturnType<typeof makeBurst>[]>([])
  useEffect(() => {
    const win = target.defaultView
    const surface = canvas.current
    const context = surface?.getContext('2d')
    if (!win || !surface || !context || win.matchMedia('(max-width: 780px), (pointer: coarse), (prefers-reduced-motion: reduce)').matches) return
    const bursts = reactions.map(reaction =>
      recent.current.find(burst => burst.reaction.id === reaction.id && burst.sprite.ownerDocument === target)
        ?? makeBurst(reaction, target))
    recent.current = bursts
    let width = 0
    let height = 0
    let frame = 0
    let lastDraw = -Infinity

    const measure = () => {
      const bounds = surface.getBoundingClientRect()
      width = bounds.width
      height = bounds.height
      const scale = Math.min(1, Math.sqrt(1_000_000 / Math.max(1, width * height)))
      const pixelsWide = Math.round(width * scale)
      const pixelsHigh = Math.round(height * scale)
      if (surface.width !== pixelsWide || surface.height !== pixelsHigh) {
        surface.width = pixelsWide
        surface.height = pixelsHigh
      }
      context.setTransform(scale, 0, 0, scale, 0, 0)
    }

    function draw(timestamp: number) {
      if (!context || !win) return
      if (timestamp - lastDraw < 1000 / 30 - 1) {
        frame = win.requestAnimationFrame(draw)
        return
      }
      lastDraw = timestamp
      context.clearRect(0, 0, width, height)
      const now = Date.now()
      let pending = false
      const limit = width < 780 ? 32 : particleCount
      for (const burst of bursts) {
        const age = now - (burst.reaction.expires - reactionDuration)
        if (age >= reactionDuration) continue
        pending = true
        for (let index = 0; index < limit; index++) {
          const p = burst.particles[index]!
          const life = (age - p.delay) / p.flight
          if (life <= 0 || life >= 1) continue
          const sway = p.sway * life * Math.min(width * .24, 230)
          const pulse = Math.sin(life * Math.PI * 5)
          const x = p.x * width + sway
          let y = p.y * height + (.24 - life * .6) * height
          let scale = .5 + life * .8
          switch (burst.motion) {
            case 'rain': y = p.y * height + (life - .5) * height; break
            case 'ember': y -= life * height * .18; scale = .9 - life * .5; break
            case 'bounce': y += pulse * height * .08; break
            case 'heartbeat': scale = .87 + pulse * .21; break
            case 'shockwave': scale = .32 + Math.sin(life * Math.PI) * 1.15; break
          }
          const size = p.size * scale
          if (x < -size || x > width + size || y < -size || y > height + size) continue
          context.save()
          context.globalAlpha = Math.min(1, life * 6, (1 - life) * 4)
          context.translate(x, y)
          context.rotate(p.spin * life * 2)
          context.drawImage(burst.sprite, -size / 2, -size / 2, size, size)
          context.restore()
        }
      }
      if (pending) frame = win.requestAnimationFrame(draw)
    }

    measure()
    frame = win.requestAnimationFrame(draw)
    const observer = new ResizeObserver(measure)
    observer.observe(surface)
    return () => {
      observer.disconnect()
      win.cancelAnimationFrame(frame)
    }
  }, [reactions, target])

  return <canvas ref={canvas} className="reaction-canvas" />
}

export function RoomReactionFlood({ receiver, target, inActivity, activityTarget, simple }: {
  receiver: RefObject<(emoji: string) => void>
  target: Document
  inActivity: boolean
  activityTarget: HTMLElement | null
  simple: boolean
}) {
  const [reactions, setReactions] = useState<Reaction[]>([])
  const [element, setElement] = useState<Element>(() => target.fullscreenElement ?? target.body)
  useEffect(() => {
    receiver.current = emoji => {
      const reaction = { id: crypto.randomUUID(), emoji, expires: Date.now() + reactionDuration }
      setReactions(items => [...items.slice(-1), reaction])
    }
    return () => { receiver.current = () => undefined }
  }, [receiver])
  useEffect(() => {
    const first = reactions[0]
    if (!first) return
    const timer = window.setTimeout(() => {
      setReactions(items => items.filter(item => item.expires > Date.now()))
    }, Math.max(0, first.expires - Date.now()) + 1)
    return () => window.clearTimeout(timer)
  }, [reactions])
  useEffect(() => {
    const update = () => setElement(target.fullscreenElement ?? target.body)
    update()
    target.addEventListener('fullscreenchange', update)
    return () => target.removeEventListener('fullscreenchange', update)
  }, [target])

  const container = inActivity && !simple ? activityTarget ?? element : element
  if (!reactions.length || !container || (!inActivity && container.ownerDocument !== target)) return null
  return createPortal(<div className="room-reaction-flood" aria-hidden="true" data-simple={simple || undefined} data-scope={inActivity && !simple && activityTarget ? 'activity' : 'page'}
    data-motion={effects[emojis.indexOf(reactions.at(-1)!.emoji)]?.motion}>
    {!simple && <ReactionCanvas reactions={reactions} target={container.ownerDocument} />}
    <span className="reaction-still" key={reactions.at(-1)?.id}>{reactions.at(-1)?.emoji}</span>
  </div>, container)
}
