import type { RnnoiseWorkletNode } from '@sapphi-red/web-noise-suppressor'

export async function prepareVoiceDenoiser(context: AudioContext): Promise<(() => RnnoiseWorkletNode) | null> {
  if (context.sampleRate !== 48_000 || !context.audioWorklet || typeof AudioWorkletNode === 'undefined') return null
  let timeout: number | undefined
  const abort = new AbortController()
  try {
    const load = async () => {
      const [{ RnnoiseWorkletNode, loadRnnoise }, { default: url }, { default: simdUrl }, { default: worklet }] =
        await Promise.all([
          import('@sapphi-red/web-noise-suppressor'),
          import('@sapphi-red/web-noise-suppressor/rnnoise.wasm?url'),
          import('@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url'),
          import('@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url'),
        ])
      if (abort.signal.aborted || context.state === 'closed') return null
      const [wasmBinary] = await Promise.all([
        loadRnnoise({ url, simdUrl }, { signal: abort.signal }),
        context.audioWorklet.addModule(worklet),
      ])
      if (!WebAssembly.validate(wasmBinary)) return null
      return () => new RnnoiseWorkletNode(context, { wasmBinary, maxChannels: 1 })
    }
    return await Promise.race([load(), new Promise<null>(resolve => {
      timeout = window.setTimeout(() => { abort.abort(); resolve(null) }, 3500)
    })])
  } catch {
    return null
  } finally {
    window.clearTimeout(timeout)
  }
}
