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
  const first = regexPart.endsWith('###')
  const rule = first ? regexPart.slice(0, -3) : regexPart
  const [pattern, replacement = ''] = rule.replace(/^##/, '').split('##')
  if (!pattern || pattern.length > 1024 || /\\[1-9]|\([^)]*[+*][^)]*\)[+*{]/.test(pattern)) return value
  try {
    return String(value).replace(new RegExp(pattern, first ? '' : 'g'), replacement)
  } catch { return value }
}

function escapeText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// 只输出正文和分段。书源页面中的事件、样式、脚本与媒体均不传递给阅读器。
function paragraphs(html: string): string {
  const template = document.createElement('template')
  template.innerHTML = html
  const root = template.content
  root.querySelectorAll('script,style,iframe,object,embed,noscript,svg,canvas,form,template,[hidden],nav,button,video,audio').forEach(el => el.remove())
  root.querySelectorAll('br,hr,p,div,section,article,li,blockquote,h1,h2,h3,h4,tr').forEach(el => {
    el.before('\n')
    el.after('\n')
  })
  return (root.textContent || '').split(/[\r\n]+/).map(s => s.trim()).filter(Boolean)
    .map(s => '<p>' + escapeText(s) + '</p>').join('')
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
    case 'textNodes': return paragraphs(el.innerHTML)
    case 'href': return el.getAttribute('href') || ''
    case 'src': return el.getAttribute('src') || ''
    case 'title': return el.getAttribute('title') || ''
    case 'alt': return el.getAttribute('alt') || ''
    case 'value': return el.getAttribute('value') || ''
    case 'all': return (el.textContent || '').trim()
    default: return el.getAttribute(attr) || ''
  }
}

function resolveCss(doc: Document, root: Element | Document, rule: string): string[] {
  const at = rule.lastIndexOf('@')
  const selector = at < 0 ? rule : rule.slice(0, at)
  const attr = at < 0 ? 'text' : rule.slice(at + 1)
  if (!selector.trim()) return root.nodeType === 1 ? [getValue(root as Element, attr)] : []
  return selectStep(root, selector).map(el => getValue(el, attr))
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

  // .0、.-1、!0:1、[!0,-1]、[1:5:2] 等均按当前父节点的结果集计算。
  let selector = part
  const index = part.match(/(?:\[(!?)([-\d,: ]+)\]|([.!])(-?\d+(?::-?\d+)*))$/)
  if (index) selector = part.slice(0, index.index)

  let found: Element[] = []
  if (selector === 'children') {
    found = Array.from(cur.children || [])
  } else if (selector.startsWith('text.')) {
    const needle = selector.slice(5)
    found = Array.from(scope.querySelectorAll('*')).filter(e => (e.textContent || '').includes(needle))
  } else {
    if (selector.startsWith('class.')) selector = '.' + selector.slice(6).trim().replace(/\s+/g, '.')
    else if (selector.startsWith('id.')) selector = '#' + selector.slice(3)
    else if (selector.startsWith('tag.')) selector = selector.slice(4)
    selector = expandTildeSelectors(selector).replace(/\[([\w-]+)=([^\]"'\s]*:[^\]"'\s]*)\]/g, '[$1="$2"]')
    try { found = Array.from(scope.querySelectorAll(selector)) } catch { found = [] }
  }

  if (!index) return found
  const at = (n: number) => n < 0 ? found.length + n : n
  const positions: number[] = []
  if (index[2]?.includes(':')) {
    const [start, end, step] = index[2].split(':')
    const stride = Number(step || 1)
    if (!stride) return []
    const first = start ? at(Number(start)) : stride < 0 ? found.length - 1 : 0
    const last = end ? at(Number(end)) : stride < 0 ? -1 : found.length
    for (let i = first; i >= 0 && i < found.length && (stride > 0 ? i < last : i > last); i += stride) positions.push(i)
  } else {
    positions.push(...(index[2] || index[4]).split(/[,:]/).map(n => at(Number(n))))
  }
  if (index[1] === '!' || index[3] === '!') {
    const exclude = new Set(positions)
    return found.filter((_, i) => !exclude.has(i))
  }
  return positions.map(i => found[i]).filter(Boolean)
}

function descend(root: Element | Document, parts: string[]): Element[] {
  let nodes: (Element | Document)[] = [root]
  for (const part of parts) {
    nodes = [...new Set(nodes.flatMap(n => selectStep(n, part)))]
    if (!nodes.length) break
  }
  return nodes as Element[]
}

function resolveDefault(doc: Document, root: Element | Document, rule: string): string[] {
  const parts = rule.split('@').map(p => p.trim()).filter(Boolean)
  const last = parts[parts.length - 1]
  const isAttr = /^(?:text|ownText|html|href|src|all|textNodes|title|alt|value|content|datetime|srcset|data-[\w-]+)$/i.test(last)
  const attr = isAttr ? parts.pop()! : 'text'
  if (!parts.length) return [getValue((root as Document).body || root as Element, attr)]
  return descend(root, parts).map(el => getValue(el, attr))
}

function xpath(root: Element | Document, expression: string): Node[] {
  const doc = root.ownerDocument || root as Document
  const rule = expression.replace(/^@xpath:/i, '')
  try {
    const result = doc.evaluate(root.nodeType === 1 && rule.startsWith('//') ? '.' + rule : rule,
      root, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null)
    return Array.from({ length: result.snapshotLength }, (_, i) => result.snapshotItem(i)!)
  } catch { return [] }
}

// 只读 JSONPath 子集。用独立的节点保存上下文，与 HTML 规则共享字段组合和 URL 解析。
const payload = new WeakMap<Node, unknown>()
function jsonValues(input: unknown, rule: string): unknown[] {
  const path = rule.trim().replace(/^@json:/i, '').replace(/^\$/, '')
    .replace(/\[(?:'([\w-]+)'|"([\w-]+)")\]/g, '.$1$2')
  const token = /(\.\.?)?([\w-]+|\*)|\[(-?\d+|\*)\]/gy
  let nodes: unknown[] = [input]
  let cursor = 0
  while (cursor < path.length) {
    const match = token.exec(path)
    if (!match) return []
    cursor = token.lastIndex
    const key = match[2] ?? match[3]
    const next: unknown[] = []
    const recursive = match[1] === '..'
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue
      const values = node as Record<string, unknown>
      const name = Array.isArray(node) && Number(key) < 0 ? String(node.length + Number(key)) : key
      if (key === '*') {
        for (const value of Object.values(values)) next.push(value)
      } else if (Object.prototype.hasOwnProperty.call(values, name)) next.push(values[name])
      if (recursive) for (const v of Object.values(values)) {
        if (v && typeof v === 'object') nodes.push(v)
      }
      if (nodes.length > 50000 || next.length > 50000) return []
    }
    nodes = next
  }
  return nodes.flat()
}

function jsonStrings(input: unknown, selector: string): string[] {
  const primitive = (v: unknown) => v != null && typeof v !== 'object' ? String(v) : ''
  if (!selector.includes('{{')) return jsonValues(input, selector).map(primitive)
  let invalid = false
  const value = selector.replace(/\{\{(\$[.\w[\]*-]+)\}\}/g, (_, path) => {
    const text = primitive(jsonValues(input, path)[0])
    if (!text) invalid = true
    return text
  })
  return invalid || /[{}]/.test(value) ? [] : [value]
}

function listNodes(doc: Document, rule: string): Element[] {
  const reverse = rule.trim().startsWith('-')
  for (const alt of rule.trim().replace(/^[-+]/, '').split('||')) {
    const columns = alt.split('%%').map(column => column.split('&&').flatMap(s => {
      const selector = s.trim().replace(/^@css:/i, '')
      if (payload.has(doc)) return jsonValues(payload.get(doc), selector).map(value => {
        const node = doc.createElement('div')
        payload.set(node, value)
        return node
      })
      if (/^(?:@xpath:|\/\/)/i.test(selector)) return xpath(doc, selector).filter((n): n is Element => n.nodeType === 1)
      const parts = selector.split('@').map(p => p.trim()).filter(Boolean)
      return parts.length ? descend(doc, parts) : []
    }))
    // Legado %% 按行交替合并多栏列表，最后一行允许有空栏。
    const nodes: Element[] = columns.length === 1 ? columns[0] : []
    if (columns.length > 1) {
      for (let row = 0, active = columns; active.length; row++) {
        active = active.filter(col => row < col.length)
        for (const col of active) nodes.push(col[row])
      }
    }
    if (nodes.length) return reverse ? nodes.reverse() : nodes
  }
  return []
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

// URL 插值只读取当前地址、JSON 字段，或列表项内的单个链接和 data-* 属性。
const fieldPlaceholder = /\{\{(baseUrl|\$[.\w[\]*-]+|@@[.#\w -]{1,100}@(href|src|data-[\w-]+))\}\}/g

export function supportedFieldTemplate(value: string): boolean {
  const rest = value.replace(fieldPlaceholder, '')
  return !rest.includes('{{') && !rest.includes('}}')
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
  if (selector.includes('{{baseUrl}}') || selector.includes('{{@@')) {
    let missing = false
    const value = selector.replace(fieldPlaceholder, (_, field: string) => {
      const raw = field === 'baseUrl' ? url
        : field.startsWith('@@') ? resolveDefault(doc, root, field.slice(2))[0]
        : jsonStrings(payload.get(root), field)[0]
      if (!raw) missing = true
      return raw || ''
    })
    if (!missing && !/[{}]/.test(value)) values = [value]
  } else if (payload.has(root)) {
    values = jsonStrings(payload.get(root), selector)
  } else if (!selector.trim()) {
    // 纯正则规则（如 ##<img.*?src="([^"]+)"##$1###）：从当前节点 HTML 中提取。
    const html = 'nodeType' in root && root.nodeType === 1 ? (root as Element).outerHTML : (root as Document).documentElement?.outerHTML || ''
    values = [html]
  } else if (/^(?:@xpath:|\/\/|\.\/\/)/i.test(selector)) {
    values = xpath(root, selector).map(n => n.nodeType === 1 ? (n as Element).innerHTML : n.textContent || '')
  } else if (/^@css:/i.test(selector)) {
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
  const nodes = listNodes(doc, bookListRule)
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
      if (item[k]) item[k] = pageUrl(item[k], baseUrl)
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

// 书源链接仅允许普通 HTTP(S)，忽略非网页协议、带凭据链接与跳转脚本。
export function pageUrl(raw: string, base: string): string {
  const value = raw.split('\n')[0].trim()
  if (!value || value.startsWith('#')) return ''
  try {
    const u = new URL(value, base)
    return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.href : ''
  } catch { return '' }
}

interface SearchRequest { url: string; charset: string; body?: string }

// 只识别页码占位符、整数偏移和步长。其余表达式原样保留，交给 URL 校验拒绝。
export function firstPageTemplate(input: string): string {
  const expand = (expr: string) => expr.replace(/\{\{([^{}]{1,48})\}\}/g, (original, expression: string) => {
    const s = expression.replace(/\s+/g, '')
    const term = s.match(/^(?:(\d{1,5})\*)?(?:\(page([+-]\d{1,5})?\)|page)(?:\*(\d{1,5}))?([+-]\d{1,5})?$/)
    if (!term) return original
    const n = Number(term[1] ?? 1) * (1 + Number(term[2] ?? 0)) * Number(term[3] ?? 1) + Number(term[4] ?? 0)
    return n >= 0 && n <= 1000000 ? String(n) : original
  })
  // <首页写法,后续页写法> 只允许路径或翻页参数，拒绝脚本、嵌套和额外选项。
  return expand(input).replace(/<([a-z0-9_./?&=%-]*),([a-z0-9_./?&=%-]+)>/gi, '$1')
}

// 旧模板用特定的编码占位符。只替换完整、已知的字面量，绝不调用脚本。
export function normalizeSearchTemplate(raw: string): string {
  return raw.replace(/\{\{\s*java\.encodeURI\(\s*key\s*\)\s*\}\}/g, '{{key}}')
    .replace(/(^|[^{])\{(key|page)\}(?!\})/g, '$1{{$2}}')
}

// 仅解析普通表单，禁止在书源规则中执行脚本、追加任意参数或向其他站点提交。
function searchForm(url: string, base: string, body: unknown, encodedKey: string): string {
  const u = new URL(url)
  if (u.protocol !== 'https:' || u.origin !== new URL(base).origin || u.port || u.search || u.hash ||
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(u.hostname) || /\.(local|lan|internal|localhost|home|onion)$/i.test(u.hostname) ||
      !/^\/(?:(?:modules\/article\/|home\/|book\/)?(?:search|s|so|sou|waps|sousuo)(?:\.(?:html?|php|aspx?))?|e\/search\/index(?:search|page)?\.php|search\/result\.html)\/?$/i.test(u.pathname) ||
      typeof body !== 'string' || body.length > 512) throw new Error('不支持该搜索表单')
  const keys = new Set<string>()
  let keyword = false
  const fields = body.split('&').map(pair => {
    const parts = pair.split('=')
    const [name, value] = parts
    if (parts.length !== 2 || keys.has(name.toLowerCase())) throw new Error('无效的搜索参数')
    keys.add(name.toLowerCase())
    if (/^(searchkey|keyword|keyboard|search_key|sosokey|key|q|s|word|kw|wd|k)$/i.test(name) && /^\{\{\s*key\s*\}\}$/.test(value)) {
      if (keyword) throw new Error('重复的搜索词')
      keyword = true
      return name + '=' + encodedKey
    }
    if (/^page$/i.test(name) && /^\{\{\s*page\s*\}\}$/.test(value)) return name + '=1'
    if (/^(?:(?:type|searchtype|s)=(?:articlename|novelname|all|bookname|title|name|[01])|(?:classid|tempid|page|t)=\d{1,3}|show=title(?:,writer)?|tbname=bookname|submit=)$/i.test(pair)) return pair
    throw new Error('不支持该表单字段')
  })
  if (!keyword) throw new Error('表单缺少搜索词')
  return fields.join('&')
}

export function resolveSearchUrl(source: RuleSet, key: string): SearchRequest {
  let tpl = normalizeSearchTemplate((source.searchUrl || '').trim())
  let charset = 'utf-8'
  let form: unknown
  const comma = tpl.search(/,\s*\{(?!\{)/)
  if (comma > 0) {
    const raw = tpl.slice(comma + 1).trim()
    // 部分旧规则用单引号表示不含转义的键和值。
    const opt = JSON.parse(/^\{\s*'/.test(raw) && !/["\\]/.test(raw) ? raw.replace(/'/g, '"') : raw)
    const method = String(opt.method ?? 'get').toLowerCase()
    if (method === 'post' && typeof opt.body === 'string' &&
        Object.keys(opt).every(k => ['method', 'charset', 'body'].includes(k))) form = opt.body
    else if (method !== 'get' || opt.webView || opt.body || opt.js || opt.headers) throw new Error('暂不支持该请求方式')
    if (opt.charset) charset = String(opt.charset).toLowerCase()
    tpl = tpl.slice(0, comma).trim()
  }
  if (!/^(utf-?8|gbk|gb2312|gb18030|big5)$/.test(charset) || !tpl || tpl === '#' || tpl === '-') {
    throw new Error('不支持该搜索模板或编码')
  }
  const encodedKey = encodeParam(key, charset)
  tpl = firstPageTemplate(tpl).replace(/\{\{\s*key\s*\}\}/g, encodedKey)
  if (typeof form === 'string') form = firstPageTemplate(form)
  const url = pageUrl(tpl, source.bookSourceUrl)
  if (!url || /[<>{}\r\n]/.test(tpl)) throw new Error('搜索链接无效')
  if (form !== undefined) return { url, charset, body: searchForm(url, source.bookSourceUrl, form, encodedKey) }
  return { url, charset }
}

function docFrom(html: string): Document {
  if (/^\s*[\[{]/.test(html)) {
    try {
      const doc = document.implementation.createHTMLDocument('')
      payload.set(doc, JSON.parse(html))
      return doc
    } catch { /* 普通网页也可能以方括号起始 */ }
  }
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

export function parseSearch(html: string, source: RuleSet, baseUrl = source.bookSourceUrl): Record<string, string>[] {
  const sr = source.ruleSearch || {}
  return parseList(docFrom(html), sr.bookList || 'div.item', {
    status:sr.status,updateTime:sr.updateTime,published:sr.publishTime,popularity:sr.popularity,name: sr.name, author: sr.author, kind: sr.kind, wordCount: sr.wordCount,
    lastChapter: sr.lastChapter, intro: sr.intro, coverUrl: sr.coverUrl, bookUrl: sr.bookUrl
  }, baseUrl).filter(x =>
    !!x.name && plausibleBookName(x.name) && plausibleBookUrl(x.bookUrl, source)
  )
}

export function parseExplore(html: string, source: RuleSet, baseUrl = source.bookSourceUrl): Record<string, string>[] {
  const er = source.ruleExplore?.bookList ? source.ruleExplore : source.ruleSearch || {}
  return parseList(docFrom(html), er.bookList || 'div.item', {
    status:er.status,updateTime:er.updateTime,published:er.publishTime,popularity:er.popularity,name: er.name, author: er.author, kind: er.kind, wordCount: er.wordCount,
    lastChapter: er.lastChapter, intro: er.intro, coverUrl: er.coverUrl, bookUrl: er.bookUrl
  }, baseUrl).filter(x => x.name && x.bookUrl)
}

export function parseBookInfo(html: string, source: RuleSet, baseUrl: string): Record<string, string> {
  const doc = docFrom(html)
  const br = source.ruleBookInfo || {}
  const root = br.init ? listNodes(doc, br.init)[0] || doc : doc
  const out: Record<string, string> = {}
  for (const key of ['name', 'author', 'kind', 'wordCount', 'lastChapter', 'intro', 'coverUrl', 'tocUrl','status','updateTime','publishTime','popularity']) {
    out[key] = applyRule(doc, root, br[key] || '', baseUrl)
  }
  out.name ||= doc.querySelector('meta[property="og:novel:book_name"],meta[property="og:title"]')?.getAttribute('content') || doc.querySelector('h1')?.textContent?.trim() || ''
  out.coverUrl = pageUrl(out.coverUrl, baseUrl)
  out.tocUrl = pageUrl(out.tocUrl, baseUrl) || baseUrl
  for(const [key,meta] of [['status','status'],['updateTime','update_time'],['wordCount','word_count']])
    out[key]||=doc.querySelector('meta[property="og:novel:'+meta+'"]')?.getAttribute('content')||''
  out.bookUrl = baseUrl
  return out
}

export function parseToc(html: string, source: RuleSet, baseUrl: string): { chapters: Record<string, string>[]; nextUrl: string } {
  const doc = docFrom(html)
  const tr = source.ruleToc || {}
  const chapters = parseList(doc, tr.chapterList || '#list li', {
    chapterName: tr.chapterName || 'a@text||text',
    chapterUrl: tr.chapterUrl || 'a@href||href'
  }, baseUrl).filter(x => x.chapterName && x.chapterUrl)
  return { chapters, nextUrl: pageUrl(applyRule(doc, doc, tr.nextTocUrl || '', baseUrl), baseUrl) }
}

export function parseContent(html: string, source: RuleSet, baseUrl: string): { title: string; content: string; nextUrl: string } {
  const doc = docFrom(html)
  const cr = source.ruleContent || {}
  doc.querySelectorAll('script,style,noscript,iframe,object,embed,svg,form,[hidden]').forEach(el => el.remove())
  let content = applyRule(doc, doc, cr.content || 'div.con@html', baseUrl)
  if (cr.replaceRegex) content = applyRegex(content, cr.replaceRegex)
  const title = applyRule(doc, doc, cr.title || '', baseUrl) || doc.querySelector('h1')?.textContent?.trim() || ''
  content = paragraphs(content)
  let nextUrl = ''
  if (cr.nextContentUrl) {
    const raw = applyRule(doc, doc, cr.nextContentUrl, baseUrl)
    if (raw) {
      const next = pageUrl(raw, baseUrl)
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
