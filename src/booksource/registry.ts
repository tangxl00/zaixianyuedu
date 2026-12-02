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

// 仅保留端到端检测可用的小说书源（2026-12-02）：笔趣阁超时、小说狂人/天网小说 IPv6+Cloudflare 403 已移除。
export const ALL_SOURCES: BookSource[] = [suduguu, quanben]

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
