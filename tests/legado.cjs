const assert = require('node:assert/strict')
const path = require('node:path')
const { buildSync } = require('esbuild')

module.exports = async function testLegado(browser) {
  const page = await browser.newPage()
  const content = buildSync({
    stdin: {
      contents: [
        "import * as engine from './booksource/engine'",
        "import * as sources from './booksource/registry'",
        "import { library } from './library'",
        "import { getBook, getToc, getContentChain, search, checkReadingCache, clearSourceCache } from './api'",
        'Object.assign(window, { engine, sources, library, getBook, getToc, getContentChain, search, checkReadingCache, clearSourceCache })'
      ].join('\n'),
      resolveDir: path.resolve('src'), loader: 'ts'
    },
    bundle: true, write: false, define: { 'import.meta.env': '{}' }
  }).outputFiles[0].text
  const host = 'https://rules.invalid/'
  const requests = []
  try {
    await page.route('**/*', route => {
      if (route.request().url() === host) return route.fulfill({ contentType: 'text/html', body: '<!doctype html>' })
      requests.push(route.request().url())
      return route.abort()
    })
    await page.goto(host)
    await page.addScriptTag({ content })
    const result = await page.evaluate(async () => {
      const { resolveSearchUrl, parseSearch, parseBookInfo, parseToc, parseContent } = window.engine
      const { initializeSources, planSourceImport, ALL_SOURCES, importSources, removeSources, sourceForUrl } = window.sources
      const base = 'https://books.invalid'
      const source = {
        bookSourceName: '测试小说', bookSourceUrl: base, enabled: false,
        searchUrl: '/find/?q={{key}}&p={{page}}, {"charset":"gbk"}',
        exploreUrl: '玄幻::/aa&&仙侠::/bb/{{page}}',
        ruleSearch: JSON.stringify({ bookList:'class.grid@tag.tr!0', name:'tag.a.0@text##《|》',
          bookUrl:'tag.a.0@href', coverUrl:'img@data-src' }),
        ruleBookInfo: { name: '[property=og:novel:book_name]@content' },
        ruleToc: { chapterList:'-id.toc@tag.a[!0,-1]', chapterUrl:'href', chapterName:'text' },
        ruleContent: { content:'id.body.0@textNodes', nextContentUrl:'a@href' }
      }
      await initializeSources()
      const stat = await importSources([source, source, { ...source, bookSourceType: 2 },
        { ...source, searchUrl: '/x?key={{key}},{"method":"POST"}' },
        { ...source, ruleContent:{content:'@js:java.ajax()'} }])
      await initializeSources()
      const s = ALL_SOURCES[0]
      const target = resolveSearchUrl(s, '西游记')
      const preview = input => planSourceImport([{ ...source, ...input }], []).next[0]
      const adapted = preview({
        searchUrl: '/s/?q={{java.encodeURI(key)}}<,&page={{page}}>&from={{(page-1)*15}}&size={{page*8}}',
        exploreUrl: '古典::/list/<,index_{{page}}.html>&&诗词::/poems?o={{24*(page-1)}}',
        ruleSearch: { bookList:'$.rows', name:'$.name', bookUrl:"$.id@js:'https://books.invalid/b/'+result" }
      })
      const templateUrl = resolveSearchUrl(adapted, 'a&b').url
      const idUrl = parseSearch('{"rows":[{"name":"红楼梦","id":7}]}', adapted)[0].bookUrl
      const path = parseBookInfo('<input id="book" data-id="23">', { ...s,
        ruleBookInfo: {tocUrl:'{{baseUrl}}/chapters?id={{@@#book@data-id}}'} }, base).tocUrl
      const clickRule = preview({ruleSearch:{bookList:'.book',name:'text',
        bookUrl:"@onclick@js:result.match(/\\('(.*?)', '', ''\\)/)[1]"}})
      const byAttr = parseSearch('<div class="book" onclick="openBook(\'/a/2\', \'\', \'\')">乙</div>' +
        '<div class="book" onclick="alert(1)">丙</div>', clickRule).map(b=>b.bookUrl)
      const lists = parseToc('<div class="aa bb"><a href="/1">一</a><a href="/3">三</a></div>' +
        '<div class="cc"><a href="/2">二</a></div>', {...s,
        ruleToc:{chapterList:'class.aa bb@a%%class.cc@a'}},base).chapters.map(c=>c.chapterName)
      const booklist = preview({ searchUrl:'', ruleSearch:{}, ruleExplore:{bookList:'ol a[href]'},
        exploreUrl:'外站::https://elsewhere.invalid/books&&名著::/books<,_{{page}}>' })
      const rejected = [
        { searchUrl:'/a?q={{key}}&p={{page + alert(1)}}' },
        { searchUrl:'/a?q={{key}}&p={{(page-1)*999999999}}' },
        { searchUrl:'/a?q={{java.get(key)}}' },
        { searchUrl:'',ruleSearch:{},ruleExplore:{bookList:'ol a'},exploreUrl:'外站:://elsewhere.invalid/' },
        { ruleBookInfo:{tocUrl:'{{baseUrl.replace("x","y")}}'} },
        { ruleSearch:{...adapted.ruleSearch,bookUrl:"$.id@js:'https://books.invalid/b/'+result+run()"} }
      ].filter(v=>preview(v)).length
      const upgraded = preview({bookSourceUrl:'http://books.example.com',
        searchUrl:'http://books.example.com/e/search/indexpage.php,{"method":"POST","body":"keyboard={key}&show=title&classid=0"}'})
      const templates = { templateUrl, idUrl, path, byAttr, lists, rejected,
        groups:adapted.exploreGroups.map(g=>g.url), upgraded:resolveSearchUrl(upgraded,'a&b'),
        index:[booklist.searchUrl,booklist.ruleSearch.localFilter,booklist.ruleSearch.name,booklist.ruleSearch.bookUrl] }
      const book = parseSearch('<table class=grid><tr><td>表头</td></tr><tr><td><a href="one">《西游记》</a><img data-src="/cover"></td></tr></table>', s, target.url)[0]
      const title = parseBookInfo('<meta property="og:novel:book_name" content="西游记">', s, base).name
      const toc = parseToc('<div id=toc><a>目录</a><a href="/1">一</a><a href="/2">二</a><a>尾</a></div>', s, base)
      const part = parseContent('<div id=body>上<br>下<script>BAD()</script><p>甲 &amp; 乙</p><i onclick="BAD()"></i></div><a href="javascript:BAD()">下章</a>',s,base)
      const json = { ...s, ruleSearch: { bookList: '$.items[*]', name:'$.n', bookUrl:'/book/{{$.id}}' },
        ruleContent: { content:'$..paragraphs[*]' } }
      const jsonBook = parseSearch('{"items":[{"n":"史记","id":39}]}', json)[0]
      const jsonPart = parseContent('{"data":{"paragraphs":["甲","乙"]}}', json, base)
      const xpath = parseSearch('<ul><li><a href="/z">甲</a></li></ul>',
        { ...s, ruleSearch: {bookList:'@XPath://li',name:'@XPath:.//a/text()',bookUrl:'@XPath:.//a/@href'} })[0]
      const large = planSourceImport(Array.from({ length: 120 }, (_, n) => ({
        ...source, enabled: true, bookSourceUrl: 'https://site' + n + '.invalid'
      })))
      const formSource = {
        ...source, enabled: true, bookSourceUrl: 'https://www.wtzw.com',
        searchUrl: "/modules/article/search.php,{'charset':'gbk','body':'searchkey={{key}}&page={{page}}&searchtype=all','method':'POST'}"
      }
      const form = resolveSearchUrl(formSource, '西游记&+')
      const encoded = resolveSearchUrl({ ...formSource,
        searchUrl: '/search.html,{"method":"POST","body":"s={{key}}"}' }, '甲=乙').body
      const invalidForms = [
        '/login', '/search/../login', 'https://elsewhere.invalid/search',
        'https://www.wtzw.com/search?token=secret', 'http://www.wtzw.com/search',
        '/search#bad'
      ].map(url => url + ',{"method":"POST","body":"keyword={{key}}"}').concat([
        '/search,{"method":"POST","body":"keyword={{key}}&action=login"}',
        '/search,{"method":"POST","body":"keyword={{key}}&keyword={{key}}"}',
        '/search,{"method":"POST","body":"keyword={{key}}","headers":{}}',
        '/search,{"method":"POST","body":"keyword={{js}}"}'
      ])
      const skippedForms = planSourceImport(invalidForms.map(searchUrl => ({...formSource, searchUrl})), []).stat.skipped
      await importSources([formSource])
      const calls = []
      const originalFetch = window.fetch
      window.fetch = async (url, opts) => {
        calls.push([url, opts.method, opts.body, opts.credentials, opts.redirect, opts.headers['Content-Type']])
        if (calls.length > 1) return new Response('', {status: 403})
        return new Response('<html><body><table class="grid"><tr><td>header</td></tr><tr><td><a href="/book/1">Book</a></td></tr></table></body></html>')
      }
      const books = await window.search('Book')
      const denied = await window.search('Forbidden')
      const tocSource = ALL_SOURCES.find(x => x.id !== s.id)
      tocSource.ruleToc = {chapterList: 'ol a', chapterName: 'text', chapterUrl: 'href', nextTocUrl: '.more@href'}
      const pages = []
      window.fetch = async url => {
        const raw = new URL(url, location.href).searchParams.get('url')
        const n = Number(new URL(raw).pathname.slice(1))
        pages.push(n)
        const next = n === 50 ? 'https://elsewhere.invalid/51' : '/' + (n+1)
        return new Response('<html><body><div>Table of contents</div><ol><li><a href="/ch/' + n +
          '">Chapter ' + n + '</a></li></ol><a class="more" href="' + next + '">Next page</a></body></html>')
      }
      const first = await window.getToc(tocSource.bookSourceUrl + '/1', tocSource.id)
      const final = await window.getToc(tocSource.bookSourceUrl + '/1', tocSource.id)
      const resumed = [first.chapters.length, first.nextUrl, final.chapters.length, final.nextUrl, pages]
      window.fetch = originalFetch
      await removeSources(ALL_SOURCES.filter(x => x.id !== s.id).map(x => x.id))
      const post = { form, encoded, skippedForms, calls, names: books.map(x => x.name), denied: denied.length }
      const url = base + '/one'
      localStorage.setItem('zyyue.shelf.v1', JSON.stringify([{url,name:title,author:'甲',coverUrl:''}]))
      await window.library('downloads','put','toc:' + url,toc)
      await window.library('downloads','put',base + '/2',part)
      await removeSources([s.id])
      await initializeSources()
      let missing = false
      try { sourceForUrl(url) } catch { missing = true }
      const savedToc = await window.getToc(url, s.id)
      const saved = await window.getContentChain(savedToc.chapters[0].chapterUrl, s.id)
      const savedInfo = await window.getBook(url,s.id)
      return {stat, templates, post, resumed, url:target.url, enabled:s.enabledDefault, groups:s.exploreGroups.map(g=>g.url),
        book:[book.name,book.bookUrl,book.coverUrl], title, names:toc.chapters.map(c=>c.chapterName), part,
        json:[jsonBook.name,jsonBook.bookUrl,jsonPart.content], xpath:[xpath.name,xpath.bookUrl],
        remaining:ALL_SOURCES.length, missing, saved:saved.content, savedTitle:savedInfo.name,
        bulkEnabled:large.next.filter(x=>x.enabledDefault).length }
    })
    assert.deepEqual(result.stat, {added:1, updated:0, skipped:4})
    assert.deepEqual(result.templates, {
      templateUrl:'https://books.invalid/s/?q=a%26b&from=0&size=8',
      idUrl:'https://books.invalid/b/7', path:'https://books.invalid/chapters?id=23',
      byAttr:['https://books.invalid/a/2'], lists:['一','二','三'], rejected:0,
      groups:['/list/','/poems?o=0'],
      upgraded:{url:'https://books.example.com/e/search/indexpage.php',charset:'utf-8',body:'keyboard=a%26b&show=title&classid=0'},
      index:['/books','true','text','href']
    })
    assert.deepEqual(result.resumed, [48, 'https://www.wtzw.com/49', 50, '', Array.from({length: 50}, (_, i) => i + 1)])
    assert.deepEqual(result.post, {
      form: {url:'https://www.wtzw.com/modules/article/search.php', charset:'gbk', body:'searchkey=%CE%F7%D3%CE%BC%C7%26%2B&page=1&searchtype=all'},
      encoded: 's=%E7%94%B2%3D%E4%B9%99', skippedForms: 10, names: ['Book'], denied: 0,
      calls: ['Book','Forbidden'].map(q => ['https://www.wtzw.com/modules/article/search.php','POST',
        'searchkey=' + q + '&page=1&searchtype=all','omit','error','application/x-www-form-urlencoded'])
    })
    assert.equal(result.enabled, false)
    assert.equal(result.url, 'https://books.invalid/find/?q=%CE%F7%D3%CE%BC%C7&p=1')
    assert.deepEqual(result.groups, ['/aa','/bb/1'])
    assert.deepEqual(result.book, ['西游记','https://books.invalid/find/one','https://books.invalid/cover'])
    assert.equal(result.title, '西游记')
    assert.deepEqual(result.names, ['二','一'])
    assert.deepEqual(result.part, { title:'', content:'<p>上</p><p>下</p><p>甲 &amp; 乙</p>', nextUrl:'' })
    assert.deepEqual(result.json, ['史记','https://books.invalid/book/39','<p>甲</p><p>乙</p>'])
    assert.deepEqual(result.xpath, ['甲','https://books.invalid/z'])
    assert.equal(result.bulkEnabled, 0)
    assert.equal(result.remaining, 0)
    assert.equal(result.missing, true)
    assert.equal(result.saved, result.part.content)
    assert.equal(result.savedTitle, result.title)
    const filtered = await page.evaluate(async () => {
      const {importSources} = window.sources
      await importSources([{
        bookSourceName:'名著', bookSourceUrl:'https://books.invalid', enabled:true,
        exploreUrl:'名著::/books', ruleExplore:{bookList:'ol a[href]'},
        ruleToc:{chapterList:'a'}, ruleContent:{content:'p'}
      }])
      window.clearSourceCache()
      let fetched = 0
      window.fetch = async () => {
        fetched++
        return new Response('<html><head><title>Chinese classics</title></head><body><ol><li><a href="/1">西游记</a></li><li><a href="/2">红楼梦</a></li></ol></body></html>')
      }
      const query = async key => [(await window.search(key)).map(x=>x.name), fetched]
      const matches = [await query('西游'), await query('红楼'), await query('不存在')]
      await window.checkReadingCache(true)
      return matches.concat([await query('红楼')])
    })
    assert.deepEqual(filtered, [[['西游记'],1],[['红楼梦'],1],[[],1],[['红楼梦'],2]])
    await page.reload()
    await page.evaluate(() => {
      localStorage.clear()
      window.CapacitorCustomPlatform = {name:'ios'}
      window.Capacitor = {
        PluginHeaders:[{name:'CapacitorHttp',methods:['post','get'].map(name=>({name,rtype:'promise'}))}],
        nativePromise:async (plugin,method,options) => {
          const {calls,location,status,second} = window.reply
          calls.push([method,options.url,options.disableRedirects,options.data || ''])
          if (method === 'post') return {status,headers:{location},data:''}
          const data = '<html><head><title>Search results</title></head><body><h1>Matches</h1><ol><li><a href="book">Book</a></li></ol></body></html>'
          return {status:second,headers:{Location:location},data}
        }
      }
    })
    await page.addScriptTag({content})
    const redirects = await page.evaluate(async () => {
      const output = []
      const valid = '/e/search/result/?searchid=15'
      for (const [status, location, second] of [[302,valid,200], [303,valid,302], [307,valid,200],
        [301,'https://other.example.com'+valid,200], [302,valid+'&more=1',200]]) {
        const base = 'https://site' + output.length + '.example.com'
        await window.sources.importSources([{
          bookSourceName:'测试跳转', bookSourceUrl:base, enabled:true,
          searchUrl:'/e/search/indexpage.php,{"method":"POST","body":"keyboard={{key}}"}',
          ruleSearch:{bookList:'ol a',name:'text',bookUrl:'href'},
          ruleToc:{chapterList:'a'}, ruleContent:{content:'p'}
        }])
        window.clearSourceCache()
        window.reply = {calls:[],status,location,second}
        const books = await window.search('Book')
        output.push([window.reply.calls,books.map(b=>b.bookUrl)])
        await window.sources.removeSources(window.sources.ALL_SOURCES.map(x=>x.id))
      }
      return output
    })
    for (let i=0;i<5;i++) {
      const base = 'https://site' + i + '.example.com'
      const calls = [['post',base+'/e/search/indexpage.php',true,'keyboard=Book']]
      if (i<2) calls.push(['get',base+'/e/search/result/?searchid=15',true,''])
      assert.deepEqual(redirects[i],[calls,i===0?[base+'/e/search/result/book']:[]])
    }
    assert.deepEqual(requests, [])
    console.log('PASS Legado GET/POST, native redirects, local book lists, HTML, GBK, XPath, JSON, persistence, removal and downloaded chapters')
  } finally { await page.close() }
}
