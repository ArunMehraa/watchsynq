import { useCallback, useEffect, useRef, useState } from 'react'

const preferenceKey = 'synq.voice.input-device'
const bluetoothLabel = /bluetooth|airpods|hands[ -]?free/i
const wiredLabel = /\busb\b|wired|analogu?e|3\.5\s*mm|headphone jack/i
const internalLabel = /built[ -]?in|internal|macbook|realtek|default/i

export function microphoneKind(label: string) {
  if (bluetoothLabel.test(label) || (/buds|headset/i.test(label) && !wiredLabel.test(label))) return 'bluetooth'
  if (wiredLabel.test(label)) return 'wired'
  if (internalLabel.test(label)) return 'internal'
}

export function builtInAlternative(inputs: MediaDeviceInfo[], active?: MediaStreamTrack) {
  const activeId = active?.getSettings().deviceId
  const systemInput = inputs.find(input => input.deviceId === 'default') ?? inputs[0]
  const label = active ? inputs.find(input => input.deviceId === activeId)?.label || active.label : systemInput?.label
  if (!label || microphoneKind(label) !== 'bluetooth') return
  return inputs.find(input => input.deviceId && input.deviceId !== 'default' && input.deviceId !== 'communications' &&
    input.deviceId !== (active ? activeId : systemInput?.deviceId) && microphoneKind(input.label) === 'internal')
}

function storedChoice() {
  try { return window.localStorage.getItem(preferenceKey) ?? '' } catch { return '' }
}

export function useMicrophoneInputs(enabled: boolean) {
  const [selected, setSelected] = useState(storedChoice)
  const [inputs, setInputs] = useState<MediaDeviceInfo[]>([])
  const revision = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++revision.current
    try {
      const list = (await navigator.mediaDevices?.enumerateDevices?.() ?? []).filter(device => device.kind === 'audioinput')
      if (request === revision.current) setInputs(list)
      return list
    } catch { return [] }
  }, [])

  useEffect(() => {
    const media = navigator.mediaDevices
    if (!enabled || !media) return
    const reload = () => { void refresh() }
    reload()
    media.addEventListener('devicechange', reload)
    return () => { revision.current++; media.removeEventListener('devicechange', reload) }
  }, [enabled, refresh])

  function choose(deviceId: string) {
    setSelected(deviceId)
    try {
      if (deviceId) window.localStorage.setItem(preferenceKey, deviceId)
      else window.localStorage.removeItem(preferenceKey)
    } catch { /* The current room can still use this selection. */ }
  }

  return { inputs, selected, choose, refresh }
}
