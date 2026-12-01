import type { RuleSet } from './engine'

// 统一书源注册表：每个书源带稳定 id、繁体标记与Legado规则。
// enabled 默认由 store 的 bookSourceEnabled 覆盖；这里给出出厂默认。
export interface BookSource extends RuleSet {
  id: string
  bookSourceName: string
  bookSourceGroup: string
  bookSourceComment: string
  traditional?: boolean
  enabledDefault: boolean
  exploreGroups?: { name: string; url: string }[]
  header?: string
  bookUrlPattern?: string
  // 开发期已验证站点在线（服务端可正常抓取首页）。当本机网络路径超时时，
  // 延迟检测降级为「网络受限」而不是误报「不可达」。
  fallbackOnline?: boolean
}

const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36'

// 速读谷：当前主力源，UTF-8 搜索。
const suduguu: BookSource = {
  id: 'suduguu',
  bookSourceName: '速读谷',
  bookSourceUrl: 'https://www.sudugu520.com',
  bookSourceGroup: '小说',
  bookSourceComment: '主力源，搜索 UTF-8，分类齐全，章节含同章分页。',
  enabledDefault: true,
  header: JSON.stringify({ 'User-Agent': UA, Referer: 'https://www.sudugu520.com/' }),
  bookUrlPattern: 'www\\.sudugu520\\.com/[0-9]+/',
  searchUrl: '/i/sor.aspx?key={{key}}',
  exploreGroups: [
    { name: '玄幻', url: '/xuanhuan/' }, { name: '仙侠', url: '/xianxia/' },
    { name: '都市', url: '/dushi/' }, { name: '历史', url: '/lishi/' },
    { name: '军事', url: '/junshi/' }, { name: '科幻', url: '/kehuan/' },
    { name: '言情', url: '/yanqing/' }
  ],
  ruleSearch: {
    bookList: '@css:div.container > div.item',
    name: '@css:.itemtxt h3 a@text',
    author: '@css:.itemtxt p a@text##作者[：:]?##',
    kind: 'class.itemtxt@tag.span.1@text',
    wordCount: '', lastChapter: 'class.itemtxt@tag.ul@tag.li.0@tag.a@text', intro: '',
    coverUrl: '@css:div.item > a > img@src', bookUrl: '@css:.itemtxt h3 a@href'
  },
  ruleExplore: {
    bookList: '@css:div.container > div.item',
    name: '@css:.itemtxt h3 a@text',
    author: '@css:.itemtxt p a@text##作者[：:]?##',
    kind: 'class.itemtxt@tag.span.1@text',
    wordCount: '', lastChapter: 'class.itemtxt@tag.ul@tag.li.0@tag.a@text', intro: '',
    coverUrl: '@css:div.item > a > img@src', bookUrl: '@css:.itemtxt h3 a@href'
  },
  ruleBookInfo: {
    init: '', name: '@css:.itemtxt h1 a@text',
    author: '@css:.itemtxt p a@text##作者[：:]?##',
    kind: 'class.itemtxt@tag.span.1@text', wordCount: '@css:.itemtxt h1 i@text',
    lastChapter: 'class.itemtxt@tag.ul@tag.li.0@tag.a@text',
    intro: '@css:div.des.bb > p@text', coverUrl: '@css:div.item > a > img@src', tocUrl: ''
  },
  ruleToc: { chapterList: '@css:#list li', chapterName: '@css:a@text', chapterUrl: '@css:a@href', nextTocUrl: '' },
  ruleContent: {
    content: '@css:div.con@html', title: '@css:div.submenu h1@text##.*?>\\s*##',
    nextContentUrl: '@css:div.prenext > span:last-child > a@href', webJs: '', sourceRegex: '', replaceRegex: ''
  }
}

// 全本小说网：简体，结构与 suduguu 不同，使用 list2/list3 体系。
const quanben: BookSource = {
  id: 'quanben',
  bookSourceName: '全本小说网',
  bookSourceUrl: 'https://www.quanben.io',
  bookSourceGroup: '小说',
  bookSourceComment: '简体源，搜索 /index.php?c=book&a=search&keywords=，书籍 /n/{slug}/，目录 list.html。',
  enabledDefault: true,
  header: JSON.stringify({ 'User-Agent': UA, Referer: 'https://www.quanben.io/' }),
  bookUrlPattern: 'quanben\\.io/n/',
  searchUrl: '/index.php?c=book&a=search&keywords={{key}}',
  exploreGroups: [
    { name: '玄幻', url: '/c/xuanhuan.html' }, { name: '仙侠', url: '/c/xianxia.html' },
    { name: '都市', url: '/c/dushi.html' }, { name: '历史', url: '/c/lishi.html' },
    { name: '军事', url: '/c/junshi.html' }, { name: '科幻', url: '/c/kehuan.html' },
    { name: '言情', url: '/c/yanqing.html' }
  ],
  ruleSearch: {
    bookList: '@css:div.list2',
    name: '@css:h3 a@text',
    author: '@css:p span[itemprop=author]@text',
    kind: '', wordCount: '', lastChapter: '', intro: '@css:p[itemprop=description]@text',
    coverUrl: '@css:img@src', bookUrl: '@css:h3 a@href'
  },
  ruleExplore: {
    bookList: '@css:div.list2',
    name: '@css:h3 a@text',
    author: '@css:p span[itemprop=author]@text',
    kind: '', wordCount: '', lastChapter: '', intro: '@css:p[itemprop=description]@text',
    coverUrl: '@css:img@src', bookUrl: '@css:h3 a@href'
  },
  ruleBookInfo: {
    init: '', name: '@css:h1@text',
    author: '@css:div.list2 p span[itemprop=author]@text',
    kind: '@css:div.list2 p span[itemprop=category]@text', wordCount: '', lastChapter: '',
    intro: '@css:div.description p@text', coverUrl: '@css:div.list2 img@src',
    tocUrl: '@css:div.tool_button a.button.s1@href'
  },
  ruleToc: { chapterList: '@css:ul.list3 li', chapterName: '@css:a@text', chapterUrl: '@css:a@href', nextTocUrl: '' },
  ruleContent: {
    content: '@css:div#content@html', title: '@css:h1.headline@text',
    nextContentUrl: '@css:div.list_page a[rel=next]@href', webJs: '', sourceRegex: '', replaceRegex: ''
  }
}

// 笔趣阁（biquge.tw）：繁体站，正文转简体。搜索走 /search.php。
const biquge: BookSource = {
  id: 'biquge',
  bookSourceName: '笔趣阁',
  bookSourceUrl: 'https://www.biquge.tw',
  bookSourceGroup: '小说',
  bookSourceComment: '繁体源，展示时转简体；搜索 /search.php?keyword=，书籍 /book/{id}.html。',
  traditional: true,
  enabledDefault: false,
  fallbackOnline: true,
  header: JSON.stringify({ 'User-Agent': UA, Referer: 'https://www.biquge.tw/' }),
  bookUrlPattern: 'biquge\\.tw/book/',
  searchUrl: '/search.php?keyword={{key}}',
  exploreGroups: [
    { name: '玄幻', url: '/xuanhuan/' }, { name: '仙侠', url: '/xianxia/' },
    { name: '都市', url: '/dushi/' }, { name: '历史', url: '/lishi/' },
    { name: '军事', url: '/junshi/' }, { name: '科幻', url: '/kehuan/' },
    { name: '言情', url: '/yanqing/' }
  ],
  ruleSearch: {
    bookList: '@css:div.result-item, div.book-item, ul.list li, div.item',
    name: '@css:h3 a@text, h2 a@text, a@text',
    author: '@css:p.author@text, span.author@text',
    kind: '', wordCount: '', lastChapter: '', intro: '@css:p.intro@text',
    coverUrl: '@css:img@src', bookUrl: '@css:h3 a@href, h2 a@href, a@href'
  },
  ruleExplore: {
    bookList: '@css:div.result-item, div.book-item, ul.list li, div.item',
    name: '@css:h3 a@text, h2 a@text, a@text',
    author: '@css:p.author@text, span.author@text',
    kind: '', wordCount: '', lastChapter: '', intro: '@css:p.intro@text',
    coverUrl: '@css:img@src', bookUrl: '@css:h3 a@href, h2 a@href, a@href'
  },
  ruleBookInfo: {
    init: '', name: '@css:h1@text',
    author: '@css:span.author@text, p.author@text', kind: '', wordCount: '', lastChapter: '',
    intro: '@css:div.intro@text, div.description@text',
    coverUrl: '@css:img@src', tocUrl: ''
  },
  ruleToc: { chapterList: '@css:ul.chapter-list li, #list li, div.chapter-list li', chapterName: '@css:a@text', chapterUrl: '@css:a@href', nextTocUrl: '' },
  ruleContent: {
    content: '@css:#content@html, div.content@html', title: '@css:h1@text',
    nextContentUrl: '@css:a[rel=next]@href', webJs: '', sourceRegex: '', replaceRegex: ''
  }
}

// 小说狂人（czbooks.net）：繁体站，正文转简体。详情 /n/{id}，章节 /n/{id}/{cid}。
const czbooks: BookSource = {
  id: 'czbooks',
  bookSourceName: '小说狂人',
  bookSourceUrl: 'https://czbooks.net',
  bookSourceGroup: '小说',
  bookSourceComment: '繁体源，展示时转简体；书籍 /n/{id}，章节链接带 chapterNumber。',
  traditional: true,
  enabledDefault: false,
  header: JSON.stringify({ 'User-Agent': UA, Referer: 'https://czbooks.net/' }),
  bookUrlPattern: 'czbooks\\.net/n/',
  searchUrl: '/search?q={{key}}',
  exploreGroups: [
    { name: '玄幻', url: '/c/normal' }, { name: '仙侠', url: '/c/xianxia' },
    { name: '都市', url: '/c/dushi' }, { name: '历史', url: '/c/lishi' },
    { name: '军事', url: '/c/junshi' }, { name: '科幻', url: '/c/kehuan' },
    { name: '言情', url: '/c/yanqing' }
  ],
  ruleSearch: {
    bookList: '@css:ul li, div.book-item, div.item',
    name: '@css:a[href*="/n/"]@text', author: '@css:a[href*="/a/"]@text',
    kind: '', wordCount: '', lastChapter: '', intro: '',
    coverUrl: '@css:img@src', bookUrl: '@css:a[href*="/n/"]@href'
  },
  ruleExplore: {
    bookList: '@css:ul li, div.book-item, div.item',
    name: '@css:a[href*="/n/"]@text', author: '@css:a[href*="/a/"]@text',
    kind: '', wordCount: '', lastChapter: '', intro: '',
    coverUrl: '@css:img@src', bookUrl: '@css:a[href*="/n/"]@href'
  },
  ruleBookInfo: {
    init: '', name: '@css:h1@text',
    author: '@css:a[href*="/a/"]@text', kind: '', wordCount: '', lastChapter: '',
    intro: '@css:div.intro@text, div.description@text, p@text',
    coverUrl: '@css:img@src', tocUrl: ''
  },
  ruleToc: { chapterList: '@css:a[href*="chapterNumber="]', chapterName: '@css:a@text', chapterUrl: '@css:a@href', nextTocUrl: '' },
  ruleContent: {
    content: '@css:div.chapter-content@html, div#content@html, article@html',
    title: '@css:h1@text', nextContentUrl: '@css:a[rel=next]@href, a[href*="chapterNumber="]@href',
    webJs: '', sourceRegex: '', replaceRegex: ''
  }
}

// 天网小说（twkan.com）：繁体站，Cloudflare 保护，默认关闭，用户按需启用。
const twkan: BookSource = {
  id: 'twkan',
  bookSourceName: '天网小说',
  bookSourceUrl: 'https://twkan.com',
  bookSourceGroup: '小说',
  bookSourceComment: '繁体源，展示时转简体；站点有 Cloudflare 校验，延迟高可关闭。',
  traditional: true,
  enabledDefault: false,
  header: JSON.stringify({ 'User-Agent': UA, Referer: 'https://twkan.com/' }),
  bookUrlPattern: 'twkan\\.com/',
  searchUrl: '/search?q={{key}}',
  exploreGroups: [
    { name: '玄幻', url: '/category/xuanhuan' }, { name: '仙侠', url: '/category/xianxia' },
    { name: '都市', url: '/category/dushi' }, { name: '历史', url: '/category/lishi' },
    { name: '军事', url: '/category/junshi' }, { name: '科幻', url: '/category/kehuan' },
    { name: '言情', url: '/category/yanqing' }
  ],
  ruleSearch: {
    bookList: '@css:div.book-item, ul.list li, div.item',
    name: '@css:h3 a@text, h2 a@text', author: '@css:span.author@text, p.author@text',
    kind: '', wordCount: '', lastChapter: '', intro: '',
    coverUrl: '@css:img@src', bookUrl: '@css:h3 a@href, h2 a@href'
  },
  ruleExplore: {
    bookList: '@css:div.book-item, ul.list li, div.item',
    name: '@css:h3 a@text, h2 a@text', author: '@css:span.author@text, p.author@text',
    kind: '', wordCount: '', lastChapter: '', intro: '',
    coverUrl: '@css:img@src', bookUrl: '@css:h3 a@href, h2 a@href'
  },
  ruleBookInfo: {
    init: '', name: '@css:h1@text', author: '@css:span.author@text',
    kind: '', wordCount: '', lastChapter: '', intro: '@css:div.intro@text',
    coverUrl: '@css:img@src', tocUrl: ''
  },
  ruleToc: { chapterList: '@css:ul.chapter-list li, #list li, ul li', chapterName: '@css:a@text', chapterUrl: '@css:a@href', nextTocUrl: '' },
  ruleContent: {
    content: '@css:#content@html, div.content@html, article@html',
    title: '@css:h1@text', nextContentUrl: '@css:a[rel=next]@href',
    webJs: '', sourceRegex: '', replaceRegex: ''
  }
}

export const ALL_SOURCES: BookSource[] = [suduguu, quanben, biquge, czbooks, twkan]

export function getSourceById(id: string): BookSource | undefined {
  return ALL_SOURCES.find(s => s.id === id)
}

// 按书籍 URL 反向匹配书源（详情页 / 目录 / 正文共用）。
export function sourceForUrl(url: string): BookSource {
  for (const s of ALL_SOURCES) {
    if (s.bookUrlPattern) {
      try {
        if (new RegExp(s.bookUrlPattern).test(url)) return s
      } catch (e) { /* ignore */ }
    }
    const host = (() => { try { return new URL(s.bookSourceUrl).host } catch { return '' } })()
    if (host && url.includes(host)) return s
  }
  return suduguu
}
