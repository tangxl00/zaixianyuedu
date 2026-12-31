// 合成服务只返回一段 MP3，没有逐句时间戳。高亮时间仅用于显示，不控制播放或换句。
function estimateMs(text: string): number {
  let ms = 0
  for (const ch of text) {
    if (/[。！？!?；;…]/.test(ch)) ms += 480
    else if (/[，,、：:]/.test(ch)) ms += 240
    else if (/[A-Za-z]/.test(ch)) ms += 70
    else if (!/[\s"“”‘’「」『』']/.test(ch)) ms += 190
  }
  return Math.max(180, ms)
}

export const idleProgress = { durationMs: 0, positionMs: 0, advancing: false }

// 尚未合成的内容按字数、标点和倍速估算。已起播的每批以播放器实际时长为准，
// 系统在两次回调之间自行推进；不靠网页定时器计秒，也不把网络等待计入朗读。
export function chapterClock(queue: readonly { text: string }[], rate: number) {
  const speed = Number.isFinite(rate) && rate > 0 ? rate : 1
  const estimates = [0]
  for (const cue of queue) estimates.push(estimates[estimates.length - 1] + estimateMs(cue.text) / speed)
  const total = estimates[queue.length]
  const measured: number[] = []
  let durationMs = Math.round(total)
  let positionMs = 0
  let limit = 0
  let startedAt: number | undefined
  const snapshot = () => ({ durationMs, positionMs, advancing: startedAt !== undefined })
  return {
    wait(at: number) {
      startedAt = undefined
      positionMs = measured[at] ?? Math.round(estimates[at])
      return snapshot()
    },
    play(start: number, end: number, clipMs?: number) {
      const estimate = estimates[end] - estimates[start]
      const length = clipMs && Number.isFinite(clipMs) && clipMs > 0 ? Math.round(clipMs) : Math.round(estimate)
      positionMs = measured[start] ?? Math.round(estimates[start])
      limit = positionMs + length
      durationMs = limit + Math.round(total - estimates[end])
      // 暂停后从当前句重播时也有章内起点，不必重新累加前面的章节内容。
      for (let i = start; i <= end; i++) {
        measured[i] = positionMs + Math.round(length * (estimates[i] - estimates[start]) / estimate)
      }
      startedAt = performance.now()
      return snapshot()
    },
    pause() {
      if (startedAt !== undefined) {
        positionMs = Math.min(limit, positionMs + Math.max(0, Math.round(performance.now() - startedAt)))
        startedAt = undefined
      }
      return snapshot()
    }
  }
}

// 只分析短片段，复用离线解码器，不创建或激活音频输出。超时后不积压新的解码任务。
let decoder: OfflineAudioContext | undefined
let decoding = false
async function decode(bytes: Uint8Array): Promise<AudioBuffer | null> {
  if (decoding || !bytes.length || bytes.length > 768 * 1024) return null
  const Context = globalThis.OfflineAudioContext ||
    (globalThis as typeof globalThis & { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext
  if (!Context) return null
  decoder ||= new Context(1, 1, 16000)
  // decodeAudioData 会转移 ArrayBuffer 的所有权，切勿将播放缓存直接交给它。
  const input = new Uint8Array(bytes).buffer
  const context = decoder
  decoding = true
  const decoded = new Promise<AudioBuffer>((resolve, reject) => {
    // 兼容仅接受回调的旧版 WebKit。
    context.decodeAudioData(input, resolve, reject)?.then(resolve, reject)
  }).finally(() => { decoding = false })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      decoded,
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 150) })
    ])
  } finally {
    clearTimeout(timer)
  }
}

// 每 10ms 计算一次均方振幅，忽略首尾静音和极短间隙。
function pauses(audio: AudioBuffer) {
  const samples = audio.getChannelData(0)
  const step = Math.max(1, Math.round(audio.sampleRate / 100))
  const energy = new Float32Array(Math.floor(samples.length / step))
  let peak = 0
  for (let i = 0; i < energy.length; i++) {
    let sum = 0
    const end = (i + 1) * step
    for (let j = i * step; j < end; j++) sum += samples[j] * samples[j]
    energy[i] = sum
    peak = Math.max(peak, sum)
  }
  const gaps: { at: number; length: number }[] = []
  const ms = step * 1000 / audio.sampleRate
  let start = 0
  for (let i = 0; i < energy.length; i++) {
    if (energy[i] <= peak * 0.02 ** 2) continue
    const length = (i - start) * ms
    if (start > 0 && length >= 80) gaps.push({ at: start * ms + length * 0.6, length })
    start = i + 1
  }
  return gaps
}

/** 返回相对于本段实际起播时刻的毫秒偏移。无法解码时仍可按文字长度、停顿和倍速高亮。 */
export async function speechOffsets(bytes: Uint8Array, texts: readonly string[], rate: number): Promise<number[]> {
  if (texts.length < 2) return texts.length ? [0] : []
  let total = 0
  const starts = texts.map(text => {
    const at = total
    total += estimateMs(text)
    return at
  })
  try {
    const audio = await decode(bytes)
    if (audio && audio.duration > 0 && audio.duration <= 60 && audio.length <= 1_000_000) {
      const gaps = pauses(audio)
      // 云端已经应用倍速，不再缩放音频时长。各边界的搜索区间互不重叠，避免重复匹配。
      const scale = audio.duration * 1000 / total
      return starts.map((start, i) => {
        if (!i) return 0
        const target = start * scale
        const before = start - starts[i - 1]
        const after = (starts[i + 1] ?? total) - start
        const radius = Math.min(1200, Math.min(before, after) * scale * 0.45)
        let best = target
        let cost = Infinity
        for (const gap of gaps) {
          const distance = Math.abs(target - gap.at)
          if (distance > radius) continue
          const score = distance - Math.min(gap.length, 700) * 0.8
          if (score < cost) { cost = score; best = gap.at }
        }
        return Math.round(best)
      })
    }
  } catch { /* 解码失败只降低高亮精度，不中断朗读 */ }
  const speed = Number.isFinite(rate) && rate > 0 ? rate : 1
  return starts.map(at => Math.round(at / speed))
}
