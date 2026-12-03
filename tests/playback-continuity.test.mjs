import assert from 'node:assert/strict'
import test from 'node:test'
import { canCatchUpMusicStart, followMusicPosition, musicPosition, musicTransitSeconds } from '../src/music/musicPlayback.ts'
import { changeStage, createKaraoke } from '../src/music/karaoke/stage.ts'
import { followVideo, iframeClockJump, PlaybackAnchor, playbackRecovery } from '../src/room/playbackContinuity.ts'

function roomPlayer() {
  const calls = []
  const anchor = new PlaybackAnchor()
  const player = {
    position: 0, duration: 300, state: 'playing', rate: 1,
    getDuration() { return this.duration },
    getCurrentTime() { return this.position },
    getState() { return this.state },
    getPlaybackRate() { return this.rate },
    getPlaybackRates: () => [1, 1.5],
    seekTo(time) { this.position = time; calls.push(['seek', time]) },
    setPlaybackRate(rate) { this.rate = rate; calls.push(['rate', rate]) },
    play() { this.state = 'playing'; calls.push(['play']) },
    pause() { this.state = 'paused'; calls.push(['pause']) },
  }
  const receive = (position, version, change = {}, canStart = true) => followVideo(player, anchor,
    { sender: 'host', seekVersion: version, playing: true, rate: 1, ...change }, position, canStart)
  return { player, calls, receive }
}

test('late join aligns once, then local buffering, clock drift and reconnect leave the playhead alone', () => {
  const { player, receive, calls } = roomPlayer()
  receive(34, 0)
  player.state = 'buffering'
  for (let t = 38; t < 80; t += 4) receive(t, 0)
  player.state = 'playing'
  receive(119, 0)
  assert.deepEqual(calls, [['seek', 34]])
})

test('a heartbeat recovers the latest missed seek once, even with duplicate or older revisions', () => {
  const { receive, calls } = roomPlayer()
  receive(0, 0)
  receive(80, 3)
  receive(82, 3)
  receive(15, 2)
  receive(7, 4)
  receive(7, 4, { playing: false })
  assert.deepEqual(calls, [['seek', 80], ['seek', 7], ['pause']])
})

test('play, pause, rate and autoplay consent preserve the local position', () => {
  const { receive, calls } = roomPlayer()
  receive(0, 0)
  receive(80, 0, { playing: false, rate: 1.5 })
  receive(81, 0, { rate: 1.5 }, false)
  receive(85, 0, { rate: 1.5 })
  assert.deepEqual(calls, [['pause'], ['rate', 1.5], ['play']])
})

test('metadata delay retains only the newest pending target and live streams never seek', () => {
  const { player, receive, calls } = roomPlayer()
  player.duration = NaN
  receive(25, 2)
  receive(5, 3)
  player.duration = 300
  receive(6, 3)
  receive(12, 3)
  player.live = true
  receive(100, 4)
  assert.deepEqual(calls, [['seek', 6]])
})

test('an ended follower stays ended until a new seek or source resumes it', () => {
  const { player, receive, calls } = roomPlayer()
  receive(0, 0)
  player.state = 'ended'
  receive(280, 0)
  receive(30, 1)
  assert.deepEqual(calls, [['seek', 30], ['play']])
})

test('a buffering or backgrounded iframe clock does not manufacture a seek', () => {
  const last = { time: 30, at: 100 }
  assert.equal(iframeClockJump(last, 30, 20100, 1), false)
  assert.equal(iframeClockJump(last, 50, 20100, 1), false)
  assert.equal(iframeClockJump(last, 70, 20100, 2), false)
  assert.equal(iframeClockJump(last, 5, 1100, 1), true)
  assert.equal(iframeClockJump(last, 80, 1100, 1), true)
})

function outage() {
  let time = 0, id = 0
  const timers = new Map()
  const events = []
  const recovery = playbackRecovery((run, delay) => {
    timers.set(++id, { at: time + delay, run })
    return id
  }, key => timers.delete(key), () => events.push(['warning', time]), () => events.push(['retry', time]), () => 0)
  const advance = until => {
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0]
      if (!next || next[1].at > until) break
      timers.delete(next[0])
      time = next[1].at
      next[1].run()
    }
    time = until
  }
  return { recovery, advance, events }
}

test('socket recovery within the grace period cancels warning and replacement', () => {
  const { recovery, advance, events } = outage()
  recovery.failed()
  advance(3500)
  recovery.healthy()
  advance(90000)
  assert.deepEqual(events, [])
})

test('a sustained outage warns once, coalesces duplicate failures and backs off', () => {
  const { recovery, advance, events } = outage()
  recovery.failed()
  recovery.failed()
  advance(5000)
  recovery.failed()
  advance(15000)
  recovery.failed()
  advance(35000)
  recovery.failed()
  advance(65000)
  recovery.healthy()
  advance(100000)
  assert.deepEqual(events, [['retry', 5000], ['warning', 15000], ['retry', 15000], ['retry', 35000], ['retry', 65000]])
})

test('online and visibility events trigger one pending retry and teardown cancels timers', () => {
  const { recovery, advance, events } = outage()
  recovery.failed()
  advance(1000)
  recovery.resume()
  recovery.resume()
  recovery.failed()
  recovery.healthy()
  advance(90000)
  assert.deepEqual(events, [['retry', 1000]])
})


test('music cues include measured transit even when device clocks disagree', () => {
  const clock = { offset: 2100, rtt: 106 }
  const age = musicTransitSeconds(12_100, 10_175, clock)
  assert.equal(age, .175)
  const cue = { position: 25, playing: true, at: 12_000 }
  assert.ok(Math.abs(musicPosition(cue, 12_100) + age - 25.275) < 0.000001)
  assert.equal(musicPosition({ ...cue, playing: false }, 12_100), 25)
  assert.equal(musicTransitSeconds(undefined, 10_175, clock), .053)
  assert.equal(musicTransitSeconds(12_100, 10_175), 0)
  assert.equal(musicTransitSeconds(12_100, 9_000, clock), 0)
  assert.equal(musicTransitSeconds(12_100, 20_000, clock), 5)
})

test('a cold music start catches up only when the newer position is already buffered', () => {
  const ranges = [[0, 9], [12, 25]]
  const buffered = { length: ranges.length, start: i => ranges[i][0], end: i => ranges[i][1] }
  assert.equal(canCatchUpMusicStart(12, 17, buffered), true)
  assert.equal(canCatchUpMusicStart(12, 12.1, buffered), false)
  assert.equal(canCatchUpMusicStart(7, 10, buffered), false)
  assert.equal(canCatchUpMusicStart(20, 24.9, buffered), false)
})

for (const kind of ['library', 'spotify', 'youtube']) {
  test(kind + ' music follows entry, an explicit seek and a track change once each', async () => {
    const anchor = new PlaybackAnchor()
    const seeks = []
    const receive = (id, version, target) => followMusicPosition(anchor, kind + '/' + id, version, 6, target, t => { seeks.push(t) })
    await receive('a', 0, 14)
    for (let i = 1; i <= 40; i++) await receive('a', 0, 14 + i)
    await receive('a', 8, 120)
    await receive('a', 8, 124)
    await receive('b', 0, 0)
    assert.deepEqual(seeks, [14, 120, 0])
  })
}

test('an unready music provider can retry with the newest target, including a seek to zero', async () => {
  const anchor = new PlaybackAnchor()
  assert.equal(await followMusicPosition(anchor, 'song', 1, 30, 65, () => false), false)
  assert.equal(anchor.pending('song', 1), true)
  const seeks = []
  assert.equal(await followMusicPosition(anchor, 'song', 2, 30, 0, t => { seeks.push(t) }), true)
  await followMusicPosition(anchor, 'song', 2, 30, 7, t => { seeks.push(t) })
  assert.deepEqual(seeks, [0])
})


test('karaoke transport preserves the seek revision through pause, resume and repeated announcements', () => {
  const karaoke = createKaraoke()
  let session = changeStage({ session: 'room', karaoke, cue: null },
    { action: 'join', stage: karaoke.id, name: 'Lead' }, 'peer', false, 0)
  session = { ...session, cue: { kind: 'library', id: 'track', playing: true, at: 0, position: 0 } }
  const change = (command, time) => {
    session = changeStage(session, { action: 'transport', stage: karaoke.id, turn: 0, ...command }, 'peer', true, time)
    return session.cue.seekVersion
  }
  assert.equal(change({ playing: false, position: 15 }, 15000), 0)
  assert.equal(change({ playing: true, position: 15 }, 20000), 0)
  assert.equal(change({ playing: true, position: 4, seek: true }, 21000), 1)
  assert.equal(change({ playing: false, position: 8 }, 25000), 1)
})
