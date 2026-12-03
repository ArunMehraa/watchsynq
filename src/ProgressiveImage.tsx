import { useEffect, useState, type ImgHTMLAttributes } from 'react'
import manifest from './artwork.json'
import './progressive-image.css'

const artwork: Record<string, (typeof manifest)[keyof typeof manifest] | undefined> = manifest
const neutral = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='32' height='32'%3E%3Cdefs%3E%3ClinearGradient id='g' x2='1' y2='1'%3E%3Cstop stop-color='%233a2b26'/%3E%3Cstop offset='1' stop-color='%23171b28'/%3E%3C/linearGradient%3E%3C/defs%3E%3Cpath fill='url(%23g)' d='M0 0h32v32H0z'/%3E%3C/svg%3E"

export function artworkUrl(src: string, width: 160 | 640 | 1200 | 1680) {
  return artwork[src]?.[width] ?? src
}

type Props = ImgHTMLAttributes<HTMLImageElement> & { previewOnly?: boolean }

export function ProgressiveImage(props: Props) {
  return <ImageRequest key={props.src} {...props} />
}

function ImageRequest({ src, sizes = '100vw', previewOnly, style, onLoad, onError, loading = 'lazy', ...props }: Props) {
  const variants = src ? artwork[src] : undefined
  const preview = variants?.preview || neutral
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!failed) return
    const retry = () => { setAttempt(n => n + 1); setFailed(false) }
    const timer = variants && attempt === 0 && navigator.onLine ? window.setTimeout(retry, 1500) : undefined
    window.addEventListener('online', retry)
    return () => { clearTimeout(timer); window.removeEventListener('online', retry) }
  }, [failed, attempt, variants])
  const placeholder = !src || failed || (previewOnly && !ready)
  const widths = [160, 640, 1200, 1680] as const
  const candidates = variants && !placeholder ? widths.map(width =>
    variants[width] + ' ' + width + 'w').join(', ') : undefined
  return <img {...props} decoding="async" loading={loading} sizes={candidates ? sizes : undefined}
    srcSet={candidates} src={placeholder ? preview : variants?.[640] || src}
    data-progressive={ready && !placeholder ? 'ready' : 'pending'}
    style={{ ...style, ...(!ready || placeholder ? { content: 'url("' + preview + '")' } : {}) }}
    onLoad={event => {
      if (placeholder) return
      onLoad?.(event)
      const image = event.currentTarget
      void image.decode().then(() => setReady(true), () => { if (image.naturalWidth) setReady(true) })
    }}
    onError={event => { if (!placeholder) { setReady(false); setFailed(true); onError?.(event) } }} />
}
