// 用 Capacitor iOS 自带的 HTTP 补丁和模拟播放器测试前端。原生解码与耳机路由仍需在真机验收。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const engines = require('playwright')
const engine = process.env.TEST_ENGINE || 'chromium'
const root = path.resolve('dist')
const bridge = fs.readFileSync('node_modules/@capacitor/ios/Capacitor/Capacitor/assets/native-bridge.js', 'utf8')
const sample = process.env.TEST_SPEECH_MP3
  ? fs.readFileSync(process.env.TEST_SPEECH_MP3)
  : Buffer.concat([Buffer.from([0xff,0xf3,0xa4,0xc4]), Buffer.alloc(252)])
const origin = 'https://reader.invalid'
const repeated = '今天阳光很好。'
const thirdText = '第三句含有#和&' + '这是一段测试文字'.repeat(13) + '并且没有标点'
const paragraphs = ['第一章  晴天', repeated.repeat(2), thirdText, '第二章  夜晚', '灯火映在窗前。']
const delay = ms => new Promise(resolve => setTimeout(resolve,ms))

async function run() {
  const browser = await engines[engine].launch(engine === 'chromium'
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined } : {})
  const page = await browser.newPage({
    viewport:{width:390,height:844},deviceScaleFactor:1,hasTouch:true,isMobile:true,locale:'zh-CN'
  })
  page.setDefaultTimeout(9000)
  const errors = []
  page.on('pageerror', e => errors.push(e.name))
  const button = name => page.getByRole('button',{name,exact:true})
  const press = name => button(name).click()
  const at = async pos => page.waitForFunction(n =>
    document.querySelector('.tts-panel .panel-head')?.innerText.includes('正在朗读 · ' + n + ' / '),pos)
  const send = (id,state) => page.evaluate(detail =>
    window.dispatchEvent(new CustomEvent('reader-speech',{detail})),{id,state})
  const last = async () => page.evaluate(() => window.commands.filter(m => m.action === 'play').at(-1)?.id || 0)
  const playing = async old => {
    await page.waitForFunction(n => window.commands.some(v => v.action === 'play' && v.id > n), old)
    return last()
  }
  let mode = 'offline'
  let failPending, failed = false
  const waiting = new Promise(resolve => { failPending = resolve })
  const requests = []
  try {
    await page.addInitScript({content:
      'window.WEBVIEW_SERVER_URL=location.origin;window.commands=[];' +
      'window.webkit={messageHandlers:{bridge:{postMessage(){}},readerMedia:{postMessage(){}},readerSpeech:{postMessage(m){' +
      'commands.push({action:m.action,id:m.id,keys:Object.keys(m).sort().join(","),bytes:m.audio?atob(m.audio).length:0})' +
      '}}}};window.prompt=()=> "true";\n'+bridge+require('./reader-session.cjs').bridge})
    await page.route('**/*',async route=>{
      let url = new URL(route.request().url())
      const prefix='/_capacitor_https_interceptor_/'
      if(url.origin===origin && url.pathname.startsWith(prefix))
        url=new URL('https://'+url.pathname.slice(prefix.length)+url.search)
      if(url.origin===origin && (/^\/(assets|fonts)\//.test(url.pathname)||url.pathname==='/')) {
        return route.fulfill({path:path.join(root,url.pathname==='/'?'index.html':url.pathname)})
      }
      if(url.pathname!=='/api/tts')return route.abort()
      const text = url.searchParams.get('text')
      requests.push(text)
      const op=mode
      if(op==='slow')await delay(750)
      const pendingFailure = op === 'pending' && text === thirdText + '。' && !failed
      if (pendingFailure) {
        failed = true
        await waiting
      }
      const offline=op==='offline' || pendingFailure
      if (op==='transient') mode='ok'
      await route.fulfill({status:offline?503:op==='transient'?502:200,headers:{'Access-Control-Allow-Origin':'*'},
        body:offline?Buffer.from('{}'):op==='bad'?Buffer.alloc(400):sample,
        contentType:offline?'application/json':'audio/mpeg'}).catch(()=>{})
    })
    await require('./reader-session.cjs')(page)
    await page.goto(origin)
    await page.locator('.app-shell').waitFor()
    await page.locator('.splash').waitFor({state:'detached'})
    assert.equal(await page.evaluate(()=>window.Capacitor.getPlatform()),'ios')
    await page.locator('input[type=file]').first().setInputFiles({
      name:'朗读回归.txt',mimeType:'text/plain',buffer:Buffer.from(paragraphs.join('\n'))
    })
    await page.locator('.book-open').filter({hasText:'朗读回归'}).click()
    await page.locator('.pg .article p').first().waitFor()
    await page.locator('.page-tap-center').tap()
    await press('听书')
    const panel=page.locator('.tts-panel')
    assert.doesNotMatch(await panel.innerText(),/点段朗读|按章节停止|收藏|试听|最近|指定角色|发音纠正|系统语音/)
    await panel.locator('.set-line').filter({hasText:'分角色'}).getByRole('button',{name:'关闭',exact:true}).click()
    await press('开始朗读')
    await button('重试').waitFor()
    assert.match(await panel.innerText(),/云端语音暂不可用/)
    assert.deepEqual(requests,Array(3).fill(repeated.repeat(2)))
    assert.equal(await last(),0)
    mode='bad'
    await press('重试')
    await button('重试').waitFor()
    assert.match(await panel.innerText(),/语音播放失败/)
    assert.equal(await last(),0)
    mode='slow'
    await press('重试')
    await page.getByText('正在准备朗读…').waitFor()
    await press('暂停')
    await delay(900)
    assert.equal(await last(),0)
    assert.ok(requests.every(text=>text===repeated.repeat(2)))
    console.log('PASS cloud errors, malformed audio, cancel while preparing and no skipped sentences')

    mode='transient'
    const sentBefore = requests.length
    await press('继续朗读')
    const first=await playing(0)
    assert.equal(requests.length,sentBefore + 2)
    const before=requests.length
    await delay(150)
    assert.equal(requests.length,before)
    await send(first,'started')
    await at(1)
    await page.evaluate(()=>navigator.mediaDevices?.dispatchEvent(new Event('devicechange')))
    await at(1)
    const marker=page.locator('.pg .tts-active-sent').first()
    const markOffset=()=>marker.evaluate(el=>{
      const range=document.createRange()
      range.setStart(el.closest('p'),0)
      range.setEndBefore(el)
      return range.toString().length
    })
    assert.equal(await markOffset(),0)
    assert.equal(await marker.evaluate(el=>getComputedStyle(el.parentElement).backgroundImage),'none')
    assert.match(await marker.evaluate(el=>getComputedStyle(el).backgroundColor),/69,\s*157,\s*127/)
    await at(2)
    assert.equal(await last(),first, '段内高亮应前进，播放器不应重启')
    const second=first
    assert.equal(await markOffset(),'今天阳光很好。'.length)
    await send(second,'error')
    await button('重试').waitFor()
    assert.equal(await last(),second)
    await press('重试')
    const retry=await playing(second)
    await send(retry,'started')
    await at(2)
    await send(second,'ended')
    await delay(150)
    assert.equal(await last(),retry)
    await page.locator('.page-tap-center').tap({position:{x:25,y:84}})
    await page.locator('.mini-player').waitFor()
    assert.ok(await page.locator('.mini-player button').evaluateAll(btns=>
      btns.length===3 && btns.every(b=>b.offsetWidth>=44 && b.offsetHeight>=44)))
    await press('暂停')
    await send(retry,'ended')
    await button('继续朗读').waitFor()
    assert.equal(await last(),retry)
    assert.equal(await markOffset(),'今天阳光很好。'.length)
    // 换速后需要重新预取，让预取在前台播放等待中失败一次。
    mode='pending'
    await press('打开听书设置')
    await press('1.25×')
    await press('继续朗读')
    const resumed=await playing(retry)
    await send(resumed,'started')
    await at(2)
    await page.waitForTimeout(100)
    assert.ok(failed)
    const attempts=requests.length
    await send(resumed,'ended')
    await delay(150)
    assert.equal(await last(),resumed)
    failPending()
    const third=await playing(resumed)
    assert.equal(requests.length,attempts+1)
    assert.equal(requests.at(-1),thirdText+'。')
    await send(third,'started')
    await at(3)
    assert.equal(await marker.innerText(),thirdText)
    await send(third,'interrupted')
    await button('继续朗读').waitFor()
    assert.equal(await panel.locator('[role=alert]').count(),0)
    await press('继续朗读')
    const again=await playing(third)
    await send(again,'started')
    await at(3)
    await delay(120)
    assert.ok(requests.includes('灯火映在窗前。'))
    const buffered = requests.length
    await send(again,'ended')
    await page.locator('.reader-top-title').filter({hasText:'第二章'}).waitFor()
    const next=await playing(again)
    assert.equal(requests.length,buffered)
    await send(next,'started')
    await page.evaluate(()=>window.dispatchEvent(new CustomEvent('reader-control',{detail:'pause'})))
    await page.locator('.page-tap-center').tap({position:{x:30,y:74}})
    await button('继续朗读').waitFor()
    await press('结束朗读')
    await page.locator('.mini-player').waitFor({state:'detached'})
    await send(next,'ended')
    await delay(160)
    assert.equal(await last(),next)
    const commands=await page.evaluate(()=>window.commands)
    assert.ok(commands.every(c=>c.action==='play'?c.keys==='action,audio,id' && c.bytes===sample.length:
      c.action==='stop' && c.keys==='action,id'))
    assert.ok(commands.some(c=>c.action==='stop' && c.id===retry))
    assert.deepEqual(errors,[])
    console.log('PASS '+engine+' iOS bridge simulation, cloud-only audio, same-sentence retry, highlights, interruptions and chapter handoff')
  } finally { await browser.close() }
}
run().catch(error=>{ console.error(error.name,error.message.replace(/https?:\S+/g,'[url]').slice(0,800)); process.exitCode=1 })
