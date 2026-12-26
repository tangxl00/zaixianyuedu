const assert = require('node:assert/strict')

module.exports = async function testDiscover(page, host, capture) {
  const names = ['云深见鹿', '山河入梦', '长安有时雨', '北方小镇', '雾岛来信', '海风经过旧邮局',
    '看不见的列车', '春日手札', '旧城灯火', '暮色穿过长街', '归山', '风起南城']
  const books = names.map((name, i) => ({
    name, author: ['林舟', '月白', '江芷', '青山客', '陆青', '季南'][i % 6], kind: '玄幻',
    coverUrl: i === 1 ? 'https://covers.invalid/missing.jpg' : '',
    sourceId: 'suduguu', sourceName: '速读谷', bookUrl: 'https://www.sudugu520.com/' + (201 + i) + '/',
    status: i % 3 === 0 ? '已完结' : '连载中', wordCount: '82万字', lastChapter: '第九章 新月',
    updateTime: '2026-11-' + (10 + i), published: '2026-10-' + (10 + i), popularity: 100 - i
  }))
  const groups = {xuanhuan:books.map((_,i)=>i), xianxia:[4,1,10,3,6,9], dushi:[0,3,5,8,9,11],
    lishi:[2,3,5], junshi:[3,8,0], kehuan:[6,7,8], yanqing:[7,9,11]}
  const items = list => list.map(b => '<div class="item"><a><img src="' + b.coverUrl + '"></a>' +
    '<div class="itemtxt"><h3><a href="' + b.bookUrl + '">' + b.name + '</a></h3><p><a>' +
    b.author + '</a></p>' + b.status + ' 发布：' + b.published + ' 更新：' + b.updateTime +
    ' 人气：' + b.popularity + '</div></div>').join('')
  await page.route(url => url.hostname === 'www.sudugu520.com' || url.hostname === 'www.quanben.io' || url.pathname === '/api/raw', route => {
    const request = new URL(route.request().url())
    const target = new URL(request.searchParams.get('url') || request)
    const file = target.pathname
    const slug=file.replace(/^\/(c\/)?/,'').replace(/(\.html|\/)$/,'')
    const list = (groups[slug] || []).map(i=>books[i])
    if (target.hostname === 'www.quanben.io') {
      const body = list.filter(b=>books.indexOf(b)<5).map(b=>'<div class="list2"><h3><a href="/n/'+books.indexOf(b)+'/">全本'+b.name+'</a></h3><p><span itemprop="author">'+b.author+'</span></p>'+b.status+' 发布：'+b.published+' 人气：'+b.popularity+'</div>').join('')
      return route.fulfill({body,contentType:'text/html;charset=utf-8',headers:{'access-control-allow-origin':'*'}})
    }
    const b = books.find(x => new URL(x.bookUrl).pathname === file)
    const body = b ? '<div class="itemtxt"><h1><a>' + b.name + '</a></h1></div>' :
      '<div class="container">' + items(list) + '</div>'
    return route.fulfill({body, contentType:'text/html;charset=utf-8', headers:{'access-control-allow-origin':'*'}})
  })
  await page.setViewportSize({width:390, height:844})
  await page.evaluate(() => {
    localStorage.removeItem('zyyue.blocked')
    localStorage.setItem('zyyue.discoverSource.v1','suduguu')
  })
  await page.goto(host + '#/discover')
  const cards = page.locator('.discover-grid .book-open')
  const click = name => page.getByRole('button',{name, exact:true}).click()
  const checkGrid = async columns => {
    await cards.first().waitFor()
    const layout = await page.locator('.discover-grid').evaluate(grid => {
      const rects = Array.from(grid.children, cell => cell.querySelector('.book-cover').getBoundingClientRect())
      return {
        count:rects.filter(r=>r.top===rects[0].top).length,
        uniform:rects.every(r=>r.width>0 && Math.abs(r.height/r.width-4/3)<0.01),
        fits:document.documentElement.scrollWidth<=innerWidth && rects.every(r=>r.left>=0 && r.right<=innerWidth)
      }
    })
    assert.deepEqual(layout,{count:columns,uniform:true,fits:true})
    assert.equal(await page.locator('.discover-page .book-row').count(),0)
  }
  await cards.nth(11).waitFor()
  await checkGrid(3)
  assert.equal(await cards.count(),12)
  await cards.nth(1).locator('.art-cover').waitFor()
  await page.evaluate(()=>document.fonts.ready)
  await page.evaluate(()=>window.scrollTo(0,0))
  const menus=page.locator('.discover-triggers')
  const dropdown=page.locator('.discover-dropdown')
  const triggers = menus.locator('.discover-trigger')
  const labels = () => triggers.allTextContents()
  const choose = async (menu, option) => {
    await click(menu)
    await dropdown.getByRole('button',{name:option,exact:true}).click()
    await dropdown.waitFor({state:'detached'})
    await page.locator('.discover-page .loading').waitFor({state:'detached'})
  }
  const checkMenu = async menu => {
    const first = await cards.first().boundingBox()
    await click(menu)
    assert.equal(await dropdown.count(),1)
    assert.equal((await cards.first().boundingBox()).y,first.y)
    assert.ok(await dropdown.evaluate(panel => {
      const parent=panel.parentElement.querySelector('.discover-trigger').getBoundingClientRect()
      const box=panel.getBoundingClientRect()
      const items=Array.from(panel.querySelectorAll('button'), button=>button.getBoundingClientRect())
      return box.left>=0 && box.right<=innerWidth && box.bottom<=innerHeight &&
        Math.abs(box.left-parent.left)<1 && Math.abs(box.width-parent.width)<1 &&
        box.top>=parent.bottom && box.top-parent.bottom<=12 &&
        items.every((r,i)=>r.height>=44 && r.left===items[0].left && (!i || r.top>=items[i-1].bottom))
    }))
  }
  assert.equal(await triggers.count(),3)
  assert.deepEqual(await labels(),['速读谷','热门','玄幻'])
  assert.equal(await page.locator('.mood-tags,.category-tabs,.category-scroll,.discover-modes').count(),0)
  await capture('discover')
  for (const [menu,items,photo] of [
    ['书源',['速读谷','全本小说网'],'discover-source'],
    ['推荐',['热门','新书','完结'],'discover-recommend'],
    ['分类',['玄幻','仙侠','都市','历史','军事','科幻','言情'],'discover-category']
  ]) {
    await checkMenu(menu)
    assert.deepEqual(await dropdown.locator('button').allTextContents(),items)
    assert.equal(await dropdown.locator('button[aria-pressed=true]').count(),1)
    await capture(photo)
  }
  await page.keyboard.press('Escape')
  assert.equal(await dropdown.count(),0)
  await choose('推荐','完结')
  assert.deepEqual(await labels(),['速读谷','完结','玄幻'])
  assert.equal(await cards.count(),4)
  await capture('discover-finished')
  await click('分类')
  await capture('discover-pick-genre')
  await dropdown.getByRole('button',{name:'仙侠',exact:true}).click()
  await cards.first().locator('strong').getByText(names[3],{exact:true}).waitFor()
  await checkGrid(3)
  assert.deepEqual(await labels(),['速读谷','完结','仙侠'])
  assert.deepEqual(await cards.locator('strong').allTextContents(),[names[3],names[6],names[9]])
  assert.ok(page.url().includes('recommend=') && page.url().includes('category='))
  await capture('discover-genre')
  await click('推荐')
  await capture('discover-pick-recommend')
  await dropdown.getByRole('button',{name:'新书',exact:true}).click()
  await checkGrid(3)
  assert.deepEqual(await labels(),['速读谷','新书','仙侠'])
  assert.ok(page.url().includes('recommend=') && page.url().includes('category='))
  assert.deepEqual(await cards.locator('strong').allTextContents(),[10,9,6,4,3,1].map(i=>names[i]))
  await capture('discover-new')
  console.log('PASS vertical dropdowns and independent recommendation / category selection')
  await choose('书源','全本小说网')
  await cards.first().locator('strong').getByText('全本'+names[4],{exact:true}).waitFor()
  await checkGrid(3)
  assert.deepEqual(await labels(),['全本小说网','新书','仙侠'])
  assert.deepEqual(await cards.locator('strong').allTextContents(),[4,3,1].map(i=>'全本'+names[i]))
  await choose('推荐','完结')
  assert.deepEqual(await labels(),['全本小说网','完结','仙侠'])
  assert.deepEqual(await cards.locator('strong').allTextContents(),['全本'+names[3]])
  await choose('分类','都市')
  await cards.locator('strong').getByText('全本'+names[0],{exact:true}).waitFor()
  assert.deepEqual(await labels(),['全本小说网','完结','都市'])
  assert.equal(await cards.count(),2)
  await choose('书源','速读谷')
  await cards.locator('strong').getByText(names[0],{exact:true}).waitFor()
  await checkGrid(3)
  assert.equal(await cards.count(),3)
  assert.deepEqual(await labels(),['速读谷','完结','都市'])
  await capture('discover-selected')
  await cards.first().click()
  await page.locator('.detail h1').getByText(names[0]).waitFor()
  await click('返回')
  await checkGrid(3)
  assert.deepEqual(await labels(),['速读谷','完结','都市'])
  await choose('推荐','热门')
  assert.equal(await cards.count(),6)
  await choose('分类','玄幻')
  await cards.nth(11).waitFor()
  assert.equal(await cards.count(),12)
  await click('书源')
  await click('书源')
  assert.equal(await dropdown.count(),0)
  await click('推荐')
  const cover=await cards.first().boundingBox()
  await page.mouse.click(cover.x+10,cover.y+20)
  await dropdown.waitFor({state:'detached'})
  assert.ok(page.url().includes('#/discover'))
  await triggers.nth(2).press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.evaluate(()=>document.activeElement.innerText),'仙侠')
  await page.keyboard.press('Escape')
  assert.equal(await dropdown.count(),0)
  for(const [width,height,columns] of [[320,680,3],[600,900,4],[768,1024,5],[1180,820,6]]){
    await page.setViewportSize({width,height})
    await checkGrid(columns)
    if(width===768)await capture('discover-tablet')
    for (const label of ['书源','推荐','分类']) await checkMenu(label)
    await page.keyboard.press('Escape')
  }
  await page.setViewportSize({width:390,height:844})
  console.log('PASS changing source, navigation, outside tap, keyboard and 320–1180px dropdowns')
  const extra = {...books[0],sourceId:'other',sourceName:'第二书源',bookUrl:books[0].bookUrl+'?from=2'}
  await page.evaluate(results=>localStorage.setItem('zyyue.discoverSearch.v1', JSON.stringify({
    query:'小说',sourceId:'suduguu',filter:'all',results,at:Date.now()
  })),[...books,extra])
  await page.goto(host+'#/discover?q='+encodeURIComponent('小说'))
  await page.reload()
  await page.locator('.splash').waitFor({state:'detached'})
  const rows = page.locator('.result-list .book-open')
  async function checkResults() {
    await rows.nth(11).waitFor()
    assert.equal(await rows.count(),12)
    assert.equal(await page.locator('.discover-grid, .discover-triggers, .search-filters, .source-tabs').count(),0)
    assert.equal(await page.getByText(/的搜索结果|返回分类|全部状态|不限字数|全部分类/).count(),0)
    assert.equal(await page.locator('.result-summary').innerText(),'共 12 本')
    assert.equal(await rows.evaluateAll(els => {
      const boxes = els.map(el => el.getBoundingClientRect())
      return boxes.every((box,i) => (!i || box.top >= boxes[i-1].bottom) &&
        box.left === boxes[0].left && box.right <= innerWidth && box.width > 0)
    }),true)
  }
  await checkResults()
  await capture('discover-search')
  const options=page.locator('.discover-options').first()
  assert.equal(await options.innerText(),'2 个书源')
  await options.click()
  const dialog=page.getByRole('dialog')
  await dialog.waitFor()
  assert.doesNotMatch(await dialog.innerText(),/不感兴趣|屏蔽此书|屏蔽作者/)
  await capture('discover-options')
  await dialog.getByText('第二书源').click()
  await page.waitForURL(/book\?.*sourceId=other/)
  await click('返回')
  await checkResults()
  await options.click()
  await click('取消')
  await dialog.waitFor({state:'detached'})
  for(const width of [320,768,1180,390]){
    await page.setViewportSize({width,height:844})
    await checkResults()
  }
  // 兼容用户在旧版已经设置的屏蔽，弹窗不再提供增加屏蔽的操作。
  await page.evaluate(()=>localStorage.setItem('zyyue.blocked',JSON.stringify(['书名 云深见鹿'])))
  await page.reload()
  await page.locator('.splash').waitFor({state:'detached'})
  await rows.nth(10).waitFor()
  assert.equal(await rows.count(),11)
  await click('恢复屏蔽')
  await checkResults()
  await click('清除搜索')
  await checkGrid(3)
  assert.equal(await page.locator('.discover-search-input').inputValue(),'')
  assert.equal(await page.evaluate(()=>localStorage.getItem('zyyue.discoverSearch.v1')),null)
  console.log('PASS Discover categories, rankings, grid, list, source selection, legacy hidden books and clear search')
}
