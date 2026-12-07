// 云端应用配置（与书源热更同一条中转链路）。
// 数据层参数（发现分类、情绪标签、公告、TTS 默认倍速、笔记字数上限、功能开关）
// 走云端下发，改配置无需发版；UI/交互等代码层功能仍走客户端发版。
import { useSyncExternalStore } from 'react'
import { RELAY_BASE, RELAY_CODE } from './config'

export interface AppCategory { name: string; url: string }
export interface MoodTag { name: string; q: string }
// 端侧神经 TTS 音色（sid 对应 Kokoro v1_1 voices.bin 顺序）。走云端下发，改音色无需发版。
export interface NeuralVoiceConfig { sid: number; label: string; gender: 'female' | 'male' }
export interface AppFeatures {
  showMoodTags: boolean
  tts: boolean
  notes: boolean
  sync: boolean
  stats: boolean
}

export interface AppConfig {
  version: string
  announcement: string
  categories: AppCategory[]
  moodTags: MoodTag[]
  ttsDefaultRate: number
  ttsVoices: NeuralVoiceConfig[]
  ttsDefaultVoice: number
  ttsModelUrl: string
  noteMaxChars: number
  features: AppFeatures
}

// 内置默认值：云端不可达或首次启动未拉取时的兜底，与云端初始配置保持一致。
export const DEFAULT_APP_CONFIG: AppConfig = {
  version: 'builtin',
  announcement: '',
  categories: [
    { name: '玄幻', url: '/xuanhuan/' },
    { name: '仙侠', url: '/xianxia/' },
    { name: '都市', url: '/dushi/' },
    { name: '历史', url: '/lishi/' },
    { name: '军事', url: '/junshi/' },
    { name: '科幻', url: '/kehuan/' },
    { name: '言情', url: '/yanqing/' }
  ],
  moodTags: [
    { name: '解压爽看', q: '爽文' },
    { name: '治愈系', q: '治愈' },
    { name: '烧脑推理', q: '推理' },
    { name: '甜宠', q: '甜宠' },
    { name: '重生逆袭', q: '重生' },
    { name: '无限流', q: '无限流' }
  ],
  ttsDefaultRate: 1,
  // Kokoro v1_1 中文音色：zf_* = sid 3-57（女），zm_* = sid 58-102（男）。
  ttsVoices: [
    { sid: 8, label: '晓晓 · 温柔女声', gender: 'female' },
    { sid: 35, label: '晓云 · 清亮女声', gender: 'female' },
    { sid: 47, label: '知性女声', gender: 'female' },
    { sid: 58, label: '云健 · 沉稳男声', gender: 'male' },
    { sid: 75, label: '云扬 · 活力男声', gender: 'male' },
    { sid: 93, label: '旁白男声', gender: 'male' }
  ],
  ttsDefaultVoice: 8,
  ttsModelUrl: 'https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2',
  noteMaxChars: 500,
  features: { showMoodTags: true, tts: true, notes: true, sync: true, stats: true }
}

const CONFIG_URL = RELAY_BASE + '/api/app-config?sharecode=' + encodeURIComponent(RELAY_CODE)
const CACHE_KEY = 'zyyue.appconfig.v1'
const EVENT = 'zyyue-app-config'
const CHECK_INTERVAL = 60_000

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function strArray(raw: unknown, fallback: { name: string; url?: string; q?: string }[]): AppCategory[] | MoodTag[] {
  if (!Array.isArray(raw)) return fallback as AppCategory[]
  const list = raw.filter(isObj).filter(x => typeof x.name === 'string' && typeof (x.url ?? x.q) === 'string')
  if (!list.length) return fallback as AppCategory[]
  // 用调用方字段类型区分：带 url 的是分类，带 q 的是情绪标签。
  return list.map(x => ('url' in x
    ? { name: String(x.name), url: String(x.url) }
    : { name: String(x.name), q: String(x.q) })) as AppCategory[] | MoodTag[]
}

function normalizeVoices(raw: unknown): NeuralVoiceConfig[] {
  if (!Array.isArray(raw)) return DEFAULT_APP_CONFIG.ttsVoices
  const list = raw.filter(isObj)
    .filter(x => Number.isInteger(x.sid) && (x.sid as number) >= 0 && (x.sid as number) <= 102 && typeof x.label === 'string')
    .map(x => ({
      sid: x.sid as number,
      label: String(x.label).slice(0, 24),
      gender: (x.gender === 'male' ? 'male' : 'female') as 'female' | 'male'
    }))
  return list.length ? list : DEFAULT_APP_CONFIG.ttsVoices
}

// 逐字段校验并回落默认值，避免云端配置写错导致整包不可用。
export function normalizeAppConfig(raw: unknown): AppConfig {
  if (!isObj(raw)) return { ...DEFAULT_APP_CONFIG }
  const f = isObj(raw.features) ? raw.features : {}
  const bool = (v: unknown, d: boolean) => typeof v === 'boolean' ? v : d
  const num = (v: unknown, d: number) => typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : d
  return {
    version: typeof raw.version === 'string' ? raw.version : 'unknown',
    announcement: typeof raw.announcement === 'string' ? raw.announcement.slice(0, 500) : '',
    categories: strArray(raw.categories, DEFAULT_APP_CONFIG.categories) as AppCategory[],
    moodTags: strArray(raw.moodTags, DEFAULT_APP_CONFIG.moodTags) as MoodTag[],
    ttsDefaultRate: Math.min(3, Math.max(0.5, num(raw.ttsDefaultRate, DEFAULT_APP_CONFIG.ttsDefaultRate))),
    ttsVoices: normalizeVoices(raw.ttsVoices),
    ttsDefaultVoice: Number.isInteger(raw.ttsDefaultVoice) && (raw.ttsDefaultVoice as number) >= 0 && (raw.ttsDefaultVoice as number) <= 102
      ? raw.ttsDefaultVoice as number : DEFAULT_APP_CONFIG.ttsDefaultVoice,
    ttsModelUrl: typeof raw.ttsModelUrl === 'string' && /^https?:\/\//.test(raw.ttsModelUrl)
      ? raw.ttsModelUrl.slice(0, 500) : DEFAULT_APP_CONFIG.ttsModelUrl,
    noteMaxChars: Math.min(5000, Math.max(100, Math.round(num(raw.noteMaxChars, DEFAULT_APP_CONFIG.noteMaxChars)))),
    features: {
      showMoodTags: bool(f.showMoodTags, true),
      tts: bool(f.tts, true),
      notes: bool(f.notes, true),
      sync: bool(f.sync, true),
      stats: bool(f.stats, true)
    }
  }
}

function loadCache(): AppConfig {
  try {
    const raw = localStorage.getItem(CACHE_KEY)
    if (!raw) return { ...DEFAULT_APP_CONFIG }
    const parsed = JSON.parse(raw) as { config?: unknown }
    return parsed?.config ? normalizeAppConfig(parsed.config) : { ...DEFAULT_APP_CONFIG }
  } catch {
    return { ...DEFAULT_APP_CONFIG }
  }
}

let cached: AppConfig = loadCache()
let lastAttempt = 0
let pending: Promise<AppConfig> | null = null

export function getAppConfig(): AppConfig {
  return cached
}

export function subscribeAppConfig(listener: () => void): () => void {
  window.addEventListener(EVENT, listener)
  return () => window.removeEventListener(EVENT, listener)
}

export function useAppConfig(): AppConfig {
  return useSyncExternalStore(subscribeAppConfig, getAppConfig, getAppConfig)
}

function publish(next: AppConfig): void {
  cached = next
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), config: next }))
  } catch { /* ignore quota */ }
  window.dispatchEvent(new Event(EVENT))
}

/**
 * 拉取云端应用配置。失败时静默保留上一次缓存（首次则内置默认值）。
 * force=true 忽略 60 秒节流，用于「我的」页手动检查。
 */
export async function syncAppConfig(force = false): Promise<AppConfig> {
  const now = Date.now()
  if (!force && pending) return pending
  if (!force && now - lastAttempt < CHECK_INTERVAL) return cached
  lastAttempt = now

  const task = (async () => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)
    try {
      const resp = await fetch(CONFIG_URL, { cache: 'no-store', signal: controller.signal })
      if (!resp.ok) throw new Error('HTTP ' + resp.status)
      const next = normalizeAppConfig(await resp.json())
      if (next.version !== cached.version) publish(next)
      return next
    } catch {
      return cached
    } finally {
      clearTimeout(timer)
      pending = null
    }
  })()
  pending = task
  return task
}
