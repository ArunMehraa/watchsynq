import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '@fontsource-variable/dm-sans/wght.css'
import { App } from './App'
import './styles.css'
import './cinema.css'
import './tv.css'
import './friday.css'
import './after-hours-overlays.css'
import './mobile-surfaces.css'
import './motion.css'

if (window.location.pathname.replace(/\/$/, '') === '/prototype/cinematic') {
  window.history.replaceState(window.history.state, '', '/' + window.location.search + window.location.hash)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><App /></StrictMode>,
)

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  }, { once: true })
}
