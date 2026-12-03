import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

test('the provider companion keeps its playhead through buffering and a stale broadcast, then applies a missed seek', async () => {
  const sandbox = vm.createContext({
    document: { addEventListener() {} }, window: { setInterval() {} },
    chrome: { runtime: { sendMessage: async () => ({ active: false }) } },
    location: { hostname: 'example.com' }, Date, performance,
  })
  vm.runInContext(readFileSync(new URL('../extensions/synq-live-sync/player.js', import.meta.url), 'utf8'), sandbox)
  const video = { duration: 180, currentTime: 10, paused: false, playbackRate: 1,
    seekable: { length: 1, start: () => 0, end: () => 180 } }
  const snapshot = { duration: 180, position: 60, playing: true, rate: 1, seekVersion: 3, receivedAt: Date.now() }
  await sandbox.followHost(video, snapshot)
  assert.ok(Math.abs(video.currentTime - 60) < 1)
  video.currentTime = 61
  await sandbox.followHost(video, { ...snapshot, position: 77 })
  assert.equal(video.currentTime, 61)
  assert.equal(await sandbox.followHost(video, { ...snapshot, receivedAt: Date.now() - 16000 }), 'waiting-host')
  await sandbox.followHost(video, { ...snapshot, position: 22, seekVersion: 4 })
  assert.ok(Math.abs(video.currentTime - 22) < 1)
  video.currentTime = 24
  await sandbox.followHost(video, { ...snapshot, position: 22, seekVersion: 4 })
  assert.equal(video.currentTime, 24)
})
