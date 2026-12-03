export const voiceBitrate = 128_000

export function voiceOpusDescription(description: RTCSessionDescriptionInit, bitrate = voiceBitrate, stereo = false): RTCSessionDescriptionInit {
  if (!description.sdp) return description
  const ending = description.sdp.includes('\r\n') ? '\r\n' : '\n'
  const sections = description.sdp.split(/(?=^m=)/m)
  const sdp = sections.map(section => {
    if (!section.startsWith('m=audio ')) return section
    const lines = section.split(/\r?\n/)
    const opus = lines.flatMap((line, index) => {
      const match = /^a=rtpmap:(\d+) opus\/48000(?:\/\d+)?\s*$/i.exec(line)
      return match?.[1] ? [{ payload: match[1], index }] : []
    })
    for (const { payload, index } of opus.reverse()) {
      const prefix = `a=fmtp:${payload}`
      const fmtp = lines.findIndex(line => line.startsWith(prefix + ' '))
      const fields = new Map<string, string>()
      for (const parameter of (fmtp >= 0 ? lines[fmtp]!.slice(prefix.length).trim().split(';') : [])) {
        const key = parameter.split('=', 1)[0]?.trim().toLowerCase()
        if (key) fields.set(key, parameter.trim())
      }
      fields.set('maxaveragebitrate', `maxaveragebitrate=${bitrate}`)
      fields.set('stereo', stereo ? 'stereo=1' : 'stereo=0')
      fields.set('sprop-stereo', stereo ? 'sprop-stereo=1' : 'sprop-stereo=0')
      fields.set('useinbandfec', 'useinbandfec=1')
      fields.set('usedtx', 'usedtx=0')
      const updated = `${prefix} ${[...fields.values()].join(';')}`
      if (fmtp >= 0) lines[fmtp] = updated
      else lines.splice(index + 1, 0, updated)
    }
    return lines.join(ending)
  }).join('')
  return { type: description.type, sdp }
}
