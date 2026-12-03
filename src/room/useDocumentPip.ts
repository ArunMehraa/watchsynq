import { useEffect, useRef, useState } from 'react'

type PipWindow = Window & { documentPictureInPicture?: { requestWindow(options: { width: number; height: number }): Promise<Window> } }

export function useDocumentPip() {
  const [windowTarget, setWindowTarget] = useState<Window | null>(null)
  const [error, setError] = useState('')
  const pip = useRef<Window | null>(null)
  const busy = useRef(false)
  const api = (window as PipWindow).documentPictureInPicture

  async function open(target: HTMLElement | null) {
    if (!target || !api || pip.current || busy.current) return
    busy.current = true
    setError('')
    let deadline: number | undefined
    let expired = false
    try {
      const request = api.requestWindow({ width: 470, height: 415 }).then(next => {
        if (expired) next.close()
        return next
      })
      const next = await Promise.race([request, new Promise<never>((_, reject) => {
        deadline = window.setTimeout(() => {
          expired = true
          reject(new Error('PiP window did not open'))
        }, 3500)
      })])
      if (!target.isConnected) { next.close(); return }
      if (next.closed) throw new Error('PiP window closed immediately')
      pip.current = next
      const marker = document.createComment('Synq stage')
      target.before(marker)
      for (const node of document.querySelectorAll('style, link[rel="stylesheet"]')) {
        next.document.head.append(node.cloneNode(true))
      }
      next.document.title = 'Synq mini-player'
      next.document.body.className = 'pip-body'
      const updateTheme = () => { next.document.documentElement.dataset.theme = document.documentElement.dataset.theme ?? 'dark' }
      const themeObserver = new MutationObserver(updateTheme)
      updateTheme()
      themeObserver.observe(document.documentElement, { attributeFilter: ['data-theme'] })
      next.document.body.append(target)
      setWindowTarget(next)
      next.addEventListener('pagehide', () => {
        themeObserver.disconnect()
        if (marker.isConnected) marker.replaceWith(target)
        pip.current = null
        setWindowTarget(null)
      }, { once: true })
    } catch {
      setError('Could not open Picture-in-Picture. Try opening Synq in a regular Chrome or Edge tab.')
    } finally {
      window.clearTimeout(deadline)
      busy.current = false
    }
  }

  useEffect(() => () => { pip.current?.close() }, [])
  return { supported: Boolean(api), windowTarget, error, open, close: () => pip.current?.close() }
}
