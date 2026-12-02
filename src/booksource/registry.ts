import type { RuleSet } from './engine'
import { loadCustomSources, saveCustomSources } from './custom'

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
  exploreUrl?: string
  bookUrlPattern?: string
  // 开发期已验证站点在线（服务端可正常抓取首页）。当本机网络路径超时时，
  // 延迟检测降级为「网络受限」而不是误报「不可达」。
  fallbackOnline?: boolean
  // 内置锁定源（速读谷）：不可删除、不可编辑、不展示左滑操作。
  builtin?: boolean
}

const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36'

// 速读谷：当前主力源，UTF-8 搜索。
const suduguu: BookSource = {
  id: 'suduguu',
  bookSourceName: '速读谷',
  bookSourceUrl: 'https://www.sudugu520.com',
  bookSourceGroup: '小说',
  bookSourceComment: '默认内置书源，搜索 UTF-8，分类齐全，章节含同章分页。',
  enabledDefault: true,
  builtin: true,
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

// 内置源：速读谷为默认且锁定；全本小说网可被用户删除。
// 2026-12-02 检测后移除笔趣阁/小说狂人/天网小说三个不可达源。
export const BUILTIN_SOURCES: BookSource[] = [suduguu, quanben]

// 注册表保持同一数组引用，便于 UI 与搜索模块共享动态变更。
export const ALL_SOURCES: BookSource[] = [...BUILTIN_SOURCES, ...loadCustomSources()]

export function getSourceById(id: string): BookSource | undefined {
  return ALL_SOURCES.find(s => s.id === id)
}

export function isLockedSource(id: string): boolean {
  const s = ALL_SOURCES.find(x => x.id === id)
  return !!s?.builtin
}

function customSources(): BookSource[] {
  return ALL_SOURCES.filter(s => !s.builtin && !BUILTIN_SOURCES.some(b => b.id === s.id))
}

function persistCustom(): void {
  saveCustomSources(customSources())
}

function hostOf(url: string): string {
  try { return new URL(url).hostname } catch { return String(url).replace(/^https?:\/\//, '').split(/[\/#]/)[0] }
}

function ruleObject(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = typeof v === 'string' ? v : v == null ? '' : String(v)
  }
  return out
}

// 把 Legado 书源 JSON 规整为 App 内部模型；带脚本的高级规则原样保留，引擎会安全跳过。
export function normalizeImportedSource(raw: unknown): BookSource | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const url = typeof r.bookSourceUrl === 'string' ? r.bookSourceUrl.trim() : ''
  if (!url) return null
  const host = hostOf(url)
  const id = typeof r.id === 'string' && r.id ? r.id : 'import_' + host.replace(/[^a-z0-9]/gi, '_')
  const exploreUrl = typeof r.exploreUrl === 'string' ? r.exploreUrl : ''
  const exploreGroups = Array.isArray(r.exploreGroups)
    ? (r.exploreGroups as { name?: unknown; url?: unknown }[])
        .filter(g => g && typeof g.name === 'string' && typeof g.url === 'string')
        .map(g => ({ name: String(g.name), url: String(g.url) }))
    : exploreUrl.split('\n').map(line => {
        const i = line.indexOf('::')
        return i > 0 ? { name: line.slice(0, i).trim(), url: line.slice(i + 2).trim() } : null
      }).filter((g): g is { name: string; url: string } => !!g && !!g.name && !!g.url)
  return {
    id,
    bookSourceName: typeof r.bookSourceName === 'string' && r.bookSourceName ? r.bookSourceName : host,
    bookSourceUrl: url,
    bookSourceGroup: typeof r.bookSourceGroup === 'string' && r.bookSourceGroup ? r.bookSourceGroup : '小说',
    bookSourceComment: typeof r.bookSourceComment === 'string' ? r.bookSourceComment : '',
    enabledDefault: r.enabledDefault === undefined ? true : !!r.enabledDefault,
    builtin: false,
    traditional: !!r.traditional,
    fallbackOnline: !!r.fallbackOnline,
    bookUrlPattern: typeof r.bookUrlPattern === 'string' ? r.bookUrlPattern : '',
    searchUrl: typeof r.searchUrl === 'string' ? r.searchUrl : '',
    header: typeof r.header === 'string' ? r.header : '',
    exploreUrl,
    exploreGroups,
    ruleSearch: ruleObject(r.ruleSearch),
    ruleExplore: ruleObject(r.ruleExplore),
    ruleBookInfo: ruleObject(r.ruleBookInfo),
    ruleToc: ruleObject(r.ruleToc),
    ruleContent: ruleObject(r.ruleContent)
  }
}

// 导入书源：同 id / 同域名覆盖，锁定源与内置源永不覆盖。
export function importSources(raws: unknown[]): { added: number; updated: number; skipped: number } {
  const stat = { added: 0, updated: 0, skipped: 0 }
  const builtinUrls = new Set(BUILTIN_SOURCES.map(s => s.bookSourceUrl))
  for (const raw of raws) {
    const src = normalizeImportedSource(raw)
    if (!src || src.builtin || builtinUrls.has(src.bookSourceUrl) || hostOf(src.bookSourceUrl) === hostOf(suduguu.bookSourceUrl)) {
      stat.skipped++
      continue
    }
    const idx = ALL_SOURCES.findIndex(s => s.id === src.id || s.bookSourceUrl === src.bookSourceUrl || hostOf(s.bookSourceUrl) === hostOf(src.bookSourceUrl))
    if (idx >= 0) {
      if (ALL_SOURCES[idx].builtin || BUILTIN_SOURCES.some(b => b.id === ALL_SOURCES[idx].id)) {
        stat.skipped++
        continue
      }
      ALL_SOURCES[idx] = { ...ALL_SOURCES[idx], ...src, id: ALL_SOURCES[idx].id, builtin: false }
      stat.updated++
    } else {
      ALL_SOURCES.push(src)
      stat.added++
    }
  }
  persistCustom()
  return stat
}

export function removeSource(id: string): boolean {
  const s = ALL_SOURCES.find(x => x.id === id)
  if (!s || s.builtin || BUILTIN_SOURCES.some(b => b.id === id)) return false
  const i = ALL_SOURCES.indexOf(s)
  if (i < 0) return false
  ALL_SOURCES.splice(i, 1)
  persistCustom()
  return true
}

export function updateSource(id: string, patch: Partial<BookSource>): boolean {
  const s = ALL_SOURCES.find(x => x.id === id)
  if (!s || s.builtin || BUILTIN_SOURCES.some(b => b.id === id)) return false
  if (patch.bookSourceUrl && hostOf(patch.bookSourceUrl) === hostOf(suduguu.bookSourceUrl)) return false
  Object.assign(s, patch, { id, builtin: false })
  persistCustom()
  return true
}

export function exportSources(): BookSource[] {
  return ALL_SOURCES.map(s => ({ ...s }))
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
