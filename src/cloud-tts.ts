import { getAppConfig } from './app-config'
import { cloudTtsUrl } from './config'
import {
  playClip, stopOutput,
  type AudioClip, type OnPlaying, type PlaybackResult
} from './reader/AudioOutput'

export { unlockAudioAutoplay } from './reader/AudioOutput'

export const getCloudVoices = () => getAppConfig().cloudTts.voices
export const getCloudDefaultSid = () => getAppConfig().cloudTts.defaultVoice

function voiceId(sid: number): string {
  const c = getAppConfig().cloudTts
  const voice = c.voices.find(v => v.sid === sid) || c.voices.find(v => v.sid === c.defaultVoice) || c.voices[0]
  return voice?.id || 'zh-CN-XiaoxiaoNeural'
}

function rateToPercent(rate: number): number {
  if (!Number.isFinite(rate)) return 0
  return Math.max(-90, Math.min(200, Math.round((rate - 1) * 100)))
}

type Sentence = { text: string; sid: number }
const cache = new Map<string, AudioClip>()
const pending = new Map<string, { controller: AbortController; result: Promise<AudioClip> }>()
const MAX_CLIPS = 24
const MAX_BYTES = 2 * 1024 * 1024
const FETCH_MS = 10000
let generation = 0

function dropClip(key: string) {
  const clip = cache.get(key)
  if (clip?.url) URL.revokeObjectURL(clip.url)
  cache.delete(key)
}

async function fetchClip(text: string, voice: string, rate: number, signal: AbortSignal): Promise<AudioClip> {
  const response = await fetch(cloudTtsUrl(text, voice, rate), { cache: 'no-store', signal })
  if (!response.ok || /json|text\//i.test(response.headers.get('content-type') || '')) throw new Error('response')
  const bytes = new Uint8Array(await response.arrayBuffer())
  const id3 = bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33
  const frame = bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0
  if (bytes.length < 100 || bytes.length > MAX_BYTES || !(id3 || frame)) throw new Error('format')
  return { bytes }
}

function clipFor({ text, sid }: Sentence, rate: number) {
  const voice = voiceId(sid)
  const percent = rateToPercent(rate)
  const key = voice + '|' + percent + '|' + text
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return { key, result: Promise.resolve(hit) }
  }
  const running = pending.get(key)
  if (running) return { key, result: running.result }

  const controller = new AbortController()
  const signal = controller.signal
  // 一些原生网络桥不会立刻中断请求。超时后释放朗读队列，忽略迟到的响应。
  const cancelled = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('abort')), { once: true })
  })
  const timer = window.setTimeout(() => controller.abort(), FETCH_MS)
  const result = Promise.race([fetchClip(text, voice, percent, signal), cancelled])
    .then(clip => {
      if (signal.aborted) throw new Error('abort')
      cache.set(key, clip)
      const first = cache.keys().next()
      if (cache.size > MAX_CLIPS && !first.done) dropClip(first.value)
      return clip
    }).finally(() => {
      window.clearTimeout(timer)
      if (pending.get(key)?.controller === controller) pending.delete(key)
    })
  pending.set(key, { controller, result })
  return { key, result }
}

function cancelRequests() {
  for (const request of pending.values()) request.controller.abort()
  pending.clear()
}

export function stopSpeech(clearCache = false) {
  generation++
  stopOutput()
  cancelRequests()
  if (clearCache) for (const key of cache.keys()) dropClip(key)
}

// 只在当前句已发声后预取，预取失败留到实际播放时再试。
export function prefetchSpeech(item: Sentence, rate: number) {
  if (pending.size >= 2 || !getAppConfig().cloudTts.enabled) return
  void clipFor(item, rate).result.catch(() => {})
}

export async function speakSentence(item: Sentence, rate: number, onPlaying: OnPlaying): Promise<PlaybackResult> {
  const token = generation
  const cancelled = { ok: false, error: 'cancelled' } as const
  const config = getAppConfig().cloudTts
  if (!config.enabled || !config.voices.length) return { ok: false, error: 'network' }
  const { key, result: download } = clipFor(item, rate)
  let clip: AudioClip
  try {
    clip = await download
  } catch (error) {
    if (token !== generation) return cancelled
    const reason = error instanceof Error ? error.message : ''
    return { ok: false, error: reason === 'abort' ? 'timeout' : reason === 'format' ? 'audio' : 'network' }
  }
  if (token !== generation) return cancelled
  try {
    const result = await playClip(clip, onPlaying)
    if (token !== generation) return cancelled
    if (!result.ok && result.error !== 'cancelled' && result.error !== 'interrupted') dropClip(key)
    return result
  } catch {
    if (token !== generation) return cancelled
    dropClip(key)
    return { ok: false, error: 'audio' }
  }
}
