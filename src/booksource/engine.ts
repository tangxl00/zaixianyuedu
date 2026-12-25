declare global {
  interface Window {
    Buffer: typeof import('buffer').Buffer
    __API_BASE__?: string
  }
}

import { Buffer } from 'buffer'
import iconv from 'iconv-lite'
window.Buffer = Buffer

function encodeParam(text: string, charset: string): string {
  const enc = (charset || 'utf-8').toLowerCase().replace('gb2312', 'gbk')
  const buf = iconv.encode(String(text), enc) as Uint8Array
  let out = ''
  for (const b of buf) {
    const ch = String.fromCharCode(b)
    if (/[A-Za-z0-9\-_.!~*'()]/.test(ch)) out += ch
    else out += '%' + (b as number).toString(16).toUpperCase().padStart(2, '0')
  }
  return out
}

export function absoluteUrl(href: string, base: string): string {
  if (!href) return ''
  try {
    return new URL(href, base).toString()
  } catch (e) {
    return href
  }
}

function splitRegex(rule: string): { selector: string; regex: string } {
  const idx = rule.indexOf('##')
  if (idx < 0) return { selector: rule, regex: '' }
  return { selector: rule.slice(0, idx), regex: rule.slice(idx) }
}

function applyRegex(value: string, regexPart: string): string {
  if (!regexPart) return value
  const onlyOne = regexPart.endsWith('###')
  const body = onlyOne ? regexPart.slice(2, -1) : regexPart.slice(2)
  const idx = body.indexOf('##')
  if (idx < 0) return value
  const pattern = body.slice(0, idx)
  const replacement = body.slice(idx + 2)
  try {
    const re = new RegExp(pattern, onlyOne ? '' : 'g')
    return String(value).replace(re, replacement)
  } catch (e) {
    return value
  }
}

function getValue(el: Element | null | undefined, attr: string): string {
  if (!el) return ''
  switch (attr) {
    case 'text': return (el.textContent || '').replace(/\s+/g, ' ').trim()
    case 'ownText':
      return Array.from(el.childNodes)
        .filter(n => n.nodeType === 3)
        .map(n => n.textContent || '')
        .join('').replace(/\s+/g, ' ').trim()
    case 'html': return el.innerHTML || ''
    case 'textNodes': {
      // Legado textNodes：把直属子节点文本按 <p> 分段输出，兼容正文规则。
      const ps = Array.from(el.children || [])
      if (ps.length) return ps.map(p => '<p>' + (p.textContent || '').trim() + '</p>').join('')
      return '<p>' + (el.textContent || '').trim() + '</p>'
    }
    case 'href': return el.getAttribute('href') || ''
    case 'src': return el.getAttribute('src') || ''
    case 'title': return el.getAttribute('title') || ''
    case 'alt': return el.getAttribute('alt') || ''
    case 'value': return el.getAttribute('value') || ''
    case 'all': return (el.textContent || '').trim()
    default: {
      // 支持任意属性名（如 @data-id、@content），未命中则回退到文本。
      const value = el.getAttribute(attr)
      if (value !== null && value !== undefined) return value
      return (el.textContent || '').replace(/\s+/g, ' ').trim()
    }
  }
}

function resolveCss(doc: Document, root: Element | Document, selectorWithAttr: string): string[] {
  let selector = selectorWithAttr
  let attr = 'text'
  const at = selectorWithAttr.lastIndexOf('@')
  if (at >= 0) {
    selector = selectorWithAttr.slice(0, at)
    attr = selectorWithAttr.slice(at + 1)
  }
  // 空选择器（@css:@title）表示取当前节点自身属性，供列表项字段使用。
  if (!selector.trim()) {
    return 'nodeType' in root && root.nodeType === 1 ? [getValue(root as Element, attr)] : []
  }
  // 支持逗号分隔的多个选择器：按顺序合并全部命中，便于多站点结构兜底。
  const sections = selector.split(',').map(x => x.trim()).filter(Boolean)
  const values: string[] = []
  for (const section of sections) {
    let els: NodeListOf<Element>
    try {
      els = (root as Document).querySelectorAll(section)
    } catch (e) {
      continue
    }
    values.push(...Array.from(els).map(el => getValue(el, attr)))
  }
  return values
}

function positionOf(part?: string): number | null {
  if (part === undefined) return null
  const n = parseInt(part, 10)
  return Number.isNaN(n) ? null : n
}

// Legado 选择器展开：attr~=a|b|c → [attr~="a"],[attr~="b"],[attr~="c"]。
// CSS 的 ~= 表示「空格分隔的词包含」，与 Legado 多值语义一致，可安全展开。
function expandTildeSelectors(selector: string): string {
  if (!selector.includes('~=')) return selector
  return selector.replace(/([\w-]*)\[([\w-]+)~=([^\]]+)\]/g,
    (_m, prefix: string, attr: string, vals: string) =>
      vals.split('|').map(v => `${prefix}[${attr}~="${v.trim()}"]`).join(','))
}

// 单步选择器：同时兼容标准 CSS（含 [property="..."] 属性选择器、> 子代、:nth-child）、
// Legado 裸标签/裸类名、位置 .0/.-1、索引 [0]/[-1]/[!0]/[2,3] 与 class./id./tag./text. 前缀。
// 关键：未知写法一律返回空，绝不 fallback 到 querySelectorAll('*')，
// 否则会把整页 80 万字符（含 <script> 的 JS）塞进字段。
function selectStep(cur: Element | Document, rawPart: string): Element[] {
  const part = rawPart.trim()
  if (!part) return []
  const scope = cur as ParentNode & { querySelectorAll(s: string): NodeListOf<Element> }

  // 尾部位置 .N / .-1（负数表示倒数）；.class 不会命中，因为要求数字。
  let selector = part
  let pos: number | null = null
  const pm = part.match(/^(.*)\.(-?\d+)$/)
  if (pm && !/\[[^\]]*$/.test(pm[1])) {
    selector = pm[1]
    pos = parseInt(pm[2], 10)
  }

  // 尾部索引 [0] / [-1] / [!0] / [2,3]；排除 [property="x"] 这类属性选择器。
  let indices: number[] | null = null
  let exclude: number[] = []
  const im = selector.match(/\[([!\-\d,\s]+)\]$/)
  if (im) {
    const body = im[1].trim()
    selector = selector.slice(0, im.index)
    if (body.startsWith('!')) exclude = [parseInt(body.slice(1), 10)]
    else indices = body.split(',').map(x => parseInt(x.trim(), 10)).filter(n => !Number.isNaN(n))
  }

  let found: Element[] = []
  if (selector === 'children') {
    found = Array.from(cur.children || [])
  } else if (selector.startsWith('text.')) {
    const needle = selector.slice(5)
    found = Array.from(scope.querySelectorAll('*')).filter(e => (e.textContent || '').includes(needle))
  } else {
    if (selector.startsWith('class.')) selector = '.' + selector.slice(6)
    else if (selector.startsWith('id.')) selector = '#' + selector.slice(3)
    else if (selector.startsWith('tag.')) selector = selector.slice(4)
    selector = expandTildeSelectors(selector)
    try { found = Array.from(scope.querySelectorAll(selector)) } catch { found = [] }
  }

  if (indices) {
    found = indices.map(i => i < 0 ? found[found.length + i] : found[i]).filter((e): e is Element => !!e)
  } else if (exclude.length) {
    found = found.filter((_, i) => !exclude.includes(i))
  }
  if (pos !== null) {
    const el = pos < 0 ? found[found.length + pos] : found[pos]
    return el ? [el] : []
  }
  return found
}

function resolveDefault(doc: Document, root: Element | Document, rule: string): string[] {
  const parts = rule.split('@').map(p => p.trim()).filter(Boolean)
  let current: (Element | Document)[] = [root]
  const valueAttrs = ['text', 'ownText', 'html', 'href', 'src', 'all', 'textNodes', 'title', 'alt', 'value', 'content']
  for (const part of parts) {
    if (valueAttrs.includes(part)) return current.map(el => getValue(el as Element, part))
    const next: Element[] = []
    for (const cur of current) next.push(...selectStep(cur, part))
    current = next
    if (!current.length) return []
  }
  return current.map(el => getValue(el as Element, 'text'))
}

// 云起书院 SSR 不输出封面 img，封面地址藏在 Nuxt devalue 数据块里。
// 按列表项详情页 id / 标题匹配，避免搜索页出现整列「暂」字占位图。
function nuxtCover(doc: Document, root: Element): string {
  const href = root.querySelector('a[href*="/detail/"]')?.getAttribute('href') || ''
  const id = href.match(/\/detail\/(\d+)/)?.[1] || ''
  const title = (root.querySelector('h4')?.textContent || root.querySelector('a[title]')?.getAttribute('title') || '')
    .replace(/\s+/g, '').trim()
  const unref = (arr: unknown[], value: unknown): any =>
    typeof value === 'number' ? arr[value] : value
  for (const script of Array.from(doc.querySelectorAll('script'))) {
    const text = script.textContent || ''
    if (!text.includes('"books"') && !text.includes('bookcoverimg')) continue
    let arr: unknown[]
    try { arr = JSON.parse(text) } catch { continue }
    if (!Array.isArray(arr)) continue
    for (const entry of arr) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const obj = entry as Record<string, unknown>
      if (typeof obj.books !== 'number' && !Array.isArray(obj.books)) continue
      const refs = unref(arr, obj.books)
      if (!Array.isArray(refs)) continue
      for (const ref of refs) {
        const book = unref(arr, ref)
        if (!book || typeof book !== 'object' || Array.isArray(book)) continue
        const b = book as Record<string, unknown>
        const bid = String(unref(arr, b.id) ?? '')
        const bt = String(unref(arr, b.title) ?? '').replace(/\s+/g, '').trim()
        const cover = String(unref(arr, b.cover) ?? '')
        if (((id && bid === id) || (title && bt === title)) && /^(https?:)?\/\//.test(cover)) return cover
      }
    }
  }
  return ''
}

// Legado ||（或，取首个非空）与 &&（与，全部拼接）组合规则。
// 必须在 selector 层拆分，避免误伤正则替换中的 | 字符。
function applyRule(doc: Document, root: Element | Document, rule: string, url: string): string {
  if (!rule) return ''
  const { selector, regex } = splitRegex(rule)
  if (selector.includes('||')) {
    for (const part of selector.split('||')) {
      const v = applyRule(doc, root, part.trim() + regex, url)
      if (v) return v
    }
    return ''
  }
  if (selector.includes('&&')) {
    return selector.split('&&')
      .map(part => applyRule(doc, root, part.trim() + regex, url))
      .filter(Boolean).join('\n')
  }
  let values: string[] = []
  if (!selector.trim()) {
    // 纯正则规则（如 ##<img.*?src="([^"]+)"##$1###）：从当前节点 HTML 中提取。
    const html = 'nodeType' in root && root.nodeType === 1 ? (root as Element).outerHTML : (root as Document).documentElement?.outerHTML || ''
    values = [html]
  } else if (selector.startsWith('@css:')) {
    values = resolveCss(doc, root, selector.slice(5))
  } else if (selector.startsWith('@nuxt:')) {
    // 站点 SSR 数据块兜底：目前用于云起书院列表封面。
    values = selector === '@nuxt:cover' && 'nodeType' in root && root.nodeType === 1
      ? [nuxtCover(doc, root as Element)] : []
  } else if (selector.startsWith('@json:') || selector.startsWith('$.')) {
    values = []
  } else if (selector.startsWith('{{')) {
    const expr = selector.slice(2, -2)
    values = [expr === '$.' ? url : '']
  } else {
    values = resolveDefault(doc, root, selector)
  }
  if (!values.length) return ''
  return values.map(v => applyRegex(v, regex)).filter(v => v !== '' && v != null).join('\n')
}

// 列表规则：@css: 前缀、|| 多选（取首个有结果的）、@ 层级（.a@li 等价于 .a li）。
function parseList(doc: Document, bookListRule: string, fields: Record<string, string>, baseUrl: string): Record<string, string>[] {
  let listRule = bookListRule.startsWith('@css:') ? bookListRule.slice(5) : bookListRule
  const alternatives = listRule.split('||').map(x => x.trim()).filter(Boolean)
  let nodes: NodeListOf<Element> | null = null
  for (const alt of alternatives) {
    const css = alt.replace(/@/g, ' ').replace(/\s+/g, ' ').trim()
    try {
      const found = doc.querySelectorAll(css)
      if (found.length) { nodes = found; break }
    } catch (e) { /* 尝试下一个候选 */ }
  }
  if (!nodes) return []
  const result: Record<string, string>[] = []
  nodes.forEach(el => {
    const item: Record<string, string> = {}
    for (const key of Object.keys(fields)) {
      item[key] = fields[key] ? applyRule(doc, el, fields[key], baseUrl) : ''
    }
    if('bookUrl' in item){
      const raw=el.textContent||''
      item.status||=raw.match(/连载中|已完结|已完本|已完結|連載中/)?.[0]||''
      item.updateTime||=el.querySelector('time')?.getAttribute('datetime')||raw.match(/(?:更新|最近)[：:\s]*(\d{4}[-年/]\d{1,2}[-月/]\d{1,2})/)?.[1]||''
      item.published||=raw.match(/(?:首发|发布|上架)[：:\s]*(\d{4}[-年/]\d{1,2}[-月/]\d{1,2})/)?.[1]||''
      item.wordCount||=raw.match(/[\d.]+万?字/)?.[0]||''
      item.popularity||=raw.match(/(?:人气|热度|阅读量)[：:\s]*(\d+)/)?.[1]||''
    }
    for (const k of ['bookUrl', 'chapterUrl', 'coverUrl']) {
      if (item[k]) item[k] = absoluteUrl(item[k], baseUrl)
    }
    result.push(item)
  })
  return result
}

export interface RuleSet {
  searchUrl?: string
  ruleSearch?: Record<string, string>
  ruleExplore?: Record<string, string>
  ruleBookInfo?: Record<string, string>
  ruleToc?: Record<string, string>
  ruleContent?: Record<string, string>
  bookSourceUrl: string
}

export function resolveSearchUrl(source: RuleSet, key: string): { url: string; charset: string } {
  let tpl = source.searchUrl || ''
  let charset = 'utf-8'
  const comma = tpl.lastIndexOf(',{')
  if (comma > 0) {
    try {
      const opt = JSON.parse(tpl.slice(comma + 1))
      if (opt.charset) charset = opt.charset
      tpl = tpl.slice(0, comma)
    } catch (e) { /* ignore */ }
  }
  let url = tpl.replace(/\{\{key\}\}/g, encodeParam(key, charset))
  url = url.replace(/\{\{page\}\}/g, '1')
  return { url: absoluteUrl(url, source.bookSourceUrl), charset }
}

function docFrom(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

// 搜索结果合理性：排除把整段正文/简介误当书名的脏数据。
// 规则错位的自定义源会产生几十字甚至上百字的「书名」与详情页链接，
// 这些结果既无法精准匹配，点进去也拉不到目录。
function plausibleBookName(name: string): boolean {
  const n = String(name || '').replace(/\s+/g, ' ').trim()
  if (!n || n.length > 40) return false
  // 正文常见特征：句号/分号密集、明显的章节/字数说明。
  if (/[。；;]/.test(n) && n.length > 24) return false
  if (/^\d/.test(n) && /字|章/.test(n)) return false
  return true
}

function plausibleBookUrl(url: string, source: RuleSet): boolean {
  if (!url) return false
  try {
    const u = new URL(url, source.bookSourceUrl)
    return /^https?:$/.test(u.protocol)
  } catch { return false }
}

export function parseSearch(html: string, source: RuleSet): Record<string, string>[] {
  const sr = source.ruleSearch || {}
  return parseList(docFrom(html), sr.bookList || 'div.item', {
    status:sr.status,updateTime:sr.updateTime,published:sr.publishTime,popularity:sr.popularity,name: sr.name, author: sr.author, kind: sr.kind, wordCount: sr.wordCount,
    lastChapter: sr.lastChapter, intro: sr.intro, coverUrl: sr.coverUrl, bookUrl: sr.bookUrl
  }, source.bookSourceUrl).filter(x =>
    !!x.name && plausibleBookName(x.name) && plausibleBookUrl(x.bookUrl, source)
  )
}

export function parseExplore(html: string, source: RuleSet): Record<string, string>[] {
  const er = source.ruleExplore || {}
  return parseList(docFrom(html), er.bookList || 'div.item', {
    status:er.status,updateTime:er.updateTime,published:er.publishTime,popularity:er.popularity,name: er.name, author: er.author, kind: er.kind, wordCount: er.wordCount,
    lastChapter: er.lastChapter, intro: er.intro, coverUrl: er.coverUrl, bookUrl: er.bookUrl
  }, source.bookSourceUrl).filter(x => x.name && x.bookUrl)
}

export function parseBookInfo(html: string, source: RuleSet, baseUrl: string): Record<string, string> {
  const doc = docFrom(html)
  const br = source.ruleBookInfo || {}
  const out: Record<string, string> = {}
  for (const key of ['name', 'author', 'kind', 'wordCount', 'lastChapter', 'intro', 'coverUrl', 'tocUrl','status','updateTime','publishTime','popularity']) {
    out[key] = applyRule(doc, doc, br[key] || '', baseUrl)
  }
  out.coverUrl = absoluteUrl(out.coverUrl, baseUrl)
  out.tocUrl = out.tocUrl ? absoluteUrl(out.tocUrl, baseUrl) : baseUrl
  for(const [key,meta] of [['status','status'],['updateTime','update_time'],['wordCount','word_count']])
    out[key]||=doc.querySelector('meta[property="og:novel:'+meta+'"]')?.getAttribute('content')||''
  out.bookUrl = baseUrl
  return out
}

export function parseToc(html: string, source: RuleSet, baseUrl: string): { chapters: Record<string, string>[]; nextUrl: string } {
  const doc = docFrom(html)
  const tr = source.ruleToc || {}
  const chapters = parseList(doc, tr.chapterList || '#list li', {
    chapterName: tr.chapterName || 'a@text',
    chapterUrl: tr.chapterUrl || 'a@href'
  }, baseUrl).filter(x => x.chapterName && x.chapterUrl)
  return { chapters, nextUrl: '' }
}

export function parseContent(html: string, source: RuleSet, baseUrl: string): { title: string; content: string; nextUrl: string } {
  const doc = docFrom(html)
  const cr = source.ruleContent || {}
  let content = applyRule(doc, doc, cr.content || 'div.con@html', baseUrl)
  if (cr.replaceRegex) content = applyRegex(content, cr.replaceRegex)
  const title = applyRule(doc, doc, cr.title || '', baseUrl)
  let nextUrl = ''
  if (cr.nextContentUrl) {
    const raw = applyRule(doc, doc, cr.nextContentUrl, baseUrl)
    if (raw) {
      const next = absoluteUrl(raw.split('\n')[0], baseUrl)
      if (next && next !== baseUrl) nextUrl = next
    }
  }
  return { title, content, nextUrl }
}

export function decodeHtml(buf: ArrayBuffer, charset: string): string {
  const bytes = new Uint8Array(buf)
  const enc = charset.toLowerCase().replace('gb2312', 'gbk')
  if (enc === 'utf-8' || enc === 'utf8') {
    return new TextDecoder('utf-8').decode(bytes)
  }
  return iconv.decode(Buffer.from(bytes), enc)
}
