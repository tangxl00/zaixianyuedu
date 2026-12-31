// 播放与合成分开。只有播放器确认正常结束，阅读器才能前进到下一句。
export type PlaybackResult = { ok: true } | { ok: false; error: 'cancelled' | 'interrupted' | 'timeout' | 'blocked' | 'audio' | 'network' | 'service' | 'busy' }
export type OnPlaying = (durationMs?: number) => void
type NativeOutput = { postMessage: (message: object) => void }

function iosOutput(): NativeOutput | undefined {
  const host = window as Window & { webkit?: { messageHandlers?: { readerSpeech?: NativeOutput } } }
  return host.webkit?.messageHandlers?.readerSpeech
}

let nextId = 0
let cancelActive: (() => void) | undefined
let player: HTMLAudioElement | undefined
const START_MS = 7000
const MAX_MS = 150000

export function stopOutput(): void {
  cancelActive?.()
}

// 浏览器需要在触摸事件中解锁即将播放的同一个元素。iOS App 直接使用 AVFoundation。
export function unlockAudioAutoplay(): void {
  if (iosOutput() || cancelActive) return
  try {
    player ||= new Audio()
    player.src = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA=='
    void player.play().catch(() => {})
  } catch { /* 真正播放时向面板报告错误 */ }
}

function nativePlay(bridge: NativeOutput, audio: string, onPlaying: OnPlaying): Promise<PlaybackResult> {
  stopOutput()
  const id = ++nextId
  return new Promise(resolve => {
    let done = false
    let started = false
    const timeout = () => finish({ ok: false, error: 'timeout' })
    let timer = window.setTimeout(timeout, START_MS)
    function finish(result: PlaybackResult) {
      if (done) return
      done = true
      window.clearTimeout(timer)
      window.removeEventListener('reader-speech', receive)
      if (cancelActive === cancel) cancelActive = undefined
      if (!result.ok) {
        try { bridge.postMessage({ action: 'stop', id }) } catch { /* 视图已离开 */ }
      }
      resolve(result)
    }
    function cancel() { finish({ ok: false, error: 'cancelled' }) }
    function receive(event: Event) {
      const data = (event as CustomEvent<{id: number; state: string; durationMs?: number}>).detail
      if (data?.id !== id || done) return
      if (data.state === 'started' && !started) {
        started = true
        window.clearTimeout(timer)
        timer = window.setTimeout(timeout, MAX_MS)
        onPlaying(data.durationMs)
      } else if (data.state === 'ended' && started) {
        finish({ ok: true })
      } else if (data.state === 'interrupted') {
        finish({ ok: false, error: 'interrupted' })
      } else if (data.state !== 'started') {
        finish({ ok: false, error: 'audio' })
      }
    }
    cancelActive = cancel
    window.addEventListener('reader-speech', receive)
    try { bridge.postMessage({ action: 'play', audio, id }) }
    catch { finish({ ok: false, error: 'audio' }) }
  })
}

export interface AudioClip {
  bytes: Uint8Array
  url?: string
}

export function playClip(clip: AudioClip, onPlaying: OnPlaying): Promise<PlaybackResult> {
  const bridge = iosOutput()
  if (bridge) {
    // 只传已下载的短句音频。原生桥不接收外部 URL，也不重复下载。
    let binary = ''
    for (let i = 0; i < clip.bytes.length; i += 16384) {
      binary += String.fromCharCode(...clip.bytes.subarray(i, i + 16384))
    }
    return nativePlay(bridge, btoa(binary), onPlaying)
  }

  stopOutput()
  const audio = player ||= new Audio()
  const url = clip.url ||= URL.createObjectURL(new Blob([clip.bytes], { type: 'audio/mpeg' }))
  return new Promise(resolve => {
    let done = false
    let started = false
    const timeout = () => finish({ ok: false, error: 'timeout' })
    let timer = window.setTimeout(timeout, START_MS)
    function cancel() { finish({ ok: false, error: 'cancelled' }) }
    function finish(result: PlaybackResult) {
      if (done) return
      done = true
      window.clearTimeout(timer)
      audio.onended = audio.onerror = audio.onpause = audio.onplaying = null
      if (cancelActive === cancel) cancelActive = undefined
      if (!result.ok) {
        try { audio.pause(); audio.removeAttribute('src'); audio.load() } catch { /* 视图已离开 */ }
      }
      resolve(result)
    }
    function playing() {
      if (done || started) return
      started = true
      window.clearTimeout(timer)
      timer = window.setTimeout(timeout, MAX_MS)
      onPlaying(Math.round(audio.duration * 1000))
    }
    cancelActive = cancel
    audio.preload = 'auto'
    audio.onplaying = playing
    audio.onended = () => finish(started ? { ok: true } : { ok: false, error: 'audio' })
    audio.onerror = () => finish({ ok: false, error: 'audio' })
    audio.onpause = () => {
      if (started && !audio.ended && audio.paused) finish({ ok: false, error: 'interrupted' })
    }
    try {
      audio.src = url
      void audio.play().then(playing, e => finish({ ok: false, error: e?.name === 'NotAllowedError' ? 'blocked' : 'audio' }))
    } catch { finish({ ok: false, error: 'audio' }) }
  })
}
