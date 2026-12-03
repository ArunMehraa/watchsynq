const synqOrigins = ['https://watchsynq.example/*', 'http://localhost/*', 'http://127.0.0.1/*']

async function focusTab(tabId) {
  const tab = await chrome.tabs.update(tabId, { active: true })
  await chrome.windows.update(tab.windowId, { focused: true })
}

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason !== 'install') return
  void returnToSynq().catch(() => undefined)
})

async function returnToSynq() {
  const tabs = await chrome.tabs.query({ url: synqOrigins })
  const matches = await Promise.all(tabs.map(async ({ id }) => {
    if (id === undefined) return null
    try {
      const [entry] = await chrome.scripting.executeScript({
        target: { tabId: id },
        func: () => {
          try { return Number(sessionStorage.getItem('synq.companion-install-started')) } catch { return 0 }
        },
      })
      const started = entry?.result ?? 0
      await chrome.scripting.executeScript({ target: { tabId: id }, files: ['synq.js'] })
      return { id, started }
    } catch {
      return null
    }
  }))
  const target = matches.filter(tab => tab && tab.started > 0 && Date.now() - tab.started < 20 * 60_000)
    .sort((a, b) => b.started - a.started)[0]
  if (target) await focusTab(target.id)
}

const lease = 120_000

function provider(link) {
  try {
    const url = new URL(link)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
    const domains = ['hotstar.com', 'jiohotstar.com', 'sonyliv.com', 'zee5.com', 'primevideo.com', 'netflix.com', 'disneyplus.com']
    if (domains.some(domain => url.hostname === domain || url.hostname.endsWith('.' + domain))) return url
    if (/^(www\.)?amazon\.(com|in)$/.test(url.hostname) && /^\/(gp\/video|primevideo)(\/|$)/.test(url.pathname)) return url
  } catch {
    // Only supported streaming URLs can open a companion tab.
  }
  return null
}

function fromSynq(sender) {
  try {
    const url = new URL(sender.url)
    return url.origin === 'https://watchsynq.example' ||
      (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
  } catch { return false }
}

function readPlayback(value) {
  if (!value || typeof value.playing !== 'boolean' || !Number.isFinite(value.position) ||
    !Number.isFinite(value.duration) || value.duration <= 0 || value.position < 0 ||
    value.position > value.duration + 1 || !Number.isFinite(value.rate) || value.rate < 0.25 || value.rate > 4 ||
    !Number.isFinite(value.sampledAt)) return null
  const { position, duration, rate, playing, sampledAt, seekVersion } = value
  if (seekVersion !== undefined && (!Number.isSafeInteger(seekVersion) || seekVersion < 0)) return null
  return { position, duration, rate, playing, sampledAt, seekVersion }
}

async function handle(message, sender) {
  const tabId = sender.tab?.id
  if (tabId === undefined || sender.frameId !== 0) return {}
  if (message.channel === 'synq-live-player') {
    const key = `player:${tabId}`
    const known = (await chrome.storage.session.get(key))[key]
    if (!known || known.expires <= Date.now() || !provider(sender.url)) return { active: false }
    if (message.action === 'focus-room') {
      await focusTab(known.roomTabId)
      return { active: true }
    }
    if (['waiting', 'aligned', 'edge', 'short-window', 'blocked', 'hosting', 'following',
      'waiting-host', 'different-title', 'press-play'].includes(message.status)) {
      const statusKey = `status:${tabId}`
      const previous = (await chrome.storage.session.get(statusKey))[statusKey]
      if (previous !== message.status) await chrome.storage.session.set({ [statusKey]: message.status })
      const playback = known.host ? readPlayback(message.playback) : null
      if (playback || previous !== message.status) {
        await chrome.tabs.sendMessage(known.roomTabId, {
          channel: 'synq-live-response', session: known.session, status: message.status, playback,
        }).catch(() => undefined)
      }
      return { active: true }
    }
    const snapshotKey = `snapshot:${tabId}`
    const snapshot = known.host ? null : (await chrome.storage.session.get(snapshotKey))[snapshotKey]
    return { active: true, host: known.host, snapshot }
  }

  if (message.channel !== 'synq-live-request' || !fromSynq(sender) ||
    typeof message.session !== 'string' || !/^[a-f0-9-]{36}$/.test(message.session)) return {}
  const key = `room:${tabId}`
  const current = (await chrome.storage.session.get(key))[key]

  if (message.action === 'open') {
    const url = provider(message.url)
    if (!url || url.href.length > 2048) return { status: 'unavailable' }
    if (current) await chrome.storage.session.remove([`player:${current.tabId}`, `status:${current.tabId}`, `snapshot:${current.tabId}`])
    const tab = await chrome.tabs.create({ url: url.href, openerTabId: tabId })
    await chrome.storage.session.set({
      [key]: { tabId: tab.id, session: message.session },
      [`player:${tab.id}`]: {
        expires: Date.now() + lease, roomTabId: tabId, session: message.session, host: message.host === true,
      },
    })
    return { status: 'waiting' }
  }

  if (current?.session !== message.session) return { status: 'ready' }
  const playerKey = `player:${current.tabId}`
  const statusKey = `status:${current.tabId}`
  const snapshotKey = `snapshot:${current.tabId}`
  if (message.action === 'stop') {
    await chrome.storage.session.remove([key, playerKey, statusKey, snapshotKey])
    return { status: 'ready' }
  }
  const player = (await chrome.storage.session.get(playerKey))[playerKey]
  if (!player || player.session !== message.session) return { status: 'ready' }
  if (message.action === 'follow' && !player.host) {
    const playback = readPlayback(message.playback)
    if (playback) await chrome.storage.session.set({ [snapshotKey]: { ...playback, receivedAt: Date.now() } })
    return {}
  }
  if (message.action === 'focus-player') {
    await focusTab(current.tabId)
    return {}
  }
  if (message.action !== 'status') return {}
  try {
    await chrome.tabs.get(current.tabId)
  } catch {
    await chrome.storage.session.remove([key, playerKey, statusKey, snapshotKey])
    return { status: 'ready' }
  }
  await chrome.storage.session.set({ [playerKey]: { ...player, expires: Date.now() + lease } })
  return { status: (await chrome.storage.session.get(statusKey))[statusKey] ?? 'waiting' }
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  handle(message, sender).then(reply, () => reply({ status: 'unavailable' }))
  return true
})

chrome.tabs.onRemoved.addListener(async tabId => {
  const key = `room:${tabId}`
  const session = (await chrome.storage.session.get(key))[key]
  const keys = [key, `player:${tabId}`, `status:${tabId}`, `snapshot:${tabId}`]
  if (session) keys.push(`player:${session.tabId}`, `status:${session.tabId}`, `snapshot:${session.tabId}`)
  await chrome.storage.session.remove(keys)
})
