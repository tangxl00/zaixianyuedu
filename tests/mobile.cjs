const {chromium}=require('playwright')
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {zipSync,strToU8}=require('fflate')
const host='https://preview.invalid/'
const dir=process.env.SCREEN_DIR
// 仅供本测试的旧版本地书源。所有目标由路由拦截，应用本身不带这两条书源。
const categories=['玄幻','仙侠','都市','历史','军事','科幻','言情']
const slugs=['xuanhuan','xianxia','dushi','lishi','junshi','kehuan','yanqing']
const fixtureSources=[true,false].map(primary=>{
  const list=primary
    ? {bookList:'@css:div.container > div.item',name:'@css:.itemtxt h3 a@text',bookUrl:'@css:.itemtxt h3 a@href',author:'@css:.itemtxt p a@text',coverUrl:'@css:div.item > a > img@src'}
    : {bookList:'@css:div.list2',name:'@css:h3 a@text',bookUrl:'@css:h3 a@href',author:'@css:p span[itemprop=author]@text'}
  return {
    id:primary?'suduguu':'quanben',bookSourceName:primary?'速读谷':'全本小说网',
    bookSourceUrl:primary?'https://www.sudugu520.com':'https://www.quanben.io',
    enabledDefault:true,bookSourceGroup:'小说',bookSourceComment:'',
    exploreGroups:slugs.map((slug,i)=>({name:categories[i],url:primary?'/'+slug+'/':'/c/'+slug+'.html'})),
    searchUrl:primary?'/i/sor.aspx?key={{key}}':'/index.php?keywords={{key}}',
    ruleSearch:list,ruleExplore:list,ruleBookInfo:{name:'@css:.itemtxt h1 a@text'},
    ruleToc:{chapterList:'@css:#list li',chapterName:'@css:a@text',chapterUrl:'@css:a@href'},
    ruleContent:{content:'@css:div.con@html',nextContentUrl:'@css:div.prenext > span:last-child > a@href'}
  }
})
async function run(){
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined})
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:1,acceptDownloads:true})
 // Web 备份测试需使用浏览器下载，避免 Windows Chrome 弹出系统分享面板。
 await page.addInitScript(()=>Object.defineProperty(navigator,'canShare',{value:()=>false, configurable:true}))
 const errors=[]
 page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)})
 page.setDefaultTimeout(6000)
 const capture=async name=>{if(dir)await page.screenshot({path:path.join(dir,name+'.png')})}
 const btn=name=>page.getByRole('button',{name,exact:true})
 const text=name=>page.getByText(name,{exact:true})
 const ready=async()=>{await page.locator('.app-shell').waitFor();await page.locator('.splash').waitFor({state:'detached'})}
 const openLibrary=async()=>{
   await btn('更多').click()
   await btn('离线与备份').click()
 }
 const shelf=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('zyyue.shelf.v1')))
 const gap=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('zyyue.settings.v4')).paraGap)
 const pages=[]
 const switchQueries=[]
 let switchResult='similar'
 const automaticSourceRequests=[]
 page.on('request',r=>{if(new URL(r.url()).pathname.endsWith('/novel-sources.json'))automaticSourceRequests.push(r.url())})
 await page.route('**/*',async route=>{
   const u=new URL(route.request().url())
   if(u.origin+'/'===host && (/^\/(assets|fonts)\//.test(u.pathname)||u.pathname==='/')){
     return route.fulfill({path:path.join('dist',u.pathname==='/'?'index.html':u.pathname)})
   }
   if(u.pathname==='/api/tts')return route.fulfill({body:Buffer.concat([Buffer.from([0xff,0xf3,0xa4,0xc4]),Buffer.alloc(252)]),contentType:'audio/mpeg',headers:{'access-control-allow-origin':'*'}})
   if(u.hostname==='www.sudugu520.com' || u.pathname==='/api/raw'){
     const dest=new URL(u.searchParams.get('url')||u)
     const file=dest.pathname
     const n=parseInt(file.split('/').pop())||0
     pages.push(file)
     if(file==='/i/sor.aspx')switchQueries.push(dest.searchParams.get('key'))
     const candidates=['测试续篇','新测试','测 试','测·试','《测试》','第一章 测试','其他书']
     if(switchResult!=='similar')candidates.push('测试')
     const html=file.includes('/i/sor.aspx')?'<div class="container">'+candidates.map((name,i)=>{
       const url=name==='测试'?(switchResult==='mismatch'?'/788/':'/789/'):'/other'+i+'/'
       return '<div class="item"><div class="itemtxt"><h3><a href="'+url+'">'+name+'</a></h3><p><a>'+(name==='其他书'?'测试':'甲')+'</a></p></div></div>'
     }).join('')+'</div>':
       file==='/788/'?'<div class="itemtxt"><h1><a>测试续篇</a></h1></div>':
       file==='/789/'?'<div class="itemtxt"><h1><a>测试</a></h1></div><ul id="list"><li><a href="/789/8.html">序章</a></li><li><a href="/789/7.html">第1章 来信</a></li></ul>':
       file==='/789/7.html'?'<div class="con"><p>第1章 来信</p><p>换源后的第一章</p></div>':
       n?'<div class="con"><p>第一章 来信</p><p>测试正文第'+n+'页</p></div>'+(n<6?'<div class="prenext"><span><a href="/123/'+(n+1)+'.html">下一页</a></span></div>':''):
       '<ul id="list"><li><a href="/123/1.html">第一章 来信</a></li></ul>'
     return route.fulfill({body:'<!doctype html><meta charset="utf-8">'+html,contentType:'text/html;charset=utf-8',headers:{'access-control-allow-origin':'*'}})
   }
   await route.abort()
 })
 try {
   await require('./reader-session.cjs')(page)
   await page.goto(host+'#/sources')
   await ready()
   await page.locator('.sm-summary').waitFor()
   assert.equal(await page.locator('.sm-name').count(),0)
   assert.ok(await btn('检测书源延迟').isDisabled())
   await page.goto(host)
   await page.evaluate(sources=>{
     localStorage.setItem('zyyue_custom_sources_v1',JSON.stringify(sources))
     // Simulate an upgrade from a version where startup resume was enabled.
     localStorage.setItem('zyyue.settings.v4', JSON.stringify({autoResume:true,paraGap:12,dailyGoal:38,nightMode:'clock',nightFrom:'22:00',nightTo:'07:00',haptic:true}))
     const names=['海风经过旧邮局','看不见的列车','雾岛来信','山河入梦','长安有时雨','人间草木集','北方小镇']
     const story='第一章 退回的信\n这是第一章。\n第二章 潮声\n'+Array.from({length:80},(_,i)=>'海面上的第'+(i+1)+'道波光从船舷掠过。林青把钥匙攥在手里，朝灯塔的方向望去。\n“还要多久才到？”\n老人指向远处，薄雾里隐约浮现出码头的轮廓。').join('\n')
     localStorage.setItem('zyyue.shelf.v1',JSON.stringify(names.map((name,i)=>({url:'local://b'+i,name,author:'本地导入',local:true,addedAt:10-i,content:story,lastReadUrl:i<3?'local://b'+i+'#1':'',lastReadName:'第二章 潮声',lastPage:0,lastReadAt:i<3?100-i:0,progress:[42,16,20][i]||0,coverUrl:''}))))
   },fixtureSources)
   await page.reload()
   await ready()
   await page.locator('.shelf-page').waitFor()
   const settings=await page.evaluate(()=>JSON.parse(localStorage.getItem('zyyue.settings.v4')))
   assert.equal(settings.nightMode,'manual')
   for(const key of ['autoResume','nightFrom','nightTo','haptic'])assert.ok(!(key in settings))
   assert.equal(settings.dailyGoal,38)
   assert.equal((await shelf())[0].lastReadName,'第二章 潮声')
   console.log('PASS launch on shelf with a legacy auto-resume preference and saved progress')
   assert.ok((await shelf()).every(b=>b.bodyId&&!b.content),'migration')
   assert.equal(await page.locator('.art-cover').count(),7)
   await capture('new-shelf')
   await page.locator('.recent-body').click()
   await text('第二章 潮声').first().waitFor()
   await page.locator('.pg .article p').first().waitFor()
   await page.locator('.page-tap-right').tap()
   await page.waitForTimeout(600)
   const start=(await shelf())[0].offset
   assert.ok(start>0,'progress')
   await page.locator('.page-tap-center').tap()
   await btn('排版').waitFor()
   await page.waitForTimeout(300)
   await capture('new-reader')
   await btn('排版').click()
   await btn('详细布局').click()
   const range=page.locator('.layout-slider input').last()
   assert.equal(await range.inputValue(),'12')
   await range.press('ArrowRight')
   await btn('取消').click()
   assert.equal(await gap(),12)
   await btn('排版').click()
   await btn('详细布局').click()
   await range.press('ArrowRight')
   await btn('完成').click()
   assert.equal(await gap(),14)
   assert.equal((await shelf())[0].offset,start)
   await btn('书签').click()
   await btn('返回').click()
   await page.locator('.recent-body').click()
   await page.locator('.pg .article p').first().waitFor()
   assert.equal((await shelf())[0].offset,start)
   await btn('返回').click()
   await btn('管理看不见的列车').click()
   await btn('移除').click()
   assert.equal((await shelf()).length,6)
   await btn('撤销').click()
   assert.equal((await shelf()).length,7)
   const epub=zipSync({
    'META-INF/container.xml':strToU8('<container><rootfile full-path="x.opf"/></container>'),
    'x.opf':strToU8('<package><manifest><item id="c" href="x.xhtml"/></manifest><spine><itemref idref="c"/></spine></package>'),
    'x.xhtml':strToU8('<html><body><h1>第一章</h1><p>测试电子书内容</p></body></html>')
   })
   await page.locator('input[type=file]').setInputFiles([
     {name:'large.txt',mimeType:'text/plain',buffer:Buffer.from('甲'.repeat(6*1024*1024))},
     {name:'book.epub',mimeType:'application/epub+zip',buffer:Buffer.from(epub)}
   ])
   await text('已导入 2 本').waitFor()
   assert.ok((await shelf()).every(b=>b.bodyId&&!b.content))
   assert.equal((await shelf()).length,9)
   await page.getByRole('link',{name:'我的'}).click()
   await page.locator('.mine-page .update-row').waitFor()
   assert.equal(await text('离线与备份').count(),0)
   assert.equal(await text('启动后直接续读').count(),0)
   await capture('mine')
   await page.getByRole('link',{name:'书架'}).click()
   await openLibrary()
   const pending=page.waitForEvent('download')
   await btn('导出备份').click()
   const file=await pending
   const saved=JSON.parse(fs.readFileSync(await file.path(),'utf8'))
   assert.equal(saved.data.shelf.length,9)
   assert.equal(saved.data.shelf.find(b=>b.name==='large').content.length,6*1024*1024)
   assert.match(saved.data.shelf.find(b=>b.name==='book').content,/测试电子书内容/)
   assert.ok(saved.data.notes.some(n=>n.bookmark))
   assert.ok(!('syncCode' in saved.prefs))
   assert.ok(!('autoResume' in saved.prefs))
   await page.locator('input[placeholder="输入原文关键词"]').fill('还要多久才到')
   await btn('全文搜索').click()
   await page.getByText(/找到 7 个匹配章节/).waitFor()
   // 模拟新设备仅拉取进度，然后用稍旧的本地备份补回原书。
   const newerTime=Date.now()+1
   await page.evaluate(time=>{
     const books=JSON.parse(localStorage.getItem('zyyue.shelf.v1'))
     const book=books.find(b=>b.url==='local://b0')
     delete book.bodyId
     book.lastReadAt=time
     localStorage.setItem('zyyue.shelf.v1',JSON.stringify([book]))
   },newerTime)
   page.once('dialog',d=>d.accept())
   await page.locator('input[type=file]').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(saved))})
   await page.waitForFunction(()=>JSON.parse(localStorage.getItem('zyyue.shelf.v1')).length===9)
   await page.waitForLoadState('load')
   await ready()
   assert.equal((await shelf()).length,9)
   const repaired=(await shelf()).find(b=>b.url==='local://b0')
   assert.ok(repaired.bodyId && repaired.lastReadAt===newerTime,'repair missing body without rolling back newer progress')
   console.log('PASS repair missing local text and retain newer synced progress')
   await page.goto(host+'#/')
   await page.reload()
   await ready()
   await page.locator('.recent-body').click()
   await page.locator('.pg .article p').first().waitFor()
   await page.locator('.page-tap-center').tap()
   await btn('目录').click()
   await page.locator('.panel-toc button').first().click()
   await page.locator('.pg .article').getByText('这是第一章。').waitFor()
   await btn('返回上次位置').click()
   await page.locator('.pg .article p').first().waitFor()
   assert.equal((await shelf()).find(b=>b.url==='local://b0').offset,start)
   await btn('排版').click()
   await btn('翻页').click()
   await page.locator('.mode-grid button').nth(1).click()
   await page.locator('.reader-scrollChapter').waitFor()
   await page.locator('.pg .page-sheet').evaluate(el=>{el.scrollTop=1400})
   await page.waitForFunction(()=>document.querySelector('.pg .page-sheet').scrollTop>0)
   await page.waitForTimeout(350)
   assert.ok((await shelf()).find(b=>b.url==='local://b0').scrollRatio>0,'scroll')
   await btn('返回').click()
   await page.locator('.recent-body').click()
   await page.locator('.pg .article p').first().waitFor()
   assert.ok(await page.locator('.page-sheet').evaluate(el=>Math.abs(el.scrollTop-1400)<80),'restored scroll')
   console.log('PASS restore, local search, chapter jump/back, scroll restore')
   console.log('PASS migration, chapter resume, pagination anchor, layout cancel/save, bookmark, undo, large TXT, EPUB, backup')
   await page.evaluate(()=>{
     localStorage.setItem('zyyue.shelf.v1',JSON.stringify([{url:'https://www.sudugu520.com/123/',name:'测试',author:'甲',coverUrl:'',sourceId:'suduguu',lastReadUrl:'https://www.sudugu520.com/123/1.html',lastPage:0,lastReadName:'第一章',lastReadAt:123,addedAt:123,progress:1}]))
   })
   await page.goto(host+'#/')
   await page.reload()
   await ready()
   await page.locator('.book-open').first().click()
   await page.locator('.pg .article').getByText('测试正文第6页').waitFor()
   assert.equal(pages.filter(x=>x==='/123/1.html').length,1)
   console.log('PASS six-part chapter and shared request')
   await btn('返回').click()
   await openLibrary()
   await btn('下载').click()
   await page.getByText(/已保存 1 章/).waitFor()
   await page.goto(host+'#/mine')
   await page.locator('.cache-row').click()
   await page.locator('.cache-value').filter({hasText:/已清理|暂无缓存/}).waitFor()
   assert.equal(await page.locator('.mine-page').getByText(/分页诊断日志|导出诊断日志|历史更新记录/).count(),0)
   await page.context().setOffline(true)
   await page.goto(host+'#/')
   await page.reload()
   await ready()
   await page.locator('.book-open').first().click()
   await page.locator('.pg .article').getByText('测试正文第6页').waitFor()
   assert.equal(pages.filter(x=>x==='/123/1.html').length,1)
   console.log('PASS pinned offline content survives cache clearing')
   await page.context().setOffline(false)
   await btn('书签').click()
   await page.locator('.pg .page-sheet').first().tap()
   switchQueries.length=0
   await btn('换源').click()
   await text('未找到书名完全一致的其他书源').waitFor()
   assert.equal(await page.locator('.source-cand').count(),0)
   assert.deepEqual(switchQueries,['测试'])
   await page.locator('.source-panel .panel-head button').click()
   switchResult='mismatch'
   await btn('换源').click()
   await btn('切换').click()
   await page.getByText(/详情页书名与原书不一致/).waitFor()
   assert.match((await shelf())[0].url,/123\/$/)
   await page.locator('.source-panel .panel-head button').click()
   switchResult='exact'
   await btn('换源').click()
   await btn('切换').waitFor()
   assert.equal(await page.locator('.source-cand').count(),1)
   assert.deepEqual(switchQueries,['测试','测试','测试'])
   await btn('切换').click()
   console.log('PASS exact reader title only, no broadening or mismatched detail')
   await text('换源后的第一章').first().waitFor()
   assert.match((await shelf())[0].lastReadUrl,/789\/7\.html$/)
   const notes=await page.evaluate(()=>JSON.parse(localStorage.getItem('zyyue.notes.v1')))
   assert.ok(notes.some(n=>n.bookmark&&n.bookUrl.endsWith('/789/')&&n.chapterUrl.endsWith('/789/7.html')))
   console.log('PASS source switch maps chapter number, progress and bookmark')
   await btn('返回').click()
   await page.goto(host+'#/mine')
   await page.emulateMedia({colorScheme:'dark'})
   await btn('跟随系统').click()
   await page.locator('.app-night').waitFor()
   await page.emulateMedia({colorScheme:'light'})
   await page.locator('.app-night').waitFor({state:'detached'})
   await page.goto(host+'#/stats')
   await page.locator('.calendar').waitFor()
   assert.ok(await page.locator('.calendar span').count()>=35)
   await page.goto(host+'#/notes')
   const png=page.waitForEvent('download')
   await btn('摘抄卡').first().click()
   assert.match((await png).suggestedFilename(),/\.png$/)
   console.log('PASS system dark mode, calendar and quote PNG')
   await page.goto(host+'#/')
   await page.evaluate(()=>{
     const prefs=JSON.parse(localStorage.getItem('zyyue.settings.v4'))
     localStorage.setItem('zyyue.settings.v4',JSON.stringify({...prefs,txtTitle:'卷#',replaceRules:'原句=替换',pageMode:'simulate',spread:true}))
   })
   await page.reload()
   await ready()
   const chapters=Array.from({length:1200},(_,i)=>'卷'+(i+1)+' 标题\n原句'+(i+1)+'行\n').join('')
   await page.locator('input[type=file]').setInputFiles({name:'千卷.txt',mimeType:'text/plain',buffer:Buffer.from(chapters+'长段。'.repeat(1600))})
   await text('已导入 1 本').waitFor()
   await page.locator('.book-open').filter({hasText:'千卷'}).click()
   await text('替换1行').first().waitFor()
   await page.evaluate(()=>{
     window.audioUrls=[]
     window.Audio=class {
       async play(){if(this.src?.startsWith('blob:')){window.audioUrls.push(this.src);window.mockAudio=this}}
       pause(){}
     }
   })
   await page.locator('.page-tap-center').tap()
   await btn('听书').click()
   await btn('开始朗读').click()
   await page.waitForFunction(()=>window.audioUrls.length===1)
   assert.equal(await page.locator('.tts-panel .advanced').count(),0)
   await btn('暂停').click()
   await btn('继续朗读').click()
   await page.waitForFunction(()=>window.audioUrls.length===2)
   assert.equal(await page.evaluate(()=>window.audioUrls[0]===window.audioUrls[1]),true)
   await page.evaluate(()=>window.mockAudio.onended())
   await page.waitForFunction(()=>window.audioUrls.length===3)
   await page.waitForFunction(()=>document.querySelector('.reader-top-title')?.textContent.includes('卷2 标题'))
   await page.evaluate(()=>window.dispatchEvent(new Event('reader-interrupt')))
   await page.waitForTimeout(200)
   await page.evaluate(()=>window.dispatchEvent(new CustomEvent('reader-control',{detail:'stop'})))
   console.log('PASS simulated speech resume, next chapter and interruption')
   await btn('目录').click()
   await page.locator('.virtual-toc').waitFor()
   assert.ok(await page.locator('.virtual-toc button').count()<=32)
   assert.equal(await page.locator('.reader-panel input').count(),0)
   await page.locator('.virtual-toc').evaluate(el=>el.scrollTop=el.scrollHeight)
   await page.locator('.virtual-toc button').filter({hasText:'卷1200 标题'}).click()
   await text('替换1200行').first().waitFor()
   await page.setViewportSize({width:1180,height:820})
   await page.waitForFunction(()=>document.querySelector('.spread .pg .article section:nth-child(2)')?.textContent?.length>0)
   await page.waitForTimeout(400)
   const bounds=await page.locator('.spread .pg .article section').first().evaluate(el=>el.getBoundingClientRect().width)
   assert.equal(bounds,590)
   await capture('tablet')
   console.log('PASS TXT chapter prefix, cleanup, virtual 1200 chapter TOC and landscape spread')
   await require('./discover.cjs')(page,host,capture)
   const current=require('../package.json').version
   const cors={'access-control-allow-origin':'*'}
   const unexpectedUpdates=[]
   await page.route(url=>['/api/update','/api/asset'].includes(url.pathname), r=>{
     unexpectedUpdates.push(new URL(r.request().url()).pathname)
     return r.abort()
   })
   let release={tag_name:'v'+current,assets:[]}
   await page.route('https://api.github.com/repos/tangxl00/zaixianyuedu/releases/latest', r=>
     release ? r.fulfill({json:release,headers:cors}) : r.abort())
   await page.goto(host+'#/mine')
   await page.locator('.update-primary').click()
   await page.locator('.update-ok').waitFor()
   assert.equal(await page.locator('.update-ok').innerText(),'已是最新版本 v'+current)
   release=null
   await page.locator('.update-primary').click()
   await page.locator('.update-msg').filter({hasText:'无法确认最新版本'}).waitFor()
   assert.equal(await page.locator('.update-ok').count(),0)

   const tag='v'+(Number(current.split('.')[0])+1)+'.0.0'
   const releases='https://github.com/tangxl00/zaixianyuedu/releases'
   const assets=['apk','ipa'].map(ext=>{
     const name='zaixianyuedu-'+tag+'.'+ext
     return {name,state:'uploaded',size:1024,browser_download_url:releases+'/download/'+tag+'/'+name}
   })
   release={tag_name:tag,assets}
   await page.evaluate(()=>{window.open=url=>{window.lastLink=url}})
   await page.locator('.update-primary').click()
   const download=page.locator('.update-actions .update-btn').first()
   await download.click()
   assert.equal(await page.evaluate(()=>window.lastLink),assets[1].browser_download_url)
   await btn('查看 GitHub 发布页').click()
   assert.equal(await page.evaluate(()=>window.lastLink),releases+'/tag/'+tag)
   // 即使上次找到新版，下载地址不符合本仓库的正式发布路径也要撤下按钮。
   release={tag_name:tag,assets:assets.map(a=>({...a,browser_download_url:'https://example.invalid/'+a.name}))}
   await page.locator('.update-primary').click()
   await page.locator('.update-msg').filter({hasText:'安装包尚未发布'}).waitFor()
   assert.equal(await page.locator('.update-panel,.tab-update-dot').count(),0)
   assert.deepEqual(unexpectedUpdates,[])
   console.log('PASS GitHub latest, downloads, missing files and offline state')

   const packUrl='https://files.invalid/book-sources.json'
   const source={...fixtureSources[0],id:'manual-test',bookSourceName:'导入测试源',bookSourceUrl:'https://source.invalid'}
   let requests=0
   await page.route(packUrl,r=>{
     requests++
     return r.fulfill({json:[source],headers:cors})
   })
   await page.goto(host+'#/sources')
   await page.reload()
   await ready()
   await page.locator('.sm-summary').waitFor()
   assert.deepEqual(await page.locator('.sm-name').allInnerTexts(),fixtureSources.map(s=>s.bookSourceName))
   assert.equal(requests,0)
   await require('./source-import.cjs')(page,source,packUrl,capture)
   await page.reload()
   await ready()
   await page.locator('.sm-name').filter({hasText:'本地更新'}).waitFor()
   assert.equal(await page.locator('.sm-name').count(),3)
   assert.equal(requests,2)
   assert.deepEqual(automaticSourceRequests,[])
   assert.deepEqual(unexpectedUpdates,[])
   console.log('PASS empty install, local upgrade, manual import persistence, no default source requests')
   assert.deepEqual(errors,[])
   await require('./legado.cjs')(browser)
 } catch(e) {
   await capture('failure')
   console.error((await page.locator('body').innerText()).slice(-400),pages.slice(-10))
   throw e
 } finally {await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
