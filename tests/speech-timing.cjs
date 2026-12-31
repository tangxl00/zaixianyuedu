// node tests/speech-timing.cjs。可选 TEST_TIMING_MP3 指向下方两句示例的本地 MP3。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const texts = ['清晨，阳光照进了屋里。', '窗外的鸟儿叫了几声。']
const source = fs.readFileSync(path.join(__dirname, '../src/reader/SpeechTiming.ts'), 'utf8')
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText
function load(decode, legacy = false) {
  const env = { exports: {}, setTimeout, clearTimeout }
  if (decode) env[legacy ? 'webkitOfflineAudioContext' : 'OfflineAudioContext'] = class {
    decodeAudioData(...args) { return decode(...args) }
  }
  vm.runInNewContext(code, env)
  return async (...args) => Array.from(await env.exports.speechOffsets(...args))
}
function pcm(ms, silences) {
  const samples = new Float32Array(ms * 16).fill(0.12)
  for (const [start, end] of silences) samples.fill(0, start * 16, end * 16)
  return { length: samples.length, duration: ms / 1000, sampleRate: 16000, getChannelData: () => samples }
}
async function test() {
  let now = 1000
  const env = { exports: {}, performance: { now: () => now } }
  vm.runInNewContext(code, env)
  const cues = ['清晨。', '午后。', '夜间。', '傍晚。'].map(text => ({ text }))
  const clock = env.exports.chapterClock(cues, 1)
  const middle = clock.wait(2)
  const fast = env.exports.chapterClock(cues, 2)
  const faster = fast.wait(2)
  assert.equal(middle.positionMs, middle.durationMs / 2, 'start from a page in the middle of a chapter')
  assert.equal(faster.positionMs, faster.durationMs / 2)
  assert.equal(faster.durationMs, middle.durationMs / 2)
  now += 5000
  assert.equal(fast.pause().positionMs, faster.positionMs, 'waiting does not count as speech')
  const playing = fast.play(2, 4, 1800)
  assert.equal(playing.durationMs - playing.positionMs, 1800, 'measured audio already includes speed')
  assert.equal(playing.advancing, true)
  now += 1050
  const paused = fast.pause()
  assert.equal(paused.positionMs, faster.positionMs + 1050)
  assert.equal(paused.advancing, false)
  now += 10000
  assert.equal(fast.pause().positionMs, paused.positionMs)
  assert.equal(fast.wait(3).positionMs, faster.positionMs + 900, 'resume at the current sentence')
  const fallbackClip = fast.play(3, 4, NaN)
  assert.ok(fallbackClip.durationMs > fallbackClip.positionMs)
  now += 5000
  assert.equal(fast.pause().positionMs, fallbackClip.durationMs, 'clamp to the clip end')
  console.log('PASS chapter progress: mid-chapter start, speed, waiting, measured duration, pause and resume')

  const storage = Uint8Array.of(5, 255, 243, 9)
  const bytes = storage.subarray(1, 3)
  const fallback = load()
  assert.deepEqual(await fallback(bytes, [], 1), [])
  assert.deepEqual(await fallback(bytes, ['一句。'], 1), [0])
  const normal = await fallback(bytes, texts, 1)
  assert.equal(normal[0], 0)
  assert.ok(normal[1] > 2000 && normal[1] < 3000)
  assert.equal((await fallback(bytes, texts, 2))[1], Math.round(normal[1] / 2))
  assert.ok((await fallback(bytes, ['清晨阳光照进了屋里。', texts[1]], 1))[1] < normal[1])
  assert.deepEqual(await fallback(bytes, texts, NaN), normal)

  let calls = 0
  const voiced = pcm(4840, [[0, 130], [700, 950], [2200, 2830], [4320, 4840]])
  const analyze = load(async input => {
    calls++
    const copy = structuredClone(input, { transfer: [input] })
    assert.deepEqual([...new Uint8Array(copy)], [255, 243])
    return voiced
  })
  await analyze(bytes, ['一句。'], 1)
  await analyze(new Uint8Array(1024 * 1024), texts, 1)
  assert.equal(calls, 0)
  const offsets = await analyze(bytes, texts, 2)
  assert.equal(offsets[0], 0)
  assert.ok(Math.abs(offsets[1] - 2600) <= 100)
  assert.deepEqual([...storage], [5, 255, 243, 9])
  const continuous = load((_, done) => { done(pcm(6000, [[0, 300], [5500, 6000]])) }, true)
  assert.deepEqual(await continuous(bytes, ['甲。', '乙。', '丙。'], 1.5), [0, 2000, 4000])
  const gaps = load(async () => pcm(6000, [[1650, 2000], [4000, 4500]]))
  const multiple = await gaps(bytes, ['甲。', '乙。', '丙。'], 1)
  assert.ok(multiple[1] > 1650 && multiple[1] < 2000 && multiple[2] > 4000 && multiple[2] < 4500)
  const failed = load(async () => { throw new Error('invalid MP3') })
  assert.deepEqual(await failed(bytes, texts, 1), normal)
  let attempts = 0
  const stalled = load(() => { attempts++; return new Promise(() => {}) })
  assert.deepEqual(await stalled(bytes, texts, 1), normal)
  assert.deepEqual(await stalled(bytes, texts, 1), normal)
  assert.equal(attempts, 1)
  console.log('PASS sentence timings, silent gaps, rates, protected playback bytes, decoder error and timeout')

  if (!process.env.TEST_TIMING_MP3) return
  const browser = await require('playwright').chromium.launch({
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined
  })
  try {
    const page = await browser.newPage({ offline: true })
    await page.addScriptTag({ content: 'window.exports = {};\n' + code })
    const mp3 = fs.readFileSync(process.env.TEST_TIMING_MP3).toString('base64')
    const actual = await page.evaluate(async ({ mp3, texts }) => {
      const audio = Uint8Array.from(atob(mp3), ch => ch.charCodeAt(0))
      return window.exports.speechOffsets(audio, texts, 2)
    }, { mp3, texts })
    assert.equal(actual[0], 0)
    assert.ok(Math.abs(actual[1] - 2600) <= 100, String(actual))
    console.log('PASS Chromium local MP3 offsets (ms)', actual)
  } finally { await browser.close() }
}
test().catch(error => { console.error(error); process.exitCode = 1 })
