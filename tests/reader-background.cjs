// Run on GitHub Actions after the Web build. Native playback and suspended animation
// frames are simulated; physical device background execution requires device acceptance.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const playwright = require('playwright')
const engine = process.env.TEST_ENGINE || 'chromium'
const origin = 'https://reader.invalid'
const session = { user: { id: 'fixture', name: '阅读测试', role: 'user', disabled: false, until: null }, mode: 'invite', setup: false }
const texts = ['清晨，阳光照进屋里。', '窗外的鸟儿在树梢上叫了几声。', '远处的钟声传进安静的书房。']
// Each sentence is long enough to occupy its own speech batch. The second chapter spans many pages.
const firstChapter = ['清晨', '午后', '夜间'].map(time => time + '远处的钟声传进书房'.repeat(10) + '。')
const longChapter = Array.from({ length: 30 }, (_, i) => '灯塔旁的第' + (i + 1) + '艘小船' + '缓缓驶过平静的海面'.repeat(10) + '。')
const sample = Buffer.concat([Buffer.from([0xff, 0xf3, 0xa4, 0xc4]), Buffer.alloc(252)])

function fixture(platform, session, durationMs) {
  // Keep the original monotonic clock even when the layout clock is accelerated.
  const now = performance.now.bind(performance)
  window.silentPlays = 0
  window.plays = []
  window.media = []
  window.Capacitor.PluginHeaders = [
    { name: 'ReaderMedia', methods: [{ name: 'configure', rtype: 'promise' }] },
    { name: 'CapacitorHttp', methods: ['request', 'get', 'post'].map(name => ({ name, rtype: 'promise' })) }
  ]
  window.Capacitor.nativePromise = async (plugin, method, options) => {
    if (plugin === 'ReaderMedia') { window.media.push(options); return {} }
    if (plugin === 'CapacitorHttp') {
      if (options.url.endsWith('/api/accounts/session')) return { status: 200, data: session }
      const response = await window.CapacitorWebFetch(options.url, { method: options.method || 'GET' })
      const data = options.responseType === 'arraybuffer'
        ? btoa(String.fromCharCode(...new Uint8Array(await response.arrayBuffer())))
        : await response.text()
      return { status: response.status, data, headers: Object.fromEntries(response.headers), url: options.url }
    }
    throw Error('Unexpected native call: ' + plugin + '.' + method)
  }
  if (platform === 'ios') {
    window.webkit.messageHandlers.readerMedia = { postMessage(options) { window.media.push(options) } }
    window.webkit.messageHandlers.readerSpeech = { postMessage(message) {
      if (message.action !== 'play') return
      window.plays.push(message.id)
      queueMicrotask(() => {
        window.startedAt = now()
        window.dispatchEvent(new CustomEvent('reader-speech', { detail: { id: message.id, state: 'started', durationMs } }))
      })
    } }
  } else {
    window.Audio = class {
      duration = durationMs / 1000
      paused = true
      ended = false
      src = ''
      play() {
        this.paused = false
        this.ended = false
        if (this.src.startsWith('blob:')) {
          window.currentAudio = this
          window.plays.push(window.plays.length + 1)
          window.startedAt = now()
          this.onplaying?.()
        } else if (this.src.startsWith('data:audio/')) window.silentPlays++
        return Promise.resolve()
      }
      pause() { this.paused = true; this.onpause?.() }
      removeAttribute() { this.src = '' }
      load() {}
    }
  }
  window.finishClip = () => {
    window.endedAt = now()
    if (platform === 'ios') {
      window.dispatchEvent(new CustomEvent('reader-speech', { detail: { id: window.plays.at(-1), state: 'ended' } }))
    } else {
      window.currentAudio.ended = true
      window.currentAudio.paused = true
      window.currentAudio.onended?.()
    }
  }
}

async function check(browser, platform, hidden, warm = false) {
  const label = engine + ' ' + platform + ' ' + (hidden ? 'hidden' : 'stalled-visible') + ' frames' + (warm ? ' (preloaded)' : '')
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'zh-CN' })
  page.setDefaultTimeout(10000)
  const errors = []
  const requests = []
  const clipMs = warm ? 17500 : 2625
  page.on('pageerror', error => errors.push(error.message))
  const native = fs.readFileSync(platform === 'ios'
    ? 'node_modules/@capacitor/ios/Capacitor/Capacitor/assets/native-bridge.js'
    : 'node_modules/@capacitor/android/capacitor/src/main/assets/native-bridge.js', 'utf8')
  await page.addInitScript({ content: 'window.WEBVIEW_SERVER_URL=location.origin;' + (platform === 'ios'
    ? 'window.webkit={messageHandlers:{bridge:{postMessage(){}}}};window.prompt=()=>"true";'
    : 'window.androidBridge={postMessage(){}};window.CapacitorHttpAndroidInterface={isEnabled(){return true}};') +
    '\n' + native + '\n;(' + fixture.toString() + ')(' + JSON.stringify(platform) + ',' + JSON.stringify(session) + ',' + clipMs + ');' })
  await page.route('**/*', async route => {
    let url = new URL(route.request().url())
    const prefix = '/_capacitor_https_interceptor_/'
    if (url.origin === origin && url.pathname.startsWith(prefix))
      url = new URL('https://' + url.pathname.slice(prefix.length) + url.search)
    if (url.origin === origin && (url.pathname === '/' || /^\/(assets|fonts)\//.test(url.pathname)))
      return route.fulfill({ path: path.join('dist', url.pathname === '/' ? 'index.html' : url.pathname) })
    if (url.pathname === '/api/tts') {
      requests.push(url.searchParams.get('text'))
      return route.fulfill({ body: sample, contentType: 'audio/mpeg', headers: { 'access-control-allow-origin': '*' } })
    }
    return route.abort()
  })
  // Timer polling is essential: Playwright's default rAF polling would freeze too.
  const wait = (fn, arg) => page.waitForFunction(fn, arg, { polling: 20, timeout: 5000 })
  const control = action => page.evaluate(detail => window.dispatchEvent(new CustomEvent('reader-control', { detail })), action)
  const media = () => page.evaluate(() => window.media.at(-1))
  async function progress(chapter, after = -1) {
    await wait(({ chapter, after }) => {
      const state = window.media.at(-1)
      return state?.active && state.playing && state.advancing && state.chapter.includes(chapter) && state.positionMs > after
    }, { chapter, after })
    const state = await media()
    assert.ok(Number.isInteger(state.durationMs) && Number.isInteger(state.positionMs) &&
      state.positionMs >= 0 && state.positionMs < state.durationMs, label + ': valid chapter time in milliseconds')
    return state
  }
  try {
    await require('./reader-session.cjs')(page)
    await page.goto(origin)
    await page.locator('.app-shell').waitFor()
    await page.locator('.splash').waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => window.Capacitor.getPlatform()), platform)
    const chapters = warm ? [firstChapter.join('\n'), longChapter.join('\n')] : texts
    await page.locator('input[type=file]').first().setInputFiles({
      name: '锁屏连读.txt', mimeType: 'text/plain',
      buffer: Buffer.from(chapters.map((text, i) => '第' + (i + 1) + '章 连读\n' + text).join('\n'))
    })
    await page.locator('.book-open').filter({ hasText: '锁屏连读' }).click()
    await page.locator('.pg .article p').first().waitFor()
    await page.locator('.page-tap-center').tap()
    await page.getByRole('button', { name: '听书', exact: true }).click()
    const start = page.getByRole('button', { name: '开始朗读', exact: true })
    const stallFrames = () => page.evaluate(hidden => {
      window.blockedFrames = 0
      // Force pagination to yield on even fast runners and short fixture chapters.
      let time = performance.now()
      performance.now = () => time += 20
      window.requestAnimationFrame = () => ++window.blockedFrames
      window.cancelAnimationFrame = () => {}
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => hidden ? 'hidden' : 'visible' })
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)
    if (warm) {
      await page.evaluate(async tail => {
        await document.fonts.ready
        const height = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollHeight')
        window.measureReads = 0
        Object.defineProperty(Element.prototype, 'scrollHeight', { ...height, get() {
          if (this.matches('.page-measure article')) {
            window.measureReads++
            if (this.textContent.includes(tail)) window.tailProbe = this
          }
          return height.get.call(this)
        } })
      }, longChapter.at(-1))
      const [opening] = await Promise.all([
        page.waitForResponse(response => new URL(response.url()).searchParams.get('text') === longChapter[0]),
        start.click()
      ])
      await opening.finished()
      await wait(() => window.tailProbe && !window.tailProbe.isConnected && window.media.at(-1)?.playing)
      assert.equal(await page.evaluate(() => window.plays.length), 1, label + ': preload during the first of three batches')
      const first = await progress('第1章')
      assert.equal(first.positionMs, 0, label + ': first chapter starts at zero')
      assert.ok(first.durationMs > 2 * clipMs, label + ': duration covers all three batches, not just the first clip')
      await stallFrames()
      let position = first.positionMs
      for (let n = 2; n <= firstChapter.length; n++) {
        await page.evaluate(() => window.finishClip())
        await wait(count => window.plays.length === count, n)
        const current = await progress('第1章', position)
        position = current.positionMs
        assert.ok(Math.abs(position / current.durationMs - (n - 1) / firstChapter.length) < 0.1,
          label + ': progress advances across equal-length clips within the chapter')
      }
      const before = await page.evaluate(() => ({ reads: window.measureReads, unlocks: window.silentPlays }))
      await page.evaluate(() => window.finishClip())
      await wait(text => window.plays.length === 4 && document.querySelector('.reader-top-title')?.textContent.includes('第2章') &&
        document.querySelector('.pg .tts-active-sent')?.textContent === text, longChapter[0])
      const after = await page.evaluate(() => ({ reads: window.measureReads, unlocks: window.silentPlays, gap: window.startedAt - window.endedAt }))
      assert.equal(after.reads, before.reads, label + ': no new pagination during handoff')
      assert.equal(after.unlocks, before.unlocks, label + ': no automatic silent audio unlock')
      assert.equal(requests.filter(text => text === longChapter[0]).length, 1, label + ': reuse opening audio')
      assert.ok(after.gap >= 0, label + ': next chapter must start after completion')
      const next = await progress('第2章')
      assert.equal(next.positionMs, 0, label + ': reset elapsed time at the chapter boundary')
      assert.ok(next.durationMs > first.durationMs, label + ': report the new, longer chapter duration')
      assert.deepEqual(errors, [], label)
      console.log('PASS ' + label + ': simulated ended → started ' + after.gap.toFixed(1) + ' ms; reused opening audio and pagination, chapter progress advances and resets')
      return
    }
    // Stall before playback to cover layout yielding even when the next chapter is prepared early.
    await start.waitFor()
    await stallFrames()
    await start.evaluate(button => button.click())
    await wait(() => window.plays.length === 1 && window.media.at(-1)?.playing)
    await page.evaluate(() => { window.media = []; window.finishClip() })
    await wait(() => window.plays.length === 2 && document.querySelector('.reader-top-title')?.textContent.includes('第2章'))
    const firstGap = await page.evaluate(() => window.startedAt - window.endedAt)
    assert.equal(await page.evaluate(() => window.media.every(item => item.active && item.playing)), true, label + ': keep background playback active during handoff')
    assert.equal(await page.evaluate(() => document.hidden), hidden)
    const second = await progress('第2章')
    assert.ok(Math.abs(second.durationMs - clipMs) < 100, label + ': use measured duration for a single-clip chapter')
    // Pause while locked, then deliver a late completion: neither can advance playback.
    await control('pause')
    await wait(() => window.media.at(-1)?.playing === false)
    const paused = await media()
    assert.ok(paused.active && paused.advancing === false && paused.durationMs === second.durationMs &&
      paused.positionMs >= second.positionMs && paused.positionMs <= paused.durationMs,
      label + ': paused chapter retains its time with the clock stopped')
    await page.evaluate(() => window.finishClip())
    await page.waitForTimeout(120)
    assert.equal(await page.evaluate(() => window.plays.length), 2, label + ': pause must retain the current sentence')
    assert.equal((await media()).positionMs, paused.positionMs, label + ': stale completion cannot move the paused clock')
    await control('play')
    await wait(() => window.plays.length === 3 && window.media.at(-1)?.playing)
    await progress('第2章')
    await page.evaluate(() => window.finishClip())
    await wait(() => window.plays.length === 4 && document.querySelector('.reader-top-title')?.textContent.includes('第3章'))
    await page.evaluate(() => window.finishClip())
    await wait(() => window.media.at(-1)?.active === false)
    await page.waitForTimeout(120)
    assert.equal(await page.evaluate(() => window.plays.length), 4, label + ': final chapter must stop exactly once')
    assert.ok(!(await media()).advancing, label + ': final stop clears the running clock')
    assert.deepEqual([...new Set(requests)], texts, label + ': read every chapter in order')
    assert.deepEqual(errors, [], label)
    if (!hidden) assert.ok(await page.evaluate(() => window.blockedFrames > 0), label + ': exercise a pending animation frame')
    console.log('PASS ' + label + ': first simulated ended → started ' + firstGap.toFixed(1) + ' ms; two chapter handoffs, locked pause/resume, stale completion, final stop')
  } catch (error) {
    console.error('STATE ' + label + ': ' + JSON.stringify(await page.evaluate(() => ({
      title: document.querySelector('.reader-top-title')?.textContent,
      plays: window.plays, media: window.media, blockedFrames: window.blockedFrames,
      hidden: document.hidden, alerts: [...document.querySelectorAll('[role=alert]')].map(el => el.textContent)
    })).catch(() => ({}))))
    error.message = label + ': ' + error.message
    throw error
  } finally { await page.close() }
}

async function run() {
  const browser = await playwright[engine].launch()
  const failures = []
  try {
    for (const platform of ['ios', 'android']) for (const [hidden, warm] of [[true, false], [false, false], [false, true]]) {
      try { await check(browser, platform, hidden, warm) }
      catch (error) { failures.push(error); console.error('FAIL ' + error.message) }
    }
    assert.equal(failures.length, 0, failures.map(error => error.message).join('\n'))
  } finally { await browser.close() }
}
run().catch(error => { console.error(error.message); process.exitCode = 1 })
