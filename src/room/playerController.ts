export type PlayerState = 'playing' | 'paused' | 'buffering' | 'ended' | 'idle'
export type Quality = { id: string; label: string }

export interface UniversalPlayerController {
  play(): void
  pause(): void
  seekTo(seconds: number): void
  getCurrentTime(): number
  setPlaybackRate(rate: number): void
  setVolume(volume: number): void
  getVolume(): number
  setDucking?(ratio: number, duration: number, silent: boolean): boolean
  getDuration(): number
  getState(): PlayerState
  getPlaybackRate(): number
  getPlaybackRates(): number[]
  getQualities?(): Quality[]
  setQuality?(id: string): void
  readonly continuousRate?: boolean
  readonly live?: boolean
}

export type PlayerEvents = {
  ready: (controller: UniversalPlayerController) => void
  state: (state: PlayerState) => void
  rate: () => void
  seeked: () => void
  blocked: () => void
  fail: (message: string, reason?: 'embed-unavailable') => void
}
