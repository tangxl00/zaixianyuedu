// 构建后执行 node tests/tts-engines.cjs。只读取 dist，两个合成服务和 iOS 播放器均由本测试模拟。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const playwright = require('playwright')
const engine = process.env.TEST_ENGINE || 'chromium'
const root = path.resolve(__dirname, '..')
const bridge = fs.readFileSync(path.join(root, 'node_modules/@capacitor/ios/Capacitor/Capacitor/assets/native-bridge.js'), 'utf8')
const origin = 'https://reader.invalid'
const ms = '微软'
const ais = '思必驰'
const first = '这些符号#&+%需要保留，' + '清晨的阳光照进屋里'.repeat(9) + '。'
const second = '窗外的鸟儿在树梢上叫了几声，远处传来阵阵悦耳的钟声。'
const tags = { [ms]: 1, [ais]: 2 }

function address(request) {
  const url = new URL(request.url())
  const prefix = '/_capacitor_https_interceptor_/'
  return url.origin === origin && url.pathname.startsWith(prefix)
    ? new URL('https://' + url.pathname.slice(prefix.length) + url.search) : url
}

async function run() {
  const browser = await playwright[engine].launch(engine === 'chromium'
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined } : {})
  const page = await browser.newPage({
    viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-CN',
    serviceWorkers: 'block'
  })
  page.setDefaultTimeout(12000)
  const calls = []
  const errors = []
  page.on('pageerror', e => errors.push(e.name))
  let respond = () => 503
  const button = name => page.getByRole('button', { name, exact: true })
  const press = name => button(name).click()
  const panel = page.locator('.tts-panel')
  const toggle = name => panel.locator('.set-line').filter({ hasText: '自动切换' })
    .getByRole('button', { name, exact: true })
  const selected = locator => locator.evaluate(b => b.getAttribute('aria-pressed') === 'true' || b.classList.contains('on'))
  const marker = page.locator('.pg .tts-active-sent').first()
  const send = (id, state) => page.evaluate(detail =>
    window.dispatchEvent(new CustomEvent('reader-speech', { detail })), { id, state })
  async function play(expected, index = 0) {
    await page.waitForFunction(n => window.plays.length > n, index)
    const plays = await page.evaluate(() => window.plays)
    assert.equal(plays.length, index + 1)
    assert.equal(plays[index].tag, tags[expected], '应播放成功线路返回的音频')
    return plays[index].id
  }
  async function openPanel(reload = false) {
    if (reload) await page.reload()
    await page.locator('.splash').waitFor({ state: 'detached' })
    await page.locator('.pg .article p').first().waitFor()
    await page.locator('.page-tap-center').tap()
    await press('听书')
    await panel.waitFor()
    calls.length = 0
  }
  let rates = { [ms]: '0', [ais]: '1' }
  function checkCalls(text, ...services) {
    assert.ok(calls.length > 0)
    // 不限定同一服务重试次数，但不能换文本、跳句或未经允许发送给另一家。
    assert.deepEqual([...new Set(calls.map(c => c.text))], [text])
    assert.deepEqual([...new Set(calls.map(c => c.service))], services)
    for (const call of calls) {
      if (call.service === ms) {
        assert.equal(call.params.get('rate'), rates[ms])
        continue
      }
      assert.equal(call.params.get('text'), encodeURIComponent(text), '思必驰正文需双重编码')
      assert.equal(call.params.get('voiceId'), 'madoufp_yubo')
      assert.equal(call.params.get('speed'), rates[ais])
      assert.equal(call.params.get('volume'), '100')
      assert.equal(call.params.get('audioType'), 'mp3')
    }
  }

  try {
    await page.addInitScript({ content: `
      window.WEBVIEW_SERVER_URL = location.origin
      window.plays = []
      window.webkit = { messageHandlers: {
        bridge: { postMessage() {} }, readerMedia: { postMessage() {} },
        readerSpeech: { postMessage(m) {
          if (m.action === 'play') plays.push({ id: m.id, tag: atob(m.audio).charCodeAt(4) })
        } }
      } }
      window.prompt = () => 'true';
    ` + bridge + require('./reader-session.cjs').bridge })
    await page.route('**/*', async route => {
      const url = address(route.request())
      if (url.origin === origin && (url.pathname === '/' || /^\/(assets|fonts)\//.test(url.pathname))) {
        return route.fulfill({ path: path.join(root, 'dist', url.pathname === '/' ? 'index.html' : url.pathname) })
      }
      const service = url.pathname === '/api/tts' ? ms
        : url.origin + url.pathname === 'https://dds.dui.ai/runtime/v1/synthesize' ? ais : null
      if (!service) return route.abort()
      const params = url.searchParams
      let text = params.get('text')
      if (service === ais) {
        try { text = decodeURIComponent(text) } catch { text = null }
      }
      calls.push({ service, text, params })
      const status = await respond(service, text)
      const body = status === 200
        ? Buffer.concat([Buffer.from([0xff, 0xf3, 0xa4, 0xc4, tags[service]]), Buffer.alloc(251)])
        : Buffer.from('{}')
      await route.fulfill({
        status, headers: { 'access-control-allow-origin': '*' }, body,
        contentType: status === 200 ? 'audio/mpeg' : 'application/json'
      }).catch(() => {}) // 暂停后相应请求可能已被取消
    })
    await require('./reader-session.cjs')(page)
    await page.goto(origin)
    await page.locator('.app-shell').waitFor()
    await page.locator('.splash').waitFor({ state: 'detached' })
    await page.locator('input[type=file]').first().setInputFiles({
      name: '双引擎回归.txt', mimeType: 'text/plain', buffer: Buffer.from(['第一章  清晨', first, second].join('\n'))
    })
    await page.locator('.book-open').filter({ hasText: '双引擎回归' }).click()
    await openPanel()
    assert.ok(await selected(button(ms)))
    assert.ok(await selected(toggle('关闭')))
    await press('开始朗读')
    await button('重试').waitFor()
    checkCalls(first, ms)
    await press(ais)
    await openPanel(true)
    assert.ok(await selected(button(ais)))
    assert.ok(await selected(toggle('关闭')))
    await press('开始朗读')
    await button('重试').waitFor()
    checkCalls(first, ais)
    respond = () => 200
    await press('重试')
    const normal = await play(ais)
    checkCalls(first, ais)
    console.log('PASS manual engine, persistence, encoded request, no automatic disclosure by default')

    // 当前句已发声再改速。等旧语速的下一段预取返回，区分它和当前句的新请求。
    const buffered = page.waitForResponse(r =>
      address(r).searchParams.get('text') === encodeURIComponent(second))
    await send(normal, 'started')
    await buffered
    const presets = [
      ['0.75×', '1.3333'], ['1.25×', '0.8'], ['2×', '0.5'], ['1.5×', '0.6667']
    ]
    for (const [index, [label, speed]] of presets.entries()) {
      calls.length = 0
      rates[ais] = speed
      await press(label)
      await play(ais, index + 1)
      checkCalls(first, ais)
    }
    rates[ms] = '50'
    console.log('PASS all five DUI speed presets')
    await press('暂停')
    await toggle('开启').click()
    await openPanel(true)
    assert.ok(await selected(button('1.5×')))
    assert.ok(await selected(toggle('开启')))
    respond = service => service === ais ? 503 : 200
    await press('开始朗读')
    await play(ms)
    checkCalls(first, ais, ms)
    await press('暂停')
    await press(ms)
    await openPanel(true)
    assert.ok(await selected(button(ms)))
    assert.ok(await selected(button('1.5×')))
    respond = service => service === ms ? 503 : 200
    await press('开始朗读')
    await play(ais)
    checkCalls(first, ms, ais)
    await press('暂停')
    console.log('PASS live speed change, persisted speed and both fallback directions at 1.5×')
    await press('1×')
    rates = { [ms]: '0', [ais]: '1' }

    // 第二段在预取或实际播放阶段失败，点击重试仍应从第二段开始。
    await openPanel(true)
    respond = (_, text) => text === first ? 200 : 503
    await press('开始朗读')
    const opening = await play(ms)
    calls.length = 0
    await send(opening, 'started')
    await send(opening, 'ended')
    await button('重试').waitFor()
    await panel.getByRole('alert').waitFor()
    assert.equal(await marker.innerText(), second)
    checkCalls(second, ms, ais)
    calls.length = 0
    respond = () => 200
    await press('重试')
    const resumed = await play(ms, 1)
    await send(resumed, 'started')
    assert.equal(await marker.innerText(), second)
    checkCalls(second, ms)
    await press('暂停')
    console.log('PASS both services unavailable, retry resumes at the failed sentence')

    await openPanel(true)
    let release
    const delayed = new Promise(resolve => { release = resolve })
    respond = service => service === ms ? 503 : delayed
    const requested = page.waitForRequest(r => address(r).hostname === 'dds.dui.ai')
    await press('开始朗读')
    await requested
    await press('暂停')
    release(200)
    await button('继续朗读').waitFor()
    await page.waitForTimeout(300)
    assert.equal(await page.evaluate(() => window.plays.length), 0, '暂停后迟到的响应不能重新播放')
    checkCalls(first, ms, ais)
    await toggle('关闭').click()
    await openPanel(true)
    assert.ok(await selected(toggle('关闭')))
    respond = () => 503
    await press('开始朗读')
    await button('重试').waitFor()
    checkCalls(first, ms)
    assert.deepEqual(errors, [])
    console.log('PASS pause during fallback, delayed response ignored, opt-out persists')
  } finally { await browser.close() }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
