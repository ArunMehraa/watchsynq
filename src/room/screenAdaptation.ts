type SourceDimensions = { width: number; height: number }

export function sourceEncoding(track: MediaStreamTrack, source?: SourceDimensions) {
  const settings = track.getSettings()
  const width = source?.width || settings.width || 1920
  const height = source?.height || settings.height || 1080
  const { frameRate } = settings
  // Scale the bitrate budget with the captured frames, within a practical upload limit.
  const pixelsPerSecond = width * height * (frameRate || 30)
  const maxBitrate = Math.min(80_000_000, Math.max(4_000_000, Math.round(pixelsPerSecond * 0.16)))
  return { maxBitrate, maxFramerate: frameRate || 60 }
}

export function bufferScreenReceiver(receiver?: RTCRtpReceiver) {
  if (!receiver || !('jitterBufferTarget' in receiver)) return
  try {
    receiver.jitterBufferTarget = 400
  } catch {
    // The receiver can continue with the browser's default buffer.
  }
}

export function prioritizeAudio(sender: RTCRtpSender, maxBitrate: number) {
  const parameters = sender.getParameters()
  const first = parameters.encodings[0] as (RTCRtpEncodingParameters & { networkPriority?: RTCPriorityType }) | undefined
  if (!first) return
  first.maxBitrate = maxBitrate
  first.priority = 'high'
  first.networkPriority = 'high'
  void sender.setParameters(parameters).catch(() => undefined)
}

export function monitorScreenSender(connection: RTCPeerConnection, sender: RTCRtpSender, movieSource?: SourceDimensions) {
  let applied = ''
  let active = true
  let updating = false

  async function update() {
    if (updating || !active || connection.connectionState !== 'connected') return
    updating = true
    try {
      const track = sender.track
      if (!track) return
      const { width, height, frameRate } = track.getSettings()
      const signature = JSON.stringify([width, height, frameRate])
      if (applied === signature) return
      const params = sender.getParameters()
      const first = params.encodings[0]
      if (!first) return
      params.degradationPreference = track.contentHint === 'motion' ? 'maintain-framerate' : 'maintain-resolution'
      first.maxBitrate = sourceEncoding(track, movieSource).maxBitrate
      first.scaleResolutionDownBy = 1
      first.priority = 'medium'
      await sender.setParameters(params)
      applied = signature
    } catch {
      // Native congestion control stays active if the browser rejects sender tuning.
    } finally {
      updating = false
    }
  }
  const onConnectionChange = () => {
    if (connection.connectionState !== 'connected') applied = ''
    else void update()
  }
  connection.addEventListener('connectionstatechange', onConnectionChange)
  const timer = movieSource ? undefined : window.setInterval(() => void update(), 1700)
  void update()
  return () => {
    active = false
    window.clearInterval(timer)
    connection.removeEventListener('connectionstatechange', onConnectionChange)
  }
}
