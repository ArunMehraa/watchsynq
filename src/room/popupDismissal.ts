import { useEffect, useEffectEvent, type MouseEvent, type RefObject } from 'react'

export function usePopupDismissal(
  container: RefObject<HTMLElement | null>,
  open: boolean,
  dismiss: (restoreFocus: boolean) => void,
) {
  const close = useEffectEvent(dismiss)
  useEffect(() => {
    const owner = container.current?.ownerDocument
    if (!open || !owner) return

    function outside(event: PointerEvent) {
      const popup = container.current
      if (popup && !event.composedPath().includes(popup)) close(false)
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) close(true)
    }
    owner.addEventListener('pointerdown', outside, true)
    owner.addEventListener('keydown', escape)
    return () => {
      owner.removeEventListener('pointerdown', outside, true)
      owner.removeEventListener('keydown', escape)
    }
  }, [container, open])
}

export function dismissDialogBackdrop(event: MouseEvent<HTMLDialogElement>) {
  const dialog = event.currentTarget
  if (event.target !== dialog || event.detail === 0) return
  const { left, right, top, bottom } = dialog.getBoundingClientRect()
  if (event.clientX >= left && event.clientX <= right && event.clientY >= top && event.clientY <= bottom) return
  if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close()
}
