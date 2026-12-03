import { useEffect, useEffectEvent } from 'react'

const controls = 'button, a[href], input:not([type="hidden"]), textarea, select, summary'
const textEntry = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"], input[type="password"], input[type="tel"], [contenteditable]:not([contenteditable="false"])'
const legacyDirections: Record<number, string> = { 37: 'ArrowLeft', 38: 'ArrowUp', 39: 'ArrowRight', 40: 'ArrowDown' }
const tvPreference = 'synq.tv'

export function readTvMode() {
  if (new URLSearchParams(window.location.search).get('tv') === '1') return true
  try { return (localStorage.getItem(tvPreference) ?? sessionStorage.getItem(tvPreference)) === '1' }
  catch { return false }
}

export function saveTvMode(enabled: boolean) {
  try { localStorage.setItem(tvPreference, enabled ? '1' : '0') }
  catch { try { sessionStorage.setItem(tvPreference, enabled ? '1' : '0') } catch { /* TV mode still applies to this page. */ } }
  const url = new URL(window.location.href)
  if (!enabled && url.searchParams.has('tv')) {
    url.searchParams.delete('tv')
    window.history.replaceState(window.history.state, '', url)
  }
}

function focusable(container: ParentNode) {
  return Array.from(container.querySelectorAll<HTMLElement>(controls)).filter(element => {
    if (element.tabIndex < 0 ||
      element.matches(':disabled, [aria-disabled="true"]') ||
      element.closest('[hidden], [inert], [aria-hidden="true"]')) return false
    const { width, height } = element.getBoundingClientRect()
    return width > 0 && height > 0 && getComputedStyle(element).visibility === 'visible'
  })
}

function activeDialog() {
  const dialogs = [...document.querySelectorAll<HTMLElement>('dialog[open], [role="dialog"][aria-modal="true"]')]
    .filter(dialog => dialog.getClientRects().length > 0 && !dialog.closest('[hidden], [inert]')).reverse()
  return dialogs.find(dialog => dialog.contains(document.activeElement)) ?? dialogs[0]
}

function focusControl(control: HTMLElement | undefined) {
  if (!control) return
  control.focus({ preventScroll: true })
  control.scrollIntoView({ block: 'nearest', inline: 'nearest' })
}

function initialControl(candidates: HTMLElement[]) {
  return candidates.find(control => control.hasAttribute('data-tv-primary')) ??
    candidates.find(control => control.closest('main')) ?? candidates[0]
}

function directionalControl(current: HTMLElement, candidates: HTMLElement[], key: string) {
  const horizontal = key === 'ArrowLeft' || key === 'ArrowRight'
  const sign = key === 'ArrowRight' || key === 'ArrowDown' ? 1 : -1
  const origin = current.getBoundingClientRect()
  let best: HTMLElement | undefined
  let bestScore = Infinity
  for (const candidate of candidates) {
    if (candidate === current) continue
    const target = candidate.getBoundingClientRect()
    const forward = sign * (horizontal
      ? (target.left + target.right - origin.left - origin.right) / 2
      : (target.top + target.bottom - origin.top - origin.bottom) / 2)
    if (forward <= 1) continue
    const crossGap = Math.max(0, horizontal
      ? Math.max(origin.top - target.bottom, target.top - origin.bottom)
      : Math.max(origin.left - target.right, target.left - origin.right))
    const crossDistance = Math.abs(horizontal
      ? (target.top + target.bottom - origin.top - origin.bottom) / 2
      : (target.left + target.right - origin.left - origin.right) / 2)
    const score = forward + 2 * crossGap + 0.35 * crossDistance
    if (score < bestScore) {
      best = candidate
      bestScore = score
    }
  }
  return best
}

export function useTvRemote(enabled: boolean, view: string, backFromRoom?: () => void) {
  const returnToLobby = useEffectEvent(() => {
    if (!backFromRoom) return false
    backFromRoom()
    return true
  })

  useEffect(() => {
    if (!enabled) return
    saveTvMode(true)
    let seeded: HTMLElement | undefined
    let frame = 0
    const queueFocus = () => {
      if (frame) return
      frame = window.requestAnimationFrame(restoreFocus)
    }
    function restoreFocus() {
      frame = 0
      const scope = activeDialog() ?? document.fullscreenElement ?? document
      const focused = document.activeElement
      if (focused && focused !== document.body && focused !== scope && scope.contains(focused) &&
        focused !== seeded && focused.getClientRects().length &&
        !focused.matches('[data-tv-toggle], :disabled, [aria-disabled="true"]') &&
        !focused.closest('[hidden], [inert], [aria-hidden="true"]')) return
      const target = initialControl(focusable(scope))
      if (!target || target === focused) return
      seeded = target.closest('main') || scope !== document ? undefined : target
      focusControl(target)
    }
    queueFocus()
    const observer = new MutationObserver(queueFocus)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'open', 'disabled'] })

    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return

      const key = legacyDirections[event.keyCode] ?? event.key
      const direction = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)
      const back = ['Escape', 'BrowserBack', 'Back', 'GoBack'].includes(key) ||
        [27, 461, 10009].includes(event.keyCode)
      const enter = key === 'Enter' || event.keyCode === 13
      const activate = key === 'OK' || key === 'Select' || key === 'Accept' || (enter && key !== 'Enter')
      if (!direction && !back && !enter && !activate) return

      const current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const dialog = activeDialog()
      const fullscreen = document.fullscreenElement
      const scope = dialog ?? fullscreen ?? document
      const menu = current?.closest('.room-menu')
      const menuTrigger = menu?.querySelector<HTMLButtonElement>('.room-menu-trigger[aria-expanded="true"]')
      const openMenu = menuTrigger && scope.contains(menuTrigger) ? menu : null

      if (back) {
        if (current?.matches('select')) return
        if (event.repeat) {
          event.preventDefault()
          return
        }
        if (current?.matches(textEntry)) {
          const candidates = focusable(scope).filter(control => control !== current)
          const next = directionalControl(current, candidates, 'ArrowDown') ?? initialControl(candidates)
          if (next) {
            event.preventDefault()
            focusControl(next)
          }
        } else if (openMenu && menuTrigger) {
          event.preventDefault()
          menuTrigger.click()
          menuTrigger.focus({ preventScroll: true })
        } else if (dialog) {
          event.preventDefault()
          const close = focusable(dialog).find(control => control.matches('[data-tv-back]'))
          if (close) close.click()
          else if (dialog instanceof HTMLDialogElement && dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close()
        } else {
          const backControl = focusable(scope).find(control => control.matches('[data-tv-back]'))
          if (backControl) {
            event.preventDefault()
            backControl.click()
          } else if (fullscreen) {
            event.preventDefault()
            void document.exitFullscreen().catch(() => undefined)
          } else if (returnToLobby()) {
            event.preventDefault()
          }
        }
        return
      }

      if ((enter || activate) && (!current || current === document.body || current === fullscreen || current === dialog)) {
        event.preventDefault()
        focusControl(initialControl(focusable(scope)))
        return
      }
      if (activate) {
        if (!current?.matches('button, a[href], summary, [role="button"]') || !scope.contains(current)) return
        event.preventDefault()
        if (!event.repeat && !current.matches(':disabled, [aria-disabled="true"]')) current.click()
        return
      }
      if (!direction) return

      if (current?.matches('textarea, [contenteditable]:not([contenteditable="false"])') ||
        (current?.matches('select') && (key === 'ArrowUp' || key === 'ArrowDown'))) return
      if ((key === 'ArrowLeft' || key === 'ArrowRight') && current?.matches('input:not([type="file"]):not([type="checkbox"]):not([type="radio"])')) return
      const candidates = focusable(openMenu ?? scope)
      if (!candidates.length) return
      event.preventDefault()
      seeded = undefined
      focusControl(current && candidates.includes(current)
        ? directionalControl(current, candidates, key)
        : initialControl(candidates))
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      window.cancelAnimationFrame(frame)
      observer.disconnect()
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [enabled, view])
}
