import { readerStorage as localStorage } from './account/storage'
// 端侧神经 TTS 桥接层（仅 Kokoro 神经引擎，无系统 TTS 兜底、无音效预设）。
//  natives: NeuralTtsPlugin (Android Kotlin / iOS Swift)，经 Capacitor 插件注册。
// 模型由原生层运行时下载到 App 沙盒并缓存，Web 层只发文本与音色 sid。
import { registerPlugin } from '@capacitor/core'
import { getAppConfig, type NeuralVoiceConfig } from './app-config'

export type NeuralVoice = NeuralVoiceConfig

export interface NeuralTtsStatus {
  available: boolean
  modelReady: boolean
  downloading: boolean
  progress: number
  speaking: boolean
  engine: string
  modelUrl?: string
  error: string
  // 真机诊断：最近一段的合成/播放状态，用于定位"读一段就停"。
  diagSeg?: number
  diagChars?: number
  diagGenMs?: number
  diagPlayMs?: number
  diagResult?: string
}

type SpeakResult = { ok: boolean; durationMs?: number; error?: string; prefetched?: boolean }
type PrepareResult = { ok: boolean; error?: string }
type ProgressListener = (s: NeuralTtsStatus) => void

interface NeuralTtsPluginDef {
  prepare(options: { modelUrl?: string; force?: boolean }): Promise<PrepareResult>
  speak(options: {
    text: string
    sid: number
    speed: number
    requestId: number
  }): Promise<SpeakResult>
  /** 预合成：只合成不播放，结果按 key 缓存。 */
  synth(options: { text: string; sid: number; speed: number; key: string }): Promise<{ ok: boolean; error?: string }>
  /** 播放预合成结果：命中缓存直接播，未命中时现场合成。 */
  play(options: {
    key: string
    text: string
    sid: number
    speed: number
    requestId: number
  }): Promise<SpeakResult>
  stop(): Promise<void>
  status(): Promise<NeuralTtsStatus>
  addListener(eventName: 'onProgress', listener: ProgressListener): Promise<{ remove: () => void }>
  removeAllListeners(): Promise<void>
}

const NeuralTts = registerPlugin<NeuralTtsPluginDef>('NeuralTts')

/** 音色清单来自云端 app-config（按当前模型），可热更。 */
export function getNeuralVoices(): NeuralVoice[] {
  const cfg = getAppConfig()
  const m = cfg.ttsModels.find(x => x.id === getSelectedModelId())
  return m ? m.voices : cfg.ttsVoices
}

/** 默认音色 sid：优先取当前模型默认值。 */
export function getDefaultVoiceSid(): number {
  const cfg = getAppConfig()
  const m = cfg.ttsModels.find(x => x.id === getSelectedModelId())
  return m ? m.defaultVoice : cfg.ttsDefaultVoice
}

const MODEL_KEY = 'zyyue.ttsModel.v1'

/** 用户选中的模型 id（本地持久化，云端给出可选列表与默认值）。 */
export function getSelectedModelId(): string {
  try {
    const saved = localStorage.getItem(MODEL_KEY)
    const cfg = getAppConfig()
    if (saved && cfg.ttsModels.some(m => m.id === saved)) return saved
  } catch { /* ignore */ }
  const cfg = getAppConfig()
  return cfg.ttsModels.some(m => m.id === cfg.ttsDefaultModel) ? cfg.ttsDefaultModel : (cfg.ttsModels[0]?.id || 'kokoro')
}

export function setSelectedModelId(id: string): void {
  try { localStorage.setItem(MODEL_KEY, id) } catch { /* ignore */ }
}

/** 模型下载地址：优先取选中模型，云端未配置多模型时回退单地址。 */
export function getModelUrl(): string {
  const cfg = getAppConfig()
  const m = cfg.ttsModels.find(x => x.id === getSelectedModelId())
  return m ? m.url : cfg.ttsModelUrl
}

let cachedStatus: NeuralTtsStatus = {
  available: false,
  modelReady: false,
  downloading: false,
  progress: 0,
  speaking: false,
  engine: 'kokoro-multi-lang-v1_1',
  error: '',
  diagSeg: 0,
  diagChars: 0,
  diagGenMs: 0,
  diagPlayMs: 0,
  diagResult: ''
}

export function getNeuralStatus(): NeuralTtsStatus {
  return cachedStatus
}

export function subscribeNeuralStatus(listener: () => void): () => void {
  window.addEventListener('zyyue-neural-tts', listener)
  return () => window.removeEventListener('zyyue-neural-tts', listener)
}

function publish(s: NeuralTtsStatus): void {
  cachedStatus = s
  window.dispatchEvent(new Event('zyyue-neural-tts'))
}

/** 给原生桥调用加超时：插件未加载/原生方法未返回时不能让整条朗读链路永久挂起。 */
function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    p,
    new Promise<T>(resolve => { window.setTimeout(() => resolve(fallback), ms) })
  ])
}

/** 监听原生进度事件（下载/合成/播放状态）。 */
let listenerBound = false
export function bindNeuralEvents(): void {
  if (listenerBound) return
  listenerBound = true
  // 关键：不要在启动链路里 await 监听注册。原生侧未就绪时 addListener 可能长期不返回，
  // 曾导致 checkNeuralTts() 永久挂起、点朗读后按钮/提示/声音全部无反应。
  void withTimeout(
    NeuralTts.addListener('onProgress', (s) => publish({ ...cachedStatus, ...s })),
    3000,
    undefined
  ).catch(() => { /* 插件未就绪时静默 */ })
}

/** 确认插件可用并拉取当前状态。 */
export async function checkNeuralTts(): Promise<NeuralTtsStatus> {
  bindNeuralEvents()
  try {
    const s = await withTimeout(NeuralTts.status(), 4000, null)
    if (s) publish({ ...cachedStatus, ...s, available: true })
    else publish({ ...cachedStatus, available: false, error: '语音引擎响应超时' })
  } catch (e) {
    publish({ ...cachedStatus, available: false, error: String(e) })
  }
  return cachedStatus
}

/** 触发模型下载/加载。modelUrl 为空时原生层使用内置默认地址。 */
export async function prepareNeuralTts(modelUrl?: string, force = false): Promise<PrepareResult> {
  bindNeuralEvents()
  try {
    // 下载 147MB 模型在慢网下可能耗时数分钟，这里给足上限，仅防"永不返回"。
    return await withTimeout(NeuralTts.prepare({ modelUrl, force }), 600000, { ok: false, error: '模型准备超时，请重试' })
  } catch (e) {
    const msg = String(e)
    publish({ ...cachedStatus, error: msg })
    return { ok: false, error: msg }
  }
}

/** 合成并播放一段文本，返回 Promise 在播放结束后 resolve。 */
export async function speakNeural(
  text: string,
  sid: number,
  speed: number,
  requestId: number
): Promise<SpeakResult> {
  try {
    // 单次合成+播放上限 300 秒：float32 非量化模型（音质更好）合成约为 int8 的 2-3 倍，
    // 慢设备上单句 120 字可能接近 100 秒；留足余量避免误杀正常段落。
    // 超时后 Web 层跳过该句继续，不会终止整章。
    return await withTimeout(
      NeuralTts.speak({ text, sid, speed, requestId }),
      300000,
      { ok: false, error: '本句朗读超时，已跳过' }
    )
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}

/** 停止当前播放（原生层会以 requestId 失效中断回调）。 */
export async function stopNeuralTts(): Promise<void> {
  try {
    await NeuralTts.stop()
  } catch {
    /* ignore */
  }
  publish({ ...cachedStatus, speaking: false })
}

/** 预合成一段文本（不播放）。key 需与后续 playNeural 的 key 一致。
 *  失败静默：play 时未命中会现场合成，不影响朗读连续性。 */
export async function synthNeural(
  text: string,
  sid: number,
  speed: number,
  key: string
): Promise<boolean> {
  try {
    const r = await withTimeout(
      NeuralTts.synth({ text, sid, speed, key }),
      300000,
      { ok: false }
    )
    return !!r.ok
  } catch {
    return false
  }
}

/** 播放预合成结果：命中缓存直接播，段间只剩毫秒级切换。 */
export async function playNeural(
  text: string,
  sid: number,
  speed: number,
  requestId: number,
  key: string
): Promise<SpeakResult> {
  try {
    return await withTimeout(
      NeuralTts.play({ key, text, sid, speed, requestId }),
      300000,
      { ok: false, error: '本句朗读超时，已跳过' }
    )
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}
