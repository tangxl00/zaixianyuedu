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
  error: string
  // 真机诊断：最近一段的合成/播放状态，用于定位"读一段就停"。
  diagSeg?: number
  diagChars?: number
  diagGenMs?: number
  diagPlayMs?: number
  diagResult?: string
}

type SpeakResult = { ok: boolean; durationMs?: number; error?: string }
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
  stop(): Promise<void>
  status(): Promise<NeuralTtsStatus>
  addListener(eventName: 'onProgress', listener: ProgressListener): Promise<{ remove: () => void }>
  removeAllListeners(): Promise<void>
}

const NeuralTts = registerPlugin<NeuralTtsPluginDef>('NeuralTts')

/** 音色清单来自云端 app-config（Kokoro v1_1：zf_* sid 3-57 / zm_* sid 58-102），可热更。 */
export function getNeuralVoices(): NeuralVoice[] {
  return getAppConfig().ttsVoices
}

/** 默认音色 sid 来自云端配置。 */
export function getDefaultVoiceSid(): number {
  return getAppConfig().ttsDefaultVoice
}

/** 模型下载地址来自云端配置（可切换 CDN / 镜像，无需发版）。 */
export function getModelUrl(): string {
  return getAppConfig().ttsModelUrl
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
