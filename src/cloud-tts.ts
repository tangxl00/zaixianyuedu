// 云端神经语音（Edge TTS）：中转合成 MP3，App 预取后本地播放。
// 音质接近番茄小说，且免费无需密钥；服务异常/无网时由 Reader 自动回退端侧 sherpa-onnx。
import { getAppConfig, type CloudTtsConfig, type CloudVoiceConfig } from './app-config'
import { cloudTtsUrl } from './config'

export type TtsEngine = 'cloud' | 'local'
export interface CloudSpeakResult {
  ok: boolean
  durationMs?: number
  error?: string
}

const ENGINE_KEY = 'zyyue.ttsEngine.v1'
const MAX_CACHE = 120
const FAILURE_LIMIT = 4

// key -> blob URL。预合成的音频常驻内存，播放时零网络往返。
const audioCache = new Map<string, string>()
const pending = new Map<string, Promise<string>>()
let currentAudio: HTMLAudioElement | null = null
let currentToken = 0
let consecutiveFailures = 0
let audioUnlocked = false

/** 在用户点击的同步栈内播放极短静音，解锁 WebView 对后续异步音频的自动播放限制。 */
export function unlockAudioAutoplay(): void {
  if (audioUnlocked) return
  audioUnlocked = true
  try {
    const silent = new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=')
    void silent.play().catch(() => { /* 解锁失败不阻断朗读 */ })
  } catch { /* ignore */ }
}

export function getCloudTtsConfig(): CloudTtsConfig {
  return getAppConfig().cloudTts
}

/** 用户显式选择优先；否则跟随云端下发的 byDefault（当前默认云端）。 */
export function getPreferredEngine(): TtsEngine {
  try {
    const v = localStorage.getItem(ENGINE_KEY)
    if (v === 'cloud' || v === 'local') return v
  } catch { /* ignore */ }
  const c = getCloudTtsConfig()
  return c.enabled && c.byDefault ? 'cloud' : 'local'
}

export function setPreferredEngine(engine: TtsEngine): void {
  try { localStorage.setItem(ENGINE_KEY, engine) } catch { /* ignore */ }
}

/** 连续失败时临时熔断云端，避免每句都等待 502；成功一次即恢复。 */
export function cloudAvailable(): boolean {
  const c = getCloudTtsConfig()
  return !!(c && c.enabled && c.voices.length && consecutiveFailures < FAILURE_LIMIT)
}

export function getCloudVoices(): CloudVoiceConfig[] {
  return getCloudTtsConfig().voices
}

export function getCloudDefaultSid(): number {
  return getCloudTtsConfig().defaultVoice
}

/** sid -> 微软音色 id；云端音色表热更后自动生效。 */
export function cloudVoiceIdOf(sid: number): string {
  const c = getCloudTtsConfig()
  const v = c.voices.find(x => x.sid === sid) || c.voices.find(x => x.sid === c.defaultVoice) || c.voices[0]
  return v ? v.id : 'zh-CN-XiaoxiaoNeural'
}

/** 倍速（1.0 = 原速）换算为 Edge TTS 的百分比参数。 */
export function rateToPercent(rate: number): number {
  if (!Number.isFinite(rate)) return 0
  return Math.max(-90, Math.min(200, Math.round((rate - 1) * 100)))
}

function revokeLater(url: string): void {
  // LRU 淘汰时若该 URL 正在播放，延迟回收避免中断音频。
  window.setTimeout(() => {
    try { URL.revokeObjectURL(url) } catch { /* ignore */ }
  }, 10000)
}

/** 合成并缓存音频，返回可播放的 blob URL。重复 key 复用同一请求。 */
export async function synthCloud(
  text: string,
  voiceId: string,
  ratePct: number,
  key: string
): Promise<string> {
  const hit = audioCache.get(key)
  if (hit) { audioCache.delete(key); audioCache.set(key, hit); return hit }
  const running = pending.get(key)
  if (running) return running

  const task = (async () => {
    const resp = await fetch(cloudTtsUrl(text, voiceId, ratePct), { cache: 'force-cache' })
    if (!resp.ok) {
      let detail = ''
      try { detail = String((await resp.json() as { error?: string }).error || '') } catch { /* ignore */ }
      throw new Error(detail || ('HTTP ' + resp.status))
    }
    const type = resp.headers.get('content-type') || ''
    if (/application\/json|text\//i.test(type)) {
      let detail = ''
      try { detail = String((await resp.json() as { error?: string }).error || '') } catch { /* ignore */ }
      throw new Error(detail || 'tts response is not audio')
    }
    let url: string
    try {
      const buf = await resp.arrayBuffer()
      if (buf.byteLength < 100) throw new Error('empty audio')
      url = URL.createObjectURL(new Blob([buf], { type: 'audio/mpeg' }))
    } catch {
      // CapacitorHttp 在部分原生层对 arrayBuffer() 支持不完整：
      // 退化为直接播放远端 URL（中转返回 immutable 缓存头，二次命中仍为毫秒级）。
      url = cloudTtsUrl(text, voiceId, ratePct)
    }
    audioCache.set(key, url)
    if (audioCache.size > MAX_CACHE) {
      const oldest = audioCache.keys().next().value
      if (oldest) {
        const oldUrl = audioCache.get(oldest)
        audioCache.delete(oldest)
        if (oldUrl && oldUrl.startsWith('blob:')) revokeLater(oldUrl)
      }
    }
    consecutiveFailures = 0
    return url
  })()

  pending.set(key, task)
  try {
    return await task
  } catch (e) {
    consecutiveFailures++
    throw e
  } finally {
    pending.delete(key)
  }
}

/** 播放指定音频；token 失效时立即中断，避免翻章后旧音频继续响。 */
function playUrl(url: string, token: number): Promise<CloudSpeakResult> {
  return new Promise(resolve => {
    if (token !== currentToken) { resolve({ ok: false, error: 'cancelled' }); return }
    if (currentAudio) {
      try { currentAudio.pause(); currentAudio.src = '' } catch { /* ignore */ }
      currentAudio = null
    }
    const audio = new Audio()
    audio.preload = 'auto'
    currentAudio = audio
    const t0 = Date.now()
    let done = false
    const finish = (ok: boolean, error?: string) => {
      if (done) return
      done = true
      audio.onended = null
      audio.onerror = null
      if (currentAudio === audio) currentAudio = null
      resolve({ ok, error, durationMs: Date.now() - t0 })
    }
    audio.onended = () => finish(true)
    audio.onerror = () => finish(false, '云端音频播放失败')
    audio.src = url
    audio.play().catch(e => finish(false, String((e as Error)?.message || e)))
  })
}

/** 合成并播放一句。预取命中时 synthCloud 立即返回，句间隔只剩播放器切换耗时。 */
export async function speakCloud(
  text: string,
  sid: number,
  ratePct: number,
  key: string,
  token: number
): Promise<CloudSpeakResult> {
  try {
    const url = await synthCloud(text, cloudVoiceIdOf(sid), ratePct, key)
    if (token !== currentToken) return { ok: false, error: 'cancelled' }
    return await playUrl(url, token)
  } catch (e) {
    return { ok: false, error: String((e as Error)?.message || e) }
  }
}

/** 后台预取下一句；失败静默，播放时会自动现场合成或回退端侧。 */
export function prefetchCloud(text: string, sid: number, ratePct: number, key: string): void {
  if (!cloudAvailable()) return
  void synthCloud(text, cloudVoiceIdOf(sid), ratePct, key).catch(() => { /* 静默 */ })
}

/** 停止播放并令所有在途请求失效；不清理音频缓存，便于续播命中。 */
export function stopCloud(): void {
  currentToken++
  if (currentAudio) {
    try { currentAudio.pause(); currentAudio.src = '' } catch { /* ignore */ }
    currentAudio = null
  }
}

/**
 * 把 Reader 侧的朗读 token 同步给云端模块。
 * Reader.startTts 每次递增 ttsTokenRef 后必须调用，否则云端 token 停留在初始值 0，
 * speakCloud 的 token 校验会把每个正常句子误判为 cancelled（v2.0.3 的实际故障）。
 */
export function syncCloudToken(token: number): void {
  currentToken = token
}
