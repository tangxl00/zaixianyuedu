// node tests/speech.cjs。离线运行实际排队、预取与超时逻辑。
const assert = require('node:assert/strict')
const { buildSync } = require('esbuild')
const { JSDOM } = require('jsdom')
const { setTimeout: delay } = require('node:timers/promises')
const { window } = new JSDOM('', { url: 'https://test.invalid' })
const { DOMParser, localStorage } = window
const code = buildSync({
  stdin: { contents: "export * from './src/reader/Speech'; export * from './src/cloud-tts'", resolveDir: process.cwd() },
  bundle: true, format: 'cjs', platform: 'node', write: false, external: ['react']
}).outputFiles[0].text
let fetcher
const location = { protocol: 'capacitor:' }
const lib = {}
new Function('module','require','window','DOMParser','localStorage','location','fetch',code)(
  lib, require, window, DOMParser, localStorage, location, (...params) => fetcher(...params))
const { speechQueue, speechBatch, speakBatch, prefetchSpeech, stopSpeech } = lib.exports
const chapter = (pages, roles = false, start = 0) => speechQueue(pages, start, 'test', 0, roles)
const group = (q, i = 0) => speechBatch(q, i)
const split = q => {
  const out = []
  for (let i = 0; i < q.length;) {
    const batch = group(q, i)
    assert.ok(batch.text.length <= 120 && batch.end > i)
    out.push(batch)
    i = batch.end
  }
  return out
}
const clips = []
window.webkit = { messageHandlers: { readerSpeech: { postMessage({action, id}){
  if (action !== 'play') return
  clips.push(id)
  for (const state of ['started','ended'])
    window.dispatchEvent(new window.CustomEvent('reader-speech', {detail: {id, state}}))
} } } }
const audio = () => new Response(Buffer.concat([Buffer.from('ID3'), Buffer.alloc(300)]))
const item = text => ({text, sid: 0})
const play = text => speakBatch(item(text), 1, [text], () => {}, () => {})
async function run() {
  const text = '小明笑了笑，他知道前面的道路不好走。她知道自己的心意却不敢说出来。桌上有一本书。翻开第一页。合上书。他们站在窗前，等雨停了，再到公园里散步。'
  for (const roles of [false, true]) {
    const q = chapter(['<p>'+text+'</p>'], roles)
    assert.equal(q.length, 6)
    assert.deepEqual(split(q), [{ text, sid: 0, end: 6 }])
    const cut = ['<p>小明笑了笑，他知</p>', '<p class="p-continuation">道前面的道</p><p class="p-continuation">路不好走。</p><p>嗯</p>']
    const pages = chapter(cut, roles)
    assert.equal(group(pages).text, '小明笑了笑，他知道前面的道路不好走。嗯。')
    assert.deepEqual(pages.map(x => [x.page,x.idx]), [[0,0],[1,0],[1,1],[1,2]])
    assert.equal(group(chapter(cut, roles, 1)).text, '道前面的道路不好走。嗯。')
  }
  assert.equal(group(chapter(['<p>“你好！”</p>'])).text, '你好！')
  const dialog = split(chapter(['<p>张三说道：“你好。欢迎你！”小李笑着点头。</p>'], true))
  assert.deepEqual(dialog.map(x=>x.text), ['张三说道：','你好。欢迎你！','小李笑着点头。'])
  assert.ok(dialog[0].sid === 0 && dialog[1].sid !== 0 && dialog[2].sid === 0)
  const long = '起，' + '甲'.repeat(117) + '🌤' + '乙'.repeat(132) + '。'
  const chunks = split(chapter(['<p>' + long + '</p>']))
  assert.equal(chunks.map(x=>x.text).join(''),long)
  assert.ok(chunks.every(x => !/[\uD800-\uDBFF]$/.test(x.text)))
  assert.equal(split(chapter(Array(15).fill('<p>人们在散步。</p>'))).length, 2)
  console.log('PASS single and multi-voice, 6 sentences in one MP3, dialogue, cross-page text, size limit')

  let requests = 0
  const template = '阳光#1 & 2+3。'
  window.CapacitorWebFetch = async url => {
    requests++
    const params = new URL(url).searchParams
    assert.equal(params.get('text'), template)
    assert.ok(params.has('sharecode') && params.has('rate') && params.has('voice'))
    return audio()
  }
  fetcher = () => { throw new Error('unexpected transport') }
  assert.deepEqual(await play(template), {ok:true})
  assert.equal(requests,1)
  delete window.CapacitorWebFetch

  let active = 0, peak = 0
  const fetched = []
  fetcher = async url => {
    fetched.push(new URL(url).searchParams.get('text'))
    peak = Math.max(peak, ++active)
    await delay(12)
    active--
    return audio()
  }
  prefetchSpeech(['一','二','三'].map(item),1)
  await delay(80)
  assert.deepEqual(fetched,['一','二','三'])
  assert.equal(peak,2)
  assert.deepEqual(await play('二'),{ok:true})
  assert.equal(fetched.length,3)
  console.log('PASS iOS query parameters, bounded rolling prefetch and cache')

  // 下章正文到达时两个下载槽都在用。只补最新窗口，暂停后不能再续发。
  const slots = new Map()
  const order = []
  fetcher = url => new Promise(resolve => {
    const text = new URL(url).searchParams.get('text')
    order.push(text)
    slots.set(text, () => resolve(audio()))
  })
  prefetchSpeech(['本章甲','本章乙','过时'].map(item),1)
  prefetchSpeech(['本章乙','下章开头','下章后续'].map(item),1)
  assert.deepEqual(order,['本章甲','本章乙'])
  slots.get('本章甲')()
  await delay(0)
  assert.deepEqual(order,['本章甲','本章乙','下章开头'])
  stopSpeech()
  slots.get('本章乙')()
  slots.get('下章开头')()
  await delay(0)
  assert.equal(order.length,3)
  console.log('PASS latest chapter window refills busy slots and cancels queued downloads')

  requests = 0
  fetcher = async () => { requests++; return new Response(null,{status:403}) }
  assert.deepEqual(await play('不可用'),{ok:false,error:'service'})
  assert.equal(requests,1)
  // 模拟网络桥不响应 abort，超时后恢复。只压缩单次网络超时，不压缩重试等待。
  window.setTimeout = (fn, ms) => setTimeout(fn, ms === 14000 ? 20 : ms)
  window.clearTimeout = clearTimeout
  requests = 0
  fetcher = () => ++requests === 1 ? new Promise(()=>{}) : Promise.resolve(audio())
  assert.deepEqual(await play('超时后恢复'),{ok:true})
  assert.equal(requests,2)
  const before = clips.length
  requests = 0
  fetcher = async () => { requests++; throw new TypeError('offline') }
  const retry = play('切章')
  await delay(40)
  stopSpeech()
  assert.deepEqual(await retry, {ok:false,error:'cancelled'})
  await delay(480)
  assert.equal(requests,1)
  assert.equal(clips.length,before)
  requests = 0
  fetcher = async () => ++requests === 1 ? new Response(null,{status:429, headers:{'Retry-After':'1'}}) : audio()
  const start = Date.now()
  assert.deepEqual(await play('稍后重试'),{ok:true})
  assert.ok(Date.now()-start >= 990 && requests === 2)
  console.log('PASS permanent failure, stalled request, cancel during backoff and Retry-After')
  stopSpeech(true)

  const { setSpeechEngine, setAutoSwitch, getSpeechEngine } = lib.exports
  setAutoSwitch(true)
  setSpeechEngine('dui')
  const attempts = []
  const rates = []
  fetcher = async url => {
    const { hostname, searchParams } = new URL(url)
    const dui = hostname === 'dds.dui.ai'
    rates.push(searchParams.get(dui ? 'speed' : 'rate'))
    attempts.push([dui, dui ? decodeURIComponent(searchParams.get('text')) : searchParams.get('text')])
    if (dui) {
      assert.equal(searchParams.get('voiceId'), 'yukaimp')
      assert.ok(!searchParams.has('sharecode'))
      return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
    }
    assert.equal(searchParams.get('voice'), 'zh-CN-YunjianNeural')
    return audio()
  }
  const played = []
  const male = text => speakBatch({text, sid:1}, 1.25, [text], name => played.push(name), () => {})
  assert.deepEqual(await male(template), {ok:true})
  assert.deepEqual(await male('下一段。'), {ok:true})
  assert.deepEqual(rates, ['0.8', '25', '25'], '1.25× 对应思必驰时长系数 0.8、微软语速 +25%')
  assert.deepEqual(attempts, [[true, template], [false, template], [false, '下一段。']])
  assert.deepEqual(played, ['microsoft', 'microsoft'])
  assert.equal(getSpeechEngine(), 'dui')
  setAutoSwitch(false)
  assert.deepEqual(await male(template), {ok:false, error:'busy'})
  assert.equal(attempts.length,3)
  assert.equal(played.length,2)
  stopSpeech(true)
  console.log('PASS independent throttling, voice and rate mapping, fallback continuity and opt-out cache isolation')
}
run().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => window.close())
