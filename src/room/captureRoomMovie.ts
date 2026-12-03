// Keep the outgoing tracks alive while the local player is paused or at the end.
export function openRoomMovie(file: File) {
  const video = document.createElement('video')
  const canvas = document.createElement('canvas')
  const drawing = canvas.getContext('2d')
  if (!drawing || typeof canvas.captureStream !== 'function' || typeof AudioContext === 'undefined') {
    throw new DOMException('Movie sharing is unavailable in this browser. Use Sync offline video if everyone has a copy.', 'NotSupportedError')
  }

  const audio = new AudioContext()
  const url = URL.createObjectURL(file)
  let outgoingAudio: MediaStream | undefined
  let stream: MediaStream | undefined
  let frame = 0
  let idleTimer = 0
  let disposed = false
  const usesVideoFrames = typeof video.requestVideoFrameCallback === 'function'
  video.playsInline = true
  video.controls = true
  video.setAttribute('aria-label', 'Shared movie playback')
  video.src = url

  function draw() {
    if (disposed || !drawing || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) return
    drawing.drawImage(video, 0, 0, canvas.width, canvas.height)
  }

  function nextFrame() {
    if (disposed) return
    draw()
    frame = usesVideoFrames ? video.requestVideoFrameCallback(nextFrame) : window.requestAnimationFrame(nextFrame)
  }

  async function start() {
    const audioTrack = audio.createMediaStreamDestination()
    outgoingAudio = audioTrack.stream
    const source = audio.createMediaElementSource(video)
    source.connect(audioTrack)
    source.connect(audio.destination)
    await Promise.all([audio.resume(), video.play()])
    if (disposed || !video.videoWidth || !video.videoHeight) throw new Error('The movie did not produce a video frame.')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    stream = canvas.captureStream(60)
    for (const track of audioTrack.stream.getAudioTracks()) stream.addTrack(track)
    nextFrame()
    // Supply a frame to new viewers even when the player has stopped advancing.
    idleTimer = window.setInterval(() => { if (video.paused || video.ended) draw() }, 750)
    return stream
  }

  function dispose() {
    disposed = true
    if (usesVideoFrames) video.cancelVideoFrameCallback(frame)
    else window.cancelAnimationFrame(frame)
    window.clearInterval(idleTimer)
    const outgoing = stream ?? outgoingAudio
    outgoing?.getTracks().forEach(track => track.stop())
    video.pause()
    video.removeAttribute('src')
    video.load()
    URL.revokeObjectURL(url)
    void audio.close().catch(() => undefined)
  }

  return {
    video, name: file.name.slice(0, 150), start, dispose,
    get dimensions() { return { width: video.videoWidth, height: video.videoHeight } },
  }
}
