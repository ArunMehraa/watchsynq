if (!globalThis.synqCompanionBridge) {
  globalThis.synqCompanionBridge = true
  window.addEventListener('message', async event => {
    const { data } = event
    if (event.source !== window || event.origin !== location.origin || data?.channel !== 'synq-live-request') return
    if (!['status', 'open', 'stop', 'follow', 'focus-player'].includes(data.action) || typeof data.session !== 'string') return

    try {
      const result = await chrome.runtime.sendMessage(data)
      window.postMessage({ channel: 'synq-live-response', session: data.session, action: data.action, ...result }, location.origin)
    } catch {
      window.postMessage({
        channel: 'synq-live-response', session: data.session, action: data.action, status: 'unavailable',
      }, location.origin)
    }
  })

  chrome.runtime.onMessage.addListener(message => {
    if (message?.channel === 'synq-live-response') window.postMessage(message, location.origin)
  })
  window.postMessage({ channel: 'synq-companion-available' }, location.origin)
}
