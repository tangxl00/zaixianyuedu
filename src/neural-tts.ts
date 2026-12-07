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
  engine: 'kokoro-multi-lang-v1_1-int8',
  error: ''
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

/** 监听原生进度事件（下载/合成/播放状态）。 */
let listenerBound = false
export async function bindNeuralEvents(): Promise<void> {
  if (listenerBound) return
  listenerBound = true
  try {
    await NeuralTts.addListener('onProgress', (s) => publish({ ...cachedStatus, ...s }))
  } catch {
    /* 插件未就绪时静默 */
  }
}

/** 确认插件可用并拉取当前状态。 */
export async function checkNeuralTts(): Promise<NeuralTtsStatus> {
  await bindNeuralEvents()
  try {
    const s = await NeuralTts.status()
    publish({ ...cachedStatus, ...s, available: true })
  } catch (e) {
    publish({ ...cachedStatus, available: false, error: String(e) })
  }
  return cachedStatus
}

/** 触发模型下载/加载。modelUrl 为空时原生层使用内置默认地址。 */
export async function prepareNeuralTts(modelUrl?: string, force = false): Promise<PrepareResult> {
  await bindNeuralEvents()
  try {
    return await NeuralTts.prepare({ modelUrl, force })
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
    return await NeuralTts.speak({ text, sid, speed, requestId })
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
