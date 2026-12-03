export function isRoomShortcut(event: KeyboardEvent) {
  if (event.repeat || event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return false
  const target = event.target
  if (!(target instanceof Element)) return true
  if (target.closest('input, textarea, select, dialog, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return false
  return event.code !== 'Space' || !target.closest('button, a[href], summary, [role="button"]')
}
