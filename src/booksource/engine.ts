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

function getValue(el: Element, attr: string): string {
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

function resolveDefault(doc: Document, root: Element | Document, rule: string): string[] {
  const parts = rule.split('@').filter(Boolean)
  let current: (Element | Document)[] = [root]
  const valueAttrs = ['text', 'ownText', 'html', 'href', 'src', 'all', 'textNodes', 'title', 'alt', 'value', 'content']
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (valueAttrs.includes(part)) return current.map(el => getValue(el as Element, part))
    const seg = part.split('.')
    let type = seg[0]
    const next: Element[] = []
    for (const cur of current) {
      let found: Element[] = []
      let pos: number | null = null
      const scope = cur as Document
      if (type === '' && seg[1]) {
        // Legado 裸类名：.author / .book-intro / .rect.0（等价于 class.author）。
        // 早期实现把空 type 当成 querySelectorAll('*')，导致作者字段塞进整页正文。
        type = seg[1].startsWith('#') ? seg[1] : '.' + seg[1]
        pos = positionOf(seg[2])
      }
      let sel = ''
      if (type.startsWith('.')) {
        sel = type
        pos = pos ?? positionOf(seg[2])
      } else if (type.startsWith('#')) {
        sel = type
        pos = pos ?? positionOf(seg[2])
      } else if (type === 'class') {
        sel = '.' + (seg[1] || '')
        pos = positionOf(seg[2])
      } else if (type === 'id') {
        sel = '#' + (seg[1] || '')
        pos = positionOf(seg[2])
      } else if (type === 'tag') {
        sel = seg[1] || ''
        pos = positionOf(seg[2])
      } else if (type === 'children') {
        found = Array.from(cur.children || [])
        pos = positionOf(seg[1])
      } else if (type === 'text') {
        found = Array.from(scope.querySelectorAll('*')).filter(e => (e.textContent || '').includes(seg[1] || ''))
        pos = positionOf(seg[2])
      } else if (/^[a-zA-Z][a-zA-Z0-9-]*$/.test(type)) {
        // Legado 裸标签：h4 / a / a.0（第 0 个）/ a.orange_link2（class 限定）。
        // 早期实现在此 fallback 到 querySelectorAll('*')，把整页元素当成书名，
        // 导致搜索结果出现长段正文、bookUrl 指向错误页面。
        sel = type
        if (seg[1] !== undefined && /^\d+$/.test(seg[1])) {
          pos = parseInt(seg[1], 10)
        } else if (seg[1]) {
          sel += '.' + seg[1]
          pos = positionOf(seg[2])
        }
      } else {
        found = Array.from(scope.querySelectorAll('*'))
        pos = positionOf(seg[1])
      }
      if (sel) {
        try { found = Array.from(scope.querySelectorAll(sel)) } catch { found = [] }
      }
      if (pos !== null && !Number.isNaN(pos)) {
        if (found.length > pos) next.push(found[pos])
      } else {
        next.push(...found)
      }
    }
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

function applyRule(doc: Document, root: Element | Document, rule: string, url: string): string {
  if (!rule) return ''
  const { selector, regex } = splitRegex(rule)
  let values: string[] = []
  if (selector.startsWith('@css:')) {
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

function parseList(doc: Document, bookListRule: string, fields: Record<string, string>, baseUrl: string): Record<string, string>[] {
  const listRule = bookListRule.startsWith('@css:') ? bookListRule.slice(5) : bookListRule
  let nodes: NodeListOf<Element>
  try {
    nodes = doc.querySelectorAll(listRule)
  } catch (e) {
    return []
  }
  const result: Record<string, string>[] = []
  nodes.forEach(el => {
    const item: Record<string, string> = {}
    for (const key of Object.keys(fields)) {
      item[key] = fields[key] ? applyRule(doc, el, fields[key], baseUrl) : ''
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
    name: sr.name, author: sr.author, kind: sr.kind, wordCount: sr.wordCount,
    lastChapter: sr.lastChapter, intro: sr.intro, coverUrl: sr.coverUrl, bookUrl: sr.bookUrl
  }, source.bookSourceUrl).filter(x =>
    !!x.name && plausibleBookName(x.name) && plausibleBookUrl(x.bookUrl, source)
  )
}

export function parseExplore(html: string, source: RuleSet): Record<string, string>[] {
  const er = source.ruleExplore || {}
  return parseList(docFrom(html), er.bookList || 'div.item', {
    name: er.name, author: er.author, kind: er.kind, wordCount: er.wordCount,
    lastChapter: er.lastChapter, intro: er.intro, coverUrl: er.coverUrl, bookUrl: er.bookUrl
  }, source.bookSourceUrl).filter(x => x.name && x.bookUrl)
}

export function parseBookInfo(html: string, source: RuleSet, baseUrl: string): Record<string, string> {
  const doc = docFrom(html)
  const br = source.ruleBookInfo || {}
  const out: Record<string, string> = {}
  for (const key of ['name', 'author', 'kind', 'wordCount', 'lastChapter', 'intro', 'coverUrl', 'tocUrl']) {
    out[key] = applyRule(doc, doc, br[key] || '', baseUrl)
  }
  out.coverUrl = absoluteUrl(out.coverUrl, baseUrl)
  out.tocUrl = out.tocUrl ? absoluteUrl(out.tocUrl, baseUrl) : baseUrl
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
