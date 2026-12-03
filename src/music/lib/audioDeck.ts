export type AudioDeck = { audio: HTMLAudioElement; id?: string; url?: string; ready?: boolean; started?: boolean; gain?: GainNode }

export function createAudioDeck(): AudioDeck {
  const audio = new Audio()
  audio.crossOrigin = 'anonymous'
  audio.preload = 'auto'
  audio.volume = 0.8
  return { audio }
}

export function clearAudioDeck(deck: AudioDeck) {
  deck.id = undefined
  deck.ready = false
  deck.started = false
  deck.audio.pause()
  deck.audio.playbackRate = 1
  deck.audio.removeAttribute('src')
  deck.audio.load()
  deck.url = undefined
}

export function loadAudioDeck(deck: AudioDeck, id: string, url: string) {
  clearAudioDeck(deck)
  deck.id = id
  deck.url = url
  deck.audio.src = url
  deck.audio.load()
}
