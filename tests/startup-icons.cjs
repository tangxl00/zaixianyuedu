// Native APIs are simulated here. Validate the compiled asset catalogs separately on each platform.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium, webkit } = require('playwright')
const origin = 'https://reader.invalid'
const screens = process.env.ICON_SCREENS
const user = {id:'fixture',name:'山间读者',role:'user',disabled:false,until:null}
const guest = {user:null,mode:'invite',setup:false}
function nativeFixture(user,guest) {
  const cap = window.Capacitor
  window.events = []
  window.record = name => window.events.push({name,splash:!!document.querySelector('.splash')})
  const get = Storage.prototype.getItem
  Storage.prototype.getItem = function(key) {
    if (key.endsWith('zyyue.shelf.v1')) window.record('shelf')
    return get.call(this,key)
  }
  localStorage.setItem('reader.legacyOwner',user.id)
  localStorage.setItem('zyyue_custom_sources_v1',JSON.stringify([{
    id:'sample',bookSourceName:'测试书源',bookSourceUrl:'https://novel.invalid',enabledDefault:true,
    ruleToc:{chapterList:'@css:#list li',chapterName:'@css:a@text',chapterUrl:'@css:a@href'},
    ruleContent:{content:'@css:div.con@html'}
  }]))
  localStorage.setItem('zyyue.shelf.v1',JSON.stringify([{
    name:'云山手记',url:'https://novel.invalid/book/',sourceId:'sample',addedAt:1,lastReadAt:12,
    lastReadUrl:'https://novel.invalid/book/2.html',lastReadName:'第二章 清晨',progress:50
  },{name:'较早阅读',url:'local://old',local:true,content:'第一章 山川',addedAt:4,lastReadAt:8}]))
  const original = cap.nativePromise.bind(cap)
  cap.PluginHeaders = [...(cap.PluginHeaders || []),
    {name:'ReaderIcon',methods:['change','current'].map(name=>({name,rtype:'promise'}))},
    {name:'CapacitorHttp',methods:['request','get'].map(name=>({name,rtype:'promise'}))}]
  cap.nativePromise = async (plugin,method,options) => {
    if (plugin==='CapacitorHttp' && method==='get' && options.url.startsWith('https://novel.invalid/')) {
      const isBook = options.url.endsWith('/book/')
      window.record(isBook ? 'toc' : new URL(options.url).pathname)
      if (isBook && !localStorage.getItem('test.loaded')) await new Promise(resolve => {window.sendToc=resolve})
      const html = isBook ? '<ul id="list"><li><a href="/book/1.html">第一章 山川</a></li><li><a href="/book/2.html">第二章 清晨</a></li></ul>'
        : '<div class="con"><p>第二章 清晨</p><p>'+'清晨，山谷里传来一阵鸟鸣。'.repeat(15)+'</p></div>'
      return {status:200,data:'<html><head><title>云山手记</title></head><body>'+html+'</body></html>'}
    }
    if (plugin==='ReaderIcon') {
      if (method==='change') {
        if (window.deny) throw Error('cancel')
        window.oldIcon=Number(localStorage.getItem('test.icon')||0)
        localStorage.setItem('test.icon',String(options.id))
        if (window.lateFailure) throw Error('late callback')
      }
      // The launcher has already changed, but the bridge can still report its old value.
      if (window.staleReads>0) {
        window.staleReads--
        return {supported:true,id:window.oldIcon}
      }
      return {supported:!window.noIcons,id:Number(localStorage.getItem('test.icon')||0)}
    }
    if (plugin==='CapacitorHttp' && method==='request' && options.url.includes('/api/accounts/')) {
      const action = options.url.split('/').pop()
      if (action==='login') {
        window.record('login')
        localStorage.setItem('test.login','1')
        return {status:200,data:{user}}
      }
      if (action==='session') {
        const signed = !!localStorage.getItem('test.login')
        window.record(signed?'verify':'anonymous')
        if (signed) await new Promise(resolve=>{window.allow=resolve})
        else if (!localStorage.getItem('reader.remembered')) await new Promise(resolve=>{window.guestReady=resolve})
        return {status:200,data:signed?{...guest,user}:guest}
      }
    }
    return original(plugin,method,options)
  }
  const fetch = window.fetch
  window.fetch = async (url,...rest) => {
    if (String(url).startsWith('/api/accounts/')) {
      const {data} = await cap.nativePromise('CapacitorHttp','request',{url})
      return new Response(JSON.stringify(data))
    }
    if (String(url).includes('releases/latest')) window.record('updates')
    return fetch(url,...rest)
  }
}
async function run(ios) {
  const platform = ios?'ios':'android'
  const browser = ios && process.env.ACCOUNT_WEBKIT ? await webkit.launch() :
    await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined})
  const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,locale:'zh-CN'})
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror',e=>errors.push(e.message))
  const native = fs.readFileSync(ios?'node_modules/@capacitor/ios/Capacitor/Capacitor/assets/native-bridge.js':
    'node_modules/@capacitor/android/capacitor/src/main/assets/native-bridge.js','utf8')
  await page.addInitScript({content:'window.WEBVIEW_SERVER_URL=location.origin;'+(ios?
    'window.webkit={messageHandlers:{bridge:{postMessage(){}}}};window.prompt=()=>"true";':
    'window.androidBridge={postMessage(){}};window.CapacitorHttpAndroidInterface={isEnabled(){return true}};')+
    '\n'+native+'\n;('+nativeFixture.toString()+')('+JSON.stringify(user)+','+JSON.stringify(guest)+');'})
  await page.route('**/*',r=>{
    const u = new URL(r.request().url())
    if (u.origin===origin && (u.pathname==='/' || /^\/(assets|fonts)\//.test(u.pathname)))
      return r.fulfill({path:path.join('dist',u.pathname==='/'?'index.html':u.pathname)})
    return r.abort()
  })
  const btn=name=>page.getByRole('button',{name,exact:true})
  async function capture(name) {
    await page.evaluate(()=>document.fonts.ready)
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    if (screens) {
      fs.mkdirSync(screens,{recursive:true})
      await page.screenshot({path:path.join(screens,platform+'-'+name+'.png'),fullPage:name==='list' || name==='night'})
    }
  }
  const ready=async()=>{
    await page.locator('.app-shell').waitFor()
    await page.locator('.splash').waitFor({state:'detached'})
  }
  try {
    await page.goto(origin)
    await btn('登录').waitFor()
    await page.waitForFunction(()=>!!window.guestReady)
    assert.equal(await page.evaluate(()=>window.Capacitor.getPlatform()),platform)
    assert.equal(await page.locator('.splash,.app-shell').count(),0)
    await page.fill('#ac-name','山间读者')
    await page.fill('#ac-password','test-password')
    await btn('登录').click()
    await page.locator('.splash').waitFor()
    await page.waitForFunction(()=>window.allow && events.some(e=>e.name==='updates'))
    const currentScene=()=>page.locator('.splash').evaluate(el=>[...el.classList].find(c=>c.startsWith('opening-')))
    const played=[await currentScene()]
    await page.evaluate(()=>window.guestReady())
    assert.equal(await page.locator('.app-shell,.ac-login').count(),0)
    assert.deepEqual(await page.evaluate(()=>events.filter(e=>e.name==='shelf')),[])
    assert(!(await page.locator('body').innerText()).includes('正在验证账号'))
    await page.evaluate(()=>window.allow())
    await page.waitForFunction(()=>window.sendToc && events.some(e=>e.name==='/book/2.html'))
    assert.equal(await page.locator('.app-shell').count(),0)
    if (screens) {
      await page.waitForTimeout(1450)
      await capture('splash')
    }
    assert.equal(await currentScene(),played[0])
    await page.evaluate(()=>{localStorage.setItem('test.loaded','1');window.sendToc()})
    await ready()
    const events = await page.evaluate(()=>window.events)
    for (const name of ['verify','updates','shelf','toc','/book/2.html']) assert(events.find(e=>e.name===name)?.splash,name)
    assert.equal(events.filter(e=>e.name==='verify').length,1)
    assert.equal(events.filter(e=>e.name==='login').length,1)
    assert.equal(await page.evaluate(()=>performance.getEntriesByType('navigation')[0].type),'navigate')
    console.log('PASS',platform,'immediate inputs, stale guest response, live account gate, updates and book preparation during splash')
    const expected=['opening-classic','opening-flight','opening-ink','opening-moon','opening-seal']
    for(let i=1;i<10;i++){
      if(i===5) {
        await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'})
        await page.setViewportSize({width:320,height:640})
      }
      await page.reload()
      await page.locator('.splash').waitFor()
      await page.waitForFunction(()=>!!window.allow)
      assert.equal(await page.locator('.ac-login,.shelf-page').count(),0)
      assert.equal(await page.locator('.splash').count(),1)
      const mode=await currentScene()
      assert.notEqual(mode,played[i-1])
      played.push(mode)
      if(i>=5) {
        assert.equal(await page.locator('.splash-night').count(),1)
        if(mode!=='opening-classic') {
          assert(await page.locator('.opening-art').evaluate(el=>el.getAnimations({subtree:true}).length===0))
        }
      }
      if(screens && i>=5)await capture('night-'+mode)
    }
    assert.deepEqual(played.slice(0,5).sort(),expected)
    assert.deepEqual(played.slice(5).sort(),expected)
    console.log('PASS',platform,'two complete rounds, no repeat, one scene per launch, reduced motion',played.join(' '))
    await page.emulateMedia({colorScheme:'light',reducedMotion:'no-preference'})
    await page.setViewportSize({width:390,height:844})
    await page.evaluate(()=>window.allow())
    await ready()
    await page.locator('a[href="#/mine"]').click()
    const row=page.locator('.mine-row').filter({hasText:'应用图标'})
    await row.filter({hasText:'原版'}).waitFor()
    await capture('mine')
    assert.equal(await page.locator('.mine-row').filter({hasText:'开屏动画'}).count(),0)
    await row.click()
    const choices=page.locator('.icon-list button')
    await choices.first().waitFor()
    assert.equal(await choices.count(),13)
    await page.waitForFunction(()=>Array.from(document.querySelectorAll('.icon-list img')).every(i=>i.naturalWidth===180))
    const bounds = await choices.evaluateAll(rows=>rows.map(row=>row.getBoundingClientRect().top))
    assert(bounds.every((y,i)=>!i || y-bounds[i-1]>=44))
    const selected = async id => {
      await choices.nth(id).locator('svg').waitFor()
      assert.equal(await page.locator('.icon-list [aria-pressed=true]').count(),1)
      assert.equal(await page.evaluate(()=>Number(localStorage.getItem('test.icon'))),id)
    }
    await selected(0)
    for (let id=1; id<=12; id++) {
      if (id===2) await page.evaluate(()=>window.staleReads=3)
      if (id===3) await page.evaluate(()=>window.lateFailure=true)
      await choices.nth(id).click()
      await page.locator('.icon-list[aria-busy=false]').waitFor()
      assert.equal(await page.getByRole('alert').count(),0,'unexpected error after successful change to '+id)
      await selected(id)
      if (id===3) await page.evaluate(()=>window.lateFailure=false)
      if(id===2)await capture('list')
    }
    await btn('返回').click()
    await row.filter({hasText:'月下读书'}).click()
    await selected(12)
    await page.evaluate(()=>window.deny=true)
    await btn('原版').click()
    await page.getByRole('alert').waitFor()
    await selected(12)
    await page.evaluate(()=>{window.deny=false;window.staleReads=2})
    await btn('原版').click()
    await selected(0)
    assert.equal(await page.getByRole('alert').count(),0)
    await btn('返回').click()
    await row.filter({hasText:'原版'}).waitFor()
    console.log('PASS',platform,'delayed icon readback, late errors, original icon and profile checkmark')
    await btn('夜间').click()
    await row.click()
    await page.setViewportSize({width:320,height:640})
    await choices.nth(7).click()
    await selected(7)
    await capture('night')
    await btn('返回').click()
    await page.evaluate(()=>{window.noIcons=true})
    await row.click()
    await page.getByText('当前设备仅支持预览').waitFor()
    assert.equal(await page.locator('.icon-list button:enabled').count(),0)
    await page.evaluate(()=>{localStorage.removeItem('test.login')})
    await page.reload()
    await btn('登录').waitFor()
    assert.equal(await page.locator('.app-shell,.splash').count(),0)
    assert.equal(await page.evaluate(()=>events.filter(e=>e.name==='shelf').length),0)
    assert.deepEqual(errors,[])
    console.log('PASS',platform,'auto-login, revoked session, 12 icons in a single list, current, rejected change, restore, night and small screen')
  } catch (e) {
    console.log(errors, await page.evaluate(()=>window.events), (await page.locator('body').innerText()).slice(0,300))
    throw e
  } finally {await browser.close()}
}
;(async()=>{await run(false);await run(true)})().catch(e=>{console.error(e);process.exitCode=1})
