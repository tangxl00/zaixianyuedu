import { readerStorage as localStorage } from './account/storage'
import { getAppConfig, type CloudVoiceConfig } from './app-config'
import { cloudTtsUrl } from './config'
import { speechOffsets } from './reader/SpeechTiming'
import {
  playClip, stopOutput,
  type AudioClip, type PlaybackResult
} from './reader/AudioOutput'

export { unlockAudioAutoplay } from './reader/AudioOutput'

export type SpeechEngine = 'microsoft' | 'dui'
export const engineNames: Record<SpeechEngine, string> = { microsoft: '微软', dui: '思必驰' }
const duiVoices: CloudVoiceConfig[] = [
  { sid: 0, id: 'madoufp_yubo', label: '灵动女声', gender: 'female' },
  { sid: 1, id: 'yukaimp', label: '俞老师 · 男声', gender: 'male' },
  { sid: 2, id: 'madoufp_wenrou', label: '温柔女声', gender: 'female' }
]
const engineKey = 'zyyue.ttsEngine.v1'
const switchKey = 'zyyue.ttsAutoSwitch.v1'
let preferred: SpeechEngine = 'microsoft'
let autoSwitch = false
try {
  if (localStorage.getItem(engineKey) === 'dui') preferred = 'dui'
  autoSwitch = localStorage.getItem(switchKey) === '1'
} catch { /* 存储不可用时只用原有服务 */ }
let activeEngine: SpeechEngine = preferred
export const getSpeechEngine = () => preferred
export const getAutoSwitch = () => autoSwitch
const voicesFor = (engine: SpeechEngine) => engine === 'dui' ? duiVoices : getAppConfig().cloudTts.voices
export const getCloudVoices = () => voicesFor(preferred)
export const getCloudDefaultSid = () => preferred === 'dui' ? 0 : getAppConfig().cloudTts.defaultVoice

export function setSpeechEngine(engine: SpeechEngine) {
  preferred = engine
  stopSpeech(true)
  try { localStorage.setItem(engineKey, engine) } catch { /* 仅本次生效 */ }
}

export function setAutoSwitch(enabled: boolean) {
  autoSwitch = enabled
  stopSpeech(true)
  try { localStorage.setItem(switchKey, enabled ? '1' : '0') } catch { /* 仅本次生效 */ }
}

function synthesisUrl(engine: SpeechEngine, voice: CloudVoiceConfig, text: string, percent: number) {
  const voices = voicesFor(engine)
  const target = engine === preferred ? voice : voices.find(v => v.gender === voice.gender) || voices[0]
  if (engine === 'microsoft') return cloudTtsUrl(text, target.id, percent)
  // 思必驰的 text 需要编码两次，不能把微软中转的地址、参数或凭据转发过去。
  // 思必驰的 speed 是时长系数，2 倍速需要把合成时长缩短到一半。
  const rate = Math.max(0.5, Math.min(2, 1 + percent / 100))
  const speed = Number((1 / rate).toFixed(4))
  return 'https://dds.dui.ai/runtime/v1/synthesize?voiceId=' + encodeURIComponent(target.id) +
    '&text=' + encodeURIComponent(encodeURIComponent(text)) + '&speed=' + speed + '&volume=100&audioType=mp3'
}

function rateToPercent(rate: number): number {
  if (!Number.isFinite(rate)) return 0
  return Math.max(-90, Math.min(200, Math.round((rate - 1) * 100)))
}

type Sentence = { text: string; sid: number }
type SpeechClip = AudioClip & { engine: SpeechEngine }
const cache = new Map<string, SpeechClip>()
const pending = new Map<string, { controller: AbortController; result: Promise<SpeechClip> }>()
let lookahead: { items: Sentence[]; rate: number } | undefined
const MAX_CLIPS = 24
const MAX_BYTES = 2 * 1024 * 1024
const FETCH_MS = 14000
const ATTEMPTS = 3
const retryAfter: Record<SpeechEngine, number> = { microsoft: 0, dui: 0 }
let generation = 0

function dropClip(key: string) {
  const clip = cache.get(key)
  if (clip?.url) URL.revokeObjectURL(clip.url)
  cache.delete(key)
}

class SpeechError extends Error {
  constructor(readonly reason: 'timeout' | 'audio' | 'network' | 'service' | 'busy', readonly transient = false) {
    super(reason)
  }
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => { signal.removeEventListener('abort', cancel); resolve() }, ms)
    function cancel() { window.clearTimeout(timer); reject(new Error('cancelled')) }
    if (signal.aborted) cancel()
    else signal.addEventListener('abort', cancel, { once: true })
  })
}

async function fetchClip(engine: SpeechEngine, url: string, signal: AbortSignal, attempt: number): Promise<SpeechClip> {
  // iOS 的 Capacitor GET 转发会再次解码整个 URL，正文中的 #、& 可能截断后面的参数。
  // 中转允许 capacitor://localhost 跨域读取。使用 WebKit 原始 fetch 可保持查询编码和取消语义。
  const host = window as Window & { CapacitorWebFetch?: typeof fetch }
  // 普通正文沿用原生请求。只在有保留字符，或重试时使用原始 fetch。
  const direct = engine === 'dui' || (location.protocol === 'capacitor:' && (/%(23|26|2B|25)/i.test(url) || attempt === 1))
  const get = direct && host.CapacitorWebFetch
    ? host.CapacitorWebFetch.bind(window) : fetch
  const response = await get(url, { cache: 'no-store', credentials: 'omit', signal,
    ...(engine === 'dui' ? { redirect: 'error', referrerPolicy: 'no-referrer' } as const : {}) })
  if (signal.aborted) throw new Error('cancelled')
  if (!response.ok) {
    const status = response.status
    if (status === 429 || status === 503) {
      const header = response.headers.get('Retry-After')
      const duration = header ? (Number.isFinite(+header) ? +header * 1000 : Date.parse(header) - Date.now()) : 0
      if (duration > 0 || status === 429) retryAfter[engine] = Math.max(retryAfter[engine], Date.now() + (duration > 0 ? duration : 1500))
    }
    throw new SpeechError(status === 429 ? 'busy' : 'service', status === 408 || status === 429 || status >= 500)
  }
  if (/json|text\//i.test(response.headers.get('content-type') || '')) throw new SpeechError('service', true)
  const bytes = new Uint8Array(await response.arrayBuffer())
  const id3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33
  const frame = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0
  if (bytes.length < 100 || bytes.length > MAX_BYTES || !(id3 || frame)) throw new SpeechError('audio', true)
  return { bytes, engine }
}

// 同一个预取和前台播放共享重试，避免“请求恰好在切句后失败”直接停止播放。
async function downloadClip(engine: SpeechEngine, url: string, signal: AbortSignal, canSwitch: boolean): Promise<SpeechClip> {
  for (let attempt = 0; ; attempt++) {
    if (canSwitch && retryAfter[engine] > Date.now()) throw new SpeechError('busy')
    if (attempt) await wait(attempt === 1 ? 450 : 1200, signal)
    while (retryAfter[engine] > Date.now()) {
      const delay = retryAfter[engine] - Date.now()
      if (delay > 8000) throw new SpeechError('busy')
      await wait(delay, signal)
    }
    if (signal.aborted) throw new Error('cancelled')
    const request = new AbortController()
    const abort = () => request.abort()
    signal.addEventListener('abort', abort, { once: true })
    const timeout = window.setTimeout(abort, canSwitch ? 8000 : FETCH_MS)
    try {
      const cancelled = new Promise<never>((_, reject) => {
        request.signal.addEventListener('abort', () => reject(new SpeechError('timeout', true)), { once: true })
      })
      return await Promise.race([fetchClip(engine, url, request.signal, attempt), cancelled])
    } catch (error) {
      if (signal.aborted) throw error
      const failure = error instanceof SpeechError ? error : new SpeechError('network', true)
      if (canSwitch && (attempt >= 1 || failure.reason === 'timeout' || failure.reason === 'busy')) throw failure
      if (!failure.transient || attempt + 1 >= ATTEMPTS || (attempt && failure.reason === 'timeout')) throw failure
    } finally {
      window.clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
    }
  }
}

async function synthesize(voice: CloudVoiceConfig, text: string, percent: number, signal: AbortSignal) {
  const first = activeEngine
  try {
    return await downloadClip(first, synthesisUrl(first, voice, text, percent), signal, autoSwitch)
  } catch (error) {
    if (!autoSwitch || signal.aborted || !(error instanceof SpeechError)) throw error
    const next = first === 'dui' ? 'microsoft' : 'dui'
    const clip = await downloadClip(next, synthesisUrl(next, voice, text, percent), signal, false)
    // 本次连读沿用成功的备用服务，避免每段都重试故障线路。停止后恢复原偏好。
    if (!signal.aborted) activeEngine = next
    return clip
  }
}

function clipFor({ text, sid }: Sentence, rate: number) {
  const voices = getCloudVoices()
  const voice = voices.find(v => v.sid === sid) || voices.find(v => v.sid === getCloudDefaultSid()) || voices[0]
  const percent = rateToPercent(rate)
  const key = preferred + '|' + voice.id + '|' + percent + '|' + text
  const hit = cache.get(key)
  if (hit && hit.engine !== activeEngine) dropClip(key)
  else if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return { key, result: Promise.resolve(hit) }
  }
  const running = pending.get(key)
  if (running) return { key, result: running.result }

  const controller = new AbortController()
  const signal = controller.signal
  const result = synthesize(voice, text, percent, signal)
    .then(clip => {
      if (signal.aborted) throw new Error('abort')
      cache.set(key, clip)
      const first = cache.keys().next()
      if (cache.size > MAX_CLIPS && !first.done) dropClip(first.value)
      return clip
    }).finally(() => {
      if (pending.get(key)?.controller === controller) {
        pending.delete(key)
        fillLookahead()
      }
    })
  pending.set(key, { controller, result })
  return { key, result }
}

function cancelRequests() {
  lookahead = undefined
  for (const request of pending.values()) request.controller.abort()
  pending.clear()
}

export function stopSpeech(clearCache = false) {
  generation++
  activeEngine = preferred
  stopOutput()
  cancelRequests()
  if (clearCache) for (const key of cache.keys()) dropClip(key)
}

// 只保留最新的预取窗口。即使下章正文到达时下载槽已满，也会在请求结束时补位。
function fillLookahead() {
  // 串行预取可避免思必驰限流和多个预取同时触发切换。
  const limit = autoSwitch || preferred === 'dui' ? 1 : 2
  while (lookahead?.items.length && pending.size < limit) {
    const item = lookahead.items.shift()!
    void clipFor(item, lookahead.rate).result.catch(() => {})
  }
}

export function prefetchSpeech(items: Sentence[], rate: number) {
  if (!getAppConfig().cloudTts.enabled) return
  lookahead = { items: items.slice(), rate }
  fillLookahead()
}

export async function speakBatch(item: Sentence, rate: number, cues: string[], onPlaying: (engine: SpeechEngine, durationMs?: number) => void, onCue: (index: number) => void): Promise<PlaybackResult> {
  const token = generation
  const cancelled = { ok: false, error: 'cancelled' } as const
  const config = getAppConfig().cloudTts
  if (!config.enabled || !config.voices.length) return { ok: false, error: 'service' }
  const { key, result: download } = clipFor(item, rate)
  let clip: SpeechClip
  try {
    clip = await download
  } catch (error) {
    if (token !== generation) return cancelled
    return { ok: false, error: error instanceof SpeechError ? error.reason : 'network' }
  }
  if (token !== generation) return cancelled
  let timer: number | undefined
  let active = true
  // 解码分析与播放并行。高亮只更新显示和暂停位置，前进到下一段仍须播放器确认结束。
  const offsets = speechOffsets(clip.bytes, cues, rate)
  try {
    const result = await playClip(clip, durationMs => {
      const started = performance.now()
      onPlaying(clip.engine, durationMs)
      if (cues.length < 2) return
      void offsets.then(times => {
        let i = 1
        function advance() {
          if (!active || token !== generation) return
          const elapsed = performance.now() - started
          const before = i
          while (i < times.length && times[i] <= elapsed) i++
          if (i > before) onCue(i - 1)
          if (i < times.length) timer = window.setTimeout(advance, Math.ceil(times[i] - elapsed))
        }
        advance()
      }).catch(() => {})
    })
    if (token !== generation) return cancelled
    if (!result.ok && result.error !== 'cancelled' && result.error !== 'interrupted') dropClip(key)
    return result
  } catch {
    if (token !== generation) return cancelled
    dropClip(key)
    return { ok: false, error: 'audio' }
  } finally {
    active = false
    window.clearTimeout(timer)
  }
}
