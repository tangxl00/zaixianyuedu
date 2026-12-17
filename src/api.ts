import { Capacitor, CapacitorHttp } from '@capacitor/core'
import {
  resolveSearchUrl, parseSearch, parseExplore, parseBookInfo, parseToc, parseContent,
  decodeHtml, absoluteUrl, type RuleSet
} from './booksource/engine'
import { ALL_SOURCES, sourceForUrl, type BookSource } from './booksource/registry'
import {
  guardSearch, guardExplore, guardBookAndToc, guardToc, guardContent,
  type GuardBook, type GuardChapter, type GuardContent
} from './booksource/suduguu-guard'
import {
  isQimao, isQimaoUrl, qimaoSearch, qimaoBookInfo, qimaoToc, qimaoContent,
  parseQimaoBookUrl
} from './booksource/qimao-adapter'
import { toSimplified } from './booksource/zh'
import { loadSourceEnabled } from './store'
import { relayProbeUrl, relayRawUrl } from './config'

export interface SearchBook {
  name: string
  author: string
  kind: string
  wordCount: string
  lastChapter: string
  intro: string
  coverUrl: string
  bookUrl: string
  sourceId: string
  sourceName: string
  traditional: boolean
}

export interface BookInfo {
  name: string
  author: string
  kind: string
  wordCount: string
  lastChapter: string
  intro: string
  coverUrl: string
  tocUrl: string
  bookUrl: string
}

export interface Chapter {
  chapterName: string
  chapterUrl: string
}

export interface ContentResult {
  title: string
  content: string
  nextUrl: string
}

const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36'
const isNative = Capacitor.isNativePlatform()

// 速读谷红线隔离：命中内置 id 或站点域名即走专用通道，
// 绕过通用规则引擎、自定义源注册与共享请求链路，后续任何改动均不影响它。
const SUDUGUU_HOST = 'sudugu520.com'
function isSuduguuUrl(url: string): boolean {
  try { return new URL(url).hostname.endsWith(SUDUGUU_HOST) } catch { return false }
}
function isSuduguu(source: RuleSet): boolean {
  return (source as RuleSet & { id?: string }).id === 'suduguu' || isSuduguuUrl(source.bookSourceUrl)
}
function guardBook(b: GuardBook): SearchBook {
  return { ...b, sourceId: 'suduguu', sourceName: '速读谷', traditional: false }
}

// 七猫按域名短路到专用 API 适配器：它的规则依赖 @js:，通用引擎无法执行。
function qimaoBook(b: { name: string; author: string; kind: string; wordCount: string; intro: string; coverUrl: string; bookUrl: string }, source: BookSource): SearchBook {
  return {
    ...b, sourceId: source.id, sourceName: source.bookSourceName, traditional: false,
    lastChapter: ''
  }
}

// 轻量内存缓存：详情页与阅读器共享，避免重复网络往返。
const bookCache = new Map<string, BookInfo>()
const tocCache = new Map<string, { chapters: Chapter[]; nextUrl: string }>()
export const contentCache = new Map<string, ContentResult>()

// 持久化缓存：书籍详情与目录跨会话复用，显著降低书架/详情首屏等待。
// 仅缓存体积小的元数据，正文仍走内存缓存 + 预取，避免撑爆 localStorage 配额。
const DISK_CACHE_KEY = 'zyyue.diskCache.v1'
const DISK_TTL: Record<string, number> = { book: 10 * 60 * 1000, toc: 10 * 60 * 1000 }
interface DiskEntry<T> { t: number; v: T }
function readDiskCache(): Record<string, DiskEntry<unknown>> {
  try { return JSON.parse(localStorage.getItem(DISK_CACHE_KEY) || '{}') } catch { return {} }
}
let diskCache = readDiskCache()
function diskGet<T>(kind: string, key: string): T | null {
  const entry = diskCache[kind + '|' + key] as DiskEntry<T> | undefined
  if (!entry || Date.now() - entry.t > (DISK_TTL[kind] || 0)) return null
  return entry.v
}
function diskSet<T>(kind: string, key: string, value: T): void {
  diskCache[kind + '|' + key] = { t: Date.now(), v: value } as DiskEntry<unknown>
  try { localStorage.setItem(DISK_CACHE_KEY, JSON.stringify(diskCache)) } catch { /* 配额满时忽略 */ }
}
function dropDisk(kind: string, key: string): void {
  delete diskCache[kind + '|' + key]
  try { localStorage.setItem(DISK_CACHE_KEY, JSON.stringify(diskCache)) } catch { /* ignore */ }
}

// 当前启用的书源：读取一次并缓存，书源管理变更时通过 clearSourceCache 刷新。
let enabledSourcesCache: BookSource[] | null = null

export function clearSourceCache(): void {
  enabledSourcesCache = null
  bookCache.clear()
  tocCache.clear()
  contentCache.clear()
}

export function getEnabledSources(): BookSource[] {
  if (enabledSourcesCache) return enabledSourcesCache
  const state = loadSourceEnabled()
  enabledSourcesCache = ALL_SOURCES.filter(s => {
    // 红线：内置兜底源（速读谷）永远参与搜索，持久化状态不能关闭它。
    if (s.builtin && s.id === 'suduguu') return true
    const saved = state[s.id]
    return saved === undefined ? s.enabledDefault : saved
  })
  return enabledSourcesCache
}

function applyTraditional<T>(obj: T, traditional: boolean): T {
  if (!traditional) return obj
  const out = { ...(obj as object) } as Record<string, unknown>
  for (const k of Object.keys(out)) {
    if (typeof out[k] === 'string') out[k] = toSimplified(out[k] as string)
  }
  return out as T
}

async function requestViaRelay(url: string, charset: string): Promise<string> {
  const target = relayRawUrl(url, charset)
  let text: string
  if (isNative) {
    // 真机用 CapacitorHttp 走中转，避免 WebView fetch 的 CORS 与证书差异。
    const resp = await CapacitorHttp.get({
      url: target,
      headers: { 'User-Agent': UA, Accept: 'text/html,*/*' },
      responseType: 'arraybuffer'
    } as Parameters<typeof CapacitorHttp.get>[0])
    if (resp.status < 200 || resp.status >= 300) throw new Error('relay HTTP ' + resp.status)
    // 中转 /api/raw 已经按书源 charset 在服务端解码并以 UTF-8 返回，这里必须固定用 UTF-8。
    // 若再传原书源 charset（gb2312/gbk），会把 UTF-8 中文字节二次解码成乱码。
    text = decodeNativeData(resp.data, 'utf-8')
  } else {
    const resp = await fetch(target, { headers: { Accept: 'text/html,*/*' } })
    if (!resp.ok) throw new Error('relay HTTP ' + resp.status)
    text = await resp.text()
  }
  if (!text || text.startsWith('relay error:')) throw new Error(text || 'relay empty')
  return text
}

function base64ToArrayBuffer(value: string): ArrayBuffer {
  const clean = value.replace(/^data:[^,]*,/, '').replace(/\s/g, '')
  const binary = atob(clean)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

// CapacitorHttp 在不同 Android/iOS 版本与插件实现下，arraybuffer 响应可能表现为
// ArrayBuffer、字节数组、base64 字符串（常缺末尾 padding）或 data URI。统一稳健解码，
// 历史多次因 base64 未补 padding 导致正文/分类解析为 0 条（表现为「暂无书籍」）。
function decodeNativeData(data: unknown, charset: string): string {
  if (data instanceof ArrayBuffer) return decodeHtml(data, charset)
  if (Array.isArray(data)) return decodeHtml(new Uint8Array(data).buffer, charset)
  if (typeof data === 'string') {
    const clean = data.replace(/^data:[^,]*,/, '').replace(/\s/g, '')
    // 已是 HTML 文本：直接返回。
    if (/<[a-z][\s\S]*>/i.test(clean)) return data
    // 按 base64 处理：自动补齐 padding，不再要求原始长度是 4 的倍数。
    if (clean && /^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
      try {
        const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4)
        const html = decodeHtml(base64ToArrayBuffer(padded), charset)
        if (html && /<[a-z][\s\S]*>/i.test(html)) return html
      } catch (e) { /* 继续走原样返回，由上层校验拦截 */ }
    }
    return data
  }
  return String(data == null ? '' : data)
}

// 判定响应是否为有效 HTML 页面；非 HTML（base64 文本 / SPA 壳 / 错误页）必须走 relay 兜底。
function looksLikeHtml(text: string): boolean {
  if (!text || text.length < 120) return false
  if (/<div id="root"[\s>]/.test(text) || /<title>读书<\/title>/.test(text)) return false
  return /<html|<body|<div|<ul|<li|<table|<article|<section/i.test(text)
}

// 直连超时：慢站/被拦截站点不能把正文卡在「加载正文…」，超时即回退中转。
// 用 AbortController 同时覆盖 CapacitorHttp（原生层仍可能继续，但上层已切换）与 WebView fetch。
const DIRECT_TIMEOUT_MS = 5000

function withTimeout<T>(task: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label + ' timeout')), ms)
    task.then(
      v => { clearTimeout(timer); resolve(v) },
      e => { clearTimeout(timer); reject(e) }
    )
  })
}

async function requestDirect(url: string, charset: string, referer: string): Promise<string> {
  if (isNative) {
    const resp = await withTimeout(CapacitorHttp.get({
      url,
      headers: { 'User-Agent': UA, Referer: referer },
      responseType: 'arraybuffer',
      timeout: DIRECT_TIMEOUT_MS
    } as Parameters<typeof CapacitorHttp.get>[0]), DIRECT_TIMEOUT_MS, 'direct')
    if (resp.status < 200 || resp.status >= 300) throw new Error('HTTP ' + resp.status)
    const text = decodeNativeData(resp.data, charset)
    if (!looksLikeHtml(text)) throw new Error('直连响应无效')
    return text
  }
  const ctrl = new AbortController()
  const resp = await withTimeout(fetch(
    '/api/raw?url=' + encodeURIComponent(url) + '&charset=' + encodeURIComponent(charset),
    { signal: ctrl.signal }
  ), DIRECT_TIMEOUT_MS, 'direct')
  if (!resp.ok) throw new Error('HTTP ' + resp.status)
  const text = await resp.text()
  if (!looksLikeHtml(text)) throw new Error('代理返回无效内容')
  return text
}

// 详情页/目录页/正文页必须沿用书源声明的编码（多数飞卢源 searchUrl 后缀带 gbk/gb2312）。
// 历史版本在这三处硬编码 utf-8，导致 GBK 站点的章节列表与正文整片乱码。
function sourceCharset(source: RuleSet): string {
  const declared = (source as RuleSet & { charset?: string }).charset
  if (declared) return declared
  try {
    const fromSearch = resolveSearchUrl(source, '').charset
    if (fromSearch && fromSearch !== 'utf-8') return fromSearch
  } catch { /* 搜索规则异常时回退 utf-8 */ }
  return 'utf-8'
}

async function requestHtml(url: string, charset: string, source: RuleSet): Promise<string> {
  const referer = source.bookSourceUrl + '/'
  try {
    return await requestDirect(url, charset, referer)
  } catch (directError) {
    try {
      return await requestViaRelay(url, charset)
    } catch (relayError) {
      throw new Error('连接书源失败，请检查网络后重试')
    }
  }
}

// 书源连通性探测结果。
// ok：2xx 正常；limited：收到 HTTP 响应但被站点拦截（403 / 404 / Cloudflare 挑战等）；
// down：网络层失败（DNS / 超时 / 连接重置）。站点返回 403 并不等于服务器不可达。
export interface SourceProbe {
  // ok：2xx；limited：服务器有应答但拦截（403/404）；
  // unknown：站点已验证在线，但当前网络路径超时；down：网络层失败。
  state: 'ok' | 'limited' | 'unknown' | 'down'
  ms: number
  status: number
}

function probeState(status: number): SourceProbe['state'] {
  if (status <= 0) return 'down'
  return status >= 200 && status < 300 ? 'ok' : 'limited'
}

function statusFromError(e: unknown): number {
  const msg = String((e as { message?: unknown } | null)?.message || e || '')
  const m = msg.match(/(?:HTTP|status|code)\D{0,6}(\d{3})/i)
  return m ? Number(m[1]) : 0
}

async function probeDirect(url: string): Promise<SourceProbe> {
  const start = Date.now()
  try {
    const resp = await CapacitorHttp.get({
      url,
      headers: { 'User-Agent': UA, Referer: url },
      responseType: 'arraybuffer'
    } as Parameters<typeof CapacitorHttp.get>[0])
    const status = Number(resp.status) || statusFromError(resp)
    return { state: probeState(status), ms: Date.now() - start, status }
  } catch (e) {
    const status = statusFromError(e)
    return { state: probeState(status), ms: Date.now() - start, status }
  }
}

async function probeViaRelay(url: string): Promise<SourceProbe> {
  const start = Date.now()
  try {
    const resp = await fetch(relayProbeUrl(url), { headers: { Accept: 'application/json' } })
    if (!resp.ok) return { state: 'down', ms: Date.now() - start, status: 0 }
    const data = await resp.json() as { ok?: boolean; status?: number; ms?: number }
    const status = Number(data.status) || 0
    const state = data.ok === false && status <= 0 ? 'down' : probeState(status)
    return { state, ms: Number(data.ms) || (Date.now() - start), status }
  } catch {
    return { state: 'down', ms: Date.now() - start, status: 0 }
  }
}

export async function probeSource(source: BookSource): Promise<SourceProbe> {
  const url = source.bookSourceUrl + '/'
  if (isNative) {
    const direct = await probeDirect(url)
    // 只有网络层失败才走中转；403/404 说明服务器有应答，直接按受限处理。
    if (direct.state !== 'down') return direct
    const viaRelay = await probeViaRelay(url)
    if (viaRelay.state !== 'down') return viaRelay
    // 中转也失败：已验证在线的站点降级为「网络受限」，避免误报不可达。
    if (source.fallbackOnline) return { state: 'unknown', ms: direct.ms, status: 0 }
    return direct
  }
  const viaRelay = await probeViaRelay(url)
  if (viaRelay.state !== 'down' || !source.fallbackOnline) return viaRelay
  return { state: 'unknown', ms: viaRelay.ms, status: 0 }
}

// 兼容旧调用：正常/受限返回毫秒，网络不可达返回 -1。
export async function measureSourceLatency(source: BookSource): Promise<number> {
  const p = await probeSource(source)
  return p.state === 'down' ? -1 : p.ms
}

// 单个书源的搜索进度：供搜索页做「多源同步搜索」实时展示与来源标记。
export interface SourceSearchState {
  id: string
  name: string
  status: 'pending' | 'ok' | 'fail'
  count: number
  ms: number
}

// 精准度：书名完全等于关键词 > 书名以关键词开头 > 书名包含 > 作者包含 > 其他。
// 排序后 results 前排即最精准匹配，避免长尾模糊结果淹没真正想找的书。
export function searchRelevance(b: SearchBook, key: string): number {
  const k = key.trim().toLowerCase()
  const name = String(b.name || '').replace(/\s+/g, '').toLowerCase()
  const author = String(b.author || '').replace(/\s+/g, '').toLowerCase()
  if (!k) return 9
  if (name === k) return 0
  if (name.startsWith(k)) return 1
  if (name.includes(k)) return 2
  if (author && author.includes(k)) return 3
  return 9
}

function exactOnly(books: SearchBook[], key: string): SearchBook[] {
  const k = key.trim().toLowerCase().replace(/\s+/g, '')
  if (!k) return books
  return books.filter(b => {
    const name = String(b.name || '').replace(/\s+/g, '').toLowerCase()
    const author = String(b.author || '').replace(/\s+/g, '').toLowerCase()
    return name.includes(k) || (!!author && author.includes(k))
  })
}

// 封面 URL 清洗：书源规则拼出的畸形 URL（## 正则尾巴、data URI 占位、HTML 片段、
// 超长字符串）会让 <img> 加载失败或撑破布局，统一在这里拦截。
// 返回空串表示无封面，展示层会回退到书名首字占位。
export function cleanCoverUrl(value: string): string {
  let url = String(value || '').trim()
  if (!url) return ''
  // 多个候选以 \n 分隔时取首个有效项。
  url = url.split('\n').map(x => x.trim()).find(x => !!x) || ''
  // 正则规则残留：如 /files/xxx.jpg##.htm、xxx.jpg###。
  url = url.replace(/##[\s\S]*$/, '')
  // 懒加载占位图：透明 GIF / 1x1 data URI 一律视为无封面。
  if (/^data:image\/(gif|png);base64,/i.test(url) && url.length < 300) return ''
  // 页面 HTML 被误当封面（以 < 开头或含标签）。
  if (url.startsWith('<') || /<(li|img|a|div|span)\b/i.test(url)) return ''
  // 协议相对 URL（//bookcover.yuewen.com/...）来自阅文系站点，补全 https 而非丢弃。
  if (url.startsWith('//')) url = 'https:' + url
  if (!/^https?:\/\//i.test(url)) return ''
  if (url.length > 800) return ''
  try {
    const u = new URL(url)
    if (!/^https?:$/.test(u.protocol)) return ''
    return u.toString()
  } catch { return '' }
}

function withCleanCover<T extends object>(obj: T): T {
  const coverUrl = (obj as Record<string, unknown>).coverUrl
  if (typeof coverUrl !== 'string') return obj
  return { ...obj, coverUrl: cleanCoverUrl(coverUrl) } as T
}

// 单个书源的搜索：带超时与重试。
// 速读谷是兜底红线，额外给两次重试与更宽松的超时，确保任何情况下都能返回结果。
async function searchOneSource(source: BookSource, key: string): Promise<SearchBook[]> {
  // 速读谷独立通道：不经过共享引擎与请求链路，空结果会自动换通道重试。
  if (isSuduguu(source)) return (await guardSearch(key)).map(guardBook)
  // 七猫专用通道：按域名识别，绕过通用规则引擎与 HTML 抓取。
  if (isQimao(source)) return (await qimaoSearch(key)).map(b => qimaoBook(b, source))
  const isFallback = false
  const attempts = 1
  let lastError: unknown
  for (let i = 0; i < attempts; i++) {
    try {
      const target = resolveSearchUrl(source, key)
      const html = await requestHtml(target.url, target.charset, source)
      const list = parseSearch(html, source) as unknown as Record<string, string>[]
      return list.map(item => withCleanCover(applyTraditional({
        ...item,
        sourceId: source.id,
        sourceName: source.bookSourceName,
        traditional: !!source.traditional
      }, !!source.traditional))) as unknown as SearchBook[]
    } catch (e) {
      lastError = e
      if (i < attempts - 1) await new Promise(r => setTimeout(r, 300 * (i + 1)))
    }
  }
  throw lastError
}

// 多源同步搜索：每个书源独立并发，任一源返回即推送一次结果，
// 让搜索页实时显示各源状态与「来源」角标（参考千阅多源搜索）。
export function searchWithProgress(
  key: string,
  onUpdate: (states: SourceSearchState[], books: SearchBook[]) => void
): Promise<SearchBook[]> {
  const sources = getEnabledSources()
  const states: SourceSearchState[] = sources.map(s => ({ id: s.id, name: s.bookSourceName, status: 'pending', count: 0, ms: 0 }))
  const merged: SearchBook[] = []
  const seen = new Set<string>()
  const push = (books: SearchBook[]) => {
    const sorted = books
      .slice()
      .sort((a, b) => searchRelevance(a, key) - searchRelevance(b, key))
    onUpdate(states.map(s => ({ ...s })), sorted)
  }
  push([])
  return Promise.all(sources.map(async (source, si) => {
    const start = Date.now()
    try {
      let books = await searchOneSource(source, key)
      // 精准过滤：仅保留书名或作者命中关键词的结果。
      books = exactOnly(books, key)
      let added = 0
      for (const b of books) {
        // 保留不同书源的同名书，由用户在结果里自行选择来源；仅同书源内去重。
        const dedupe = b.name.trim() + '|' + b.author.trim() + '|' + b.sourceId
        if (!b.name || seen.has(dedupe)) continue
        seen.add(dedupe)
        merged.push(b)
        added++
      }
      states[si] = { ...states[si], status: 'ok', count: added, ms: Date.now() - start }
    } catch {
      states[si] = { ...states[si], status: 'fail', ms: Date.now() - start }
    }
    push(merged)
  })).then(() => {
    const exact = exactOnly(merged, key)
    return exact.length ? exact : merged
  })
}

export async function search(key: string): Promise<SearchBook[]> {
  return searchWithProgress(key, () => {})
}

// 分类结果内存缓存：同一分类短期内重复进入不再往返书源。
const exploreCache = new Map<string, { at: number; books: SearchBook[] }>()
const EXPLORE_TTL = 10 * 60 * 1000

export async function explore(groupUrl: string, sourceId?: string, fresh = false): Promise<SearchBook[]> {
  const cacheKey = (sourceId || 'all') + '|' + groupUrl
  const cached = exploreCache.get(cacheKey)
  if (!fresh && cached && Date.now() - cached.at < EXPLORE_TTL) return cached.books
  // 指定书源时只从该书源加载分类；否则并发加载全部启用书源。
  const sources = sourceId ? ALL_SOURCES.filter(s => s.id === sourceId) : getEnabledSources()
  const results = await Promise.allSettled(sources.map(async source => {
    // 速读谷独立通道：分类页也走专用解析，杜绝共享链路污染。
    if (isSuduguu(source)) {
      const name = SOURCE_CATEGORY_NAME(groupUrl)
      const group = source.exploreGroups?.find(g => g.name === name)
      const path = group?.url || groupUrl
      return (await guardExplore(path)).map(guardBook)
    }
    // 七猫发现页：官方 API 没有对应分类页，用分类名走搜索通道。
    if (isQimao(source)) {
      const keyword = SOURCE_CATEGORY_NAME(groupUrl)
      if (!keyword) return []
      return (await qimaoSearch(keyword)).map(b => qimaoBook(b, source))
    }
    // 按书源自身分类配置解析路径；没有分类页的书源（云起/得奇等）改用分类名走搜索通道，
    // 这样发现页同样能出书，而不是拿速读谷的 /xuanhuan/ 去拼域名导致 404「暂无书籍」。
    const ownPath = sourceGroupUrl(source, groupUrl)
    let list: Record<string, string>[]
    if (ownPath) {
      const full = absoluteUrl(ownPath, source.bookSourceUrl)
      const html = await requestHtml(full, sourceCharset(source), source)
      list = parseExplore(html, source) as unknown as Record<string, string>[]
    } else {
      const keyword = SOURCE_CATEGORY_NAME(groupUrl)
      if (!keyword) return []
      const target = resolveSearchUrl(source, keyword)
      const html = await requestHtml(target.url, target.charset, source)
      list = parseSearch(html, source) as unknown as Record<string, string>[]
    }
    return list.map(item => withCleanCover(applyTraditional({
      ...item,
      sourceId: source.id,
      sourceName: source.bookSourceName,
      traditional: !!source.traditional
    }, !!source.traditional))) as unknown as SearchBook[]
  }))
  const merged: SearchBook[] = []
  const seen = new Set<string>()
  for (const r of results) {
    if (r.status !== 'fulfilled') continue
    for (const b of r.value) {
      const dedupe = b.name.trim() + '|' + b.author.trim()
      if (!b.name || seen.has(dedupe)) continue
      seen.add(dedupe)
      merged.push(b)
    }
  }
  exploreCache.set(cacheKey, { at: Date.now(), books: merged })
  return merged
}

// 后台预取相邻分类，首屏切换分类时命中缓存，消除等待。
export function prefetchExplore(groupUrl: string, sourceId?: string): void {
  const cacheKey = (sourceId || 'all') + '|' + groupUrl
  if (exploreCache.has(cacheKey)) return
  void explore(groupUrl, sourceId).catch(() => {})
}

function SOURCE_CATEGORY_NAME(path: string): string {
  const map: Record<string, string> = {
    xuanhuan: '玄幻', xianxia: '仙侠', dushi: '都市', lishi: '历史',
    junshi: '军事', kehuan: '科幻', yanqing: '言情'
  }
  const m = path.match(/([a-z]+)/i)
  return m ? (map[m[1]] || '') : ''
}

// 书源自身分类路径：优先 exploreGroups 按分类名匹配；否则解析 exploreUrl（JSON/换行格式）。
// 关键：绝不把速读谷的 /xuanhuan/ 之类路径拼到别的书源域名——那些站点多为 404 或空页，
// 这正是云起书院 / 七猫 / 得奇在发现页显示「暂无书籍」的根因。
function sourceGroupUrl(source: BookSource, groupUrl: string): string | null {
  const name = SOURCE_CATEGORY_NAME(groupUrl)
  const matched = source.exploreGroups?.find(g => g.name === name)
  if (matched) return matched.url
  // exploreUrl 为 JSON 数组：[{title,url}] 或 [{name,url}]，{{page}} 用 1 兜底。
  const raw = String((source as BookSource & { exploreUrl?: string }).exploreUrl || '').trim()
  if (!raw) return null
  try {
    const arr = JSON.parse(raw) as { title?: string; name?: string; url?: string }[]
    if (!Array.isArray(arr) || !arr.length) return null
    const hit = arr.find(g => (g.title || g.name) === name)
    if (!hit?.url) return null
    return hit.url.replace(/\{\{page\}\}/g, '1')
  } catch { /* 非 JSON 的换行格式：名称::url */ }
  for (const line of raw.split('\n')) {
    const i = line.indexOf('::')
    if (i > 0 && line.slice(0, i).trim() === name) {
      return line.slice(i + 2).trim().replace(/\{\{page\}\}/g, '1')
    }
  }
  return null
}

// 按 URL 反查书源：显式 sourceId 优先，避免自定义域名匹配失败后误用速读谷规则解析别的站点。
function sourceOf(url: string, sourceId?: string): BookSource {
  if (sourceId) {
    const s = ALL_SOURCES.find(x => x.id === sourceId)
    if (s) return s
  }
  return sourceForUrl(url)
}

export async function getBook(url: string, sourceId?: string): Promise<BookInfo> {
  const source = sourceOf(url, sourceId)
  const full = absoluteUrl(url, source.bookSourceUrl)
  // 七猫书籍 URL 使用 qimao:// scheme，absoluteUrl 不会改动它。
  if (isQimao(source) || isQimaoUrl(full)) {
    const cached = bookCache.get(full)
    if (cached) return cached
    const id = parseQimaoBookUrl(full)
    if (!id) throw new Error('七猫书籍地址无效')
    const info = await qimaoBookInfo(id)
    const final: BookInfo = {
      name: info.name, author: info.author, kind: info.kind, wordCount: info.wordCount,
      lastChapter: info.lastChapter, intro: info.intro, coverUrl: cleanCoverUrl(info.coverUrl),
      tocUrl: full, bookUrl: full
    }
    bookCache.set(full, final)
    return final
  }
  if (isSuduguu(source) || isSuduguuUrl(full)) {
    const cached = bookCache.get(full)
    if (cached) return cached
    const guardCached = await guardBookAndToc(full)
    const final = { ...guardCached.info, bookUrl: full } as BookInfo
    bookCache.set(full, final)
    diskSet('book', full, final)
    return final
  }
  const cached = bookCache.get(full)
  if (cached) return cached
  const disk = diskGet<BookInfo>('book', full)
  if (disk) { bookCache.set(full, disk); return disk }
  const html = await requestHtml(full, sourceCharset(source), source)
  const info = parseBookInfo(html, source, full) as unknown as BookInfo
  const final = withCleanCover(applyTraditional(info, !!source.traditional)) as BookInfo
  bookCache.set(full, final)
  diskSet('book', full, final)
  return final
}

export async function getToc(url: string, sourceId?: string): Promise<{ chapters: Chapter[]; nextUrl: string }> {
  const source = sourceOf(url, sourceId)
  const full = absoluteUrl(url, source.bookSourceUrl)
  if (isQimao(source) || isQimaoUrl(full)) {
    const cached = tocCache.get(full)
    if (cached) return cached
    const id = parseQimaoBookUrl(full)
    if (!id) throw new Error('七猫书籍地址无效')
    const chapters = await qimaoToc(id)
    const result = { chapters, nextUrl: '' }
    tocCache.set(full, result)
    return result
  }
  if (isSuduguu(source) || isSuduguuUrl(full)) {
    const cached = tocCache.get(full)
    if (cached) return cached
    const chapters = await guardToc(full) as unknown as Chapter[]
    const result = { chapters, nextUrl: '' }
    tocCache.set(full, result)
    diskSet('toc', full, result)
    return result
  }
  const cached = tocCache.get(full)
  if (cached) return cached
  const disk = diskGet<{ chapters: Chapter[]; nextUrl: string }>('toc', full)
  if (disk) { tocCache.set(full, disk); return disk }
  const html = await requestHtml(full, sourceCharset(source), source)
  const r = parseToc(html, source, full)
  const result = {
    chapters: r.chapters.map(c => applyTraditional(c as unknown as Chapter, !!source.traditional)) as Chapter[],
    nextUrl: r.nextUrl
  }
  tocCache.set(full, result)
  diskSet('toc', full, result)
  return result
}

// 强制刷新目录（更新检测专用）：跳过磁盘缓存，成功写回缓存。
export async function refreshToc(url: string, sourceId?: string): Promise<{ chapters: Chapter[]; nextUrl: string }> {
  const source = sourceOf(url, sourceId)
  const full = absoluteUrl(url, source.bookSourceUrl)
  dropDisk('toc', full)
  tocCache.delete(full)
  return await getToc(full, sourceId)
}

export async function getContent(url: string, sourceId?: string): Promise<ContentResult> {
  const source = sourceOf(url, sourceId)
  const full = absoluteUrl(url, source.bookSourceUrl)
  if (isQimao(source) || isQimaoUrl(full)) {
    return await qimaoContent(full) as unknown as ContentResult
  }
  if (isSuduguu(source) || isSuduguuUrl(full)) {
    return await guardContent(full) as unknown as ContentResult
  }
  const html = await requestHtml(full, sourceCharset(source), source)
  const r = parseContent(html, source, full)
  return applyTraditional(r, !!source.traditional) as ContentResult
}

// 从正文 HTML 中识别章节标题段落。速读谷每章正文首个 <p> 即「第X章 …」标题，
// 站点在章末「下一页」直接跳到下一章时，该标题会混入上一章正文，需要剔除。
function chapterTitleFromHtml(html: string): string {
  const first = html.match(/<p[^>]*>\s*([\s\S]*?)\s*<\/p>/i)
  if (!first) return ''
  const text = first[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()
  return /^第[0-9零一二三四五六七八九十百千万两]+[章节回卷部]/.test(text) ? text : ''
}

// 提取章节序号用于跨章比对：优先阿拉伯数字，其次中文数字。
function chapterNumber(text: string): string {
  const m = text.match(/第\s*([0-9零一二三四五六七八九十百千万两]+)\s*[章节回卷部]/)
  return m ? m[1] : ''
}

export async function getContentChain(
  firstUrl: string,
  maxPages = 5,
  sourceId?: string,
  onFirstPage?: (r: ContentResult) => void
): Promise<ContentResult> {
  const cached = contentCache.get(firstUrl)
  if (cached) return cached
  let url = firstUrl
  let title = ''
  let baseNo = ''
  const parts: string[] = []
  const seen = new Set<string>()
  for (let i = 0; i < maxPages && url; i++) {
    if (seen.has(url)) break
    seen.add(url)
    const r = await getContent(url, sourceId)
    title = title || r.title
    // 第一页到达即刻回调：Reader 先渲染首屏、关闭「加载正文…」，后续分页后台补全。
    // 不写入 contentCache（内容未完整），避免翻章时拿到半章。
    if (i === 0 && onFirstPage) onFirstPage({ title: r.title, content: r.content, nextUrl: '' })
    const inlineTitle = chapterTitleFromHtml(r.content)
    const pageNo = chapterNumber(inlineTitle || r.title)
    if (i === 0) baseNo = pageNo
    // 跨章保护：分页正文或标题出现与本章不同的章节号，说明站点「下一页」已跳到下一章，停止拼接。
    // 这是速读谷分章偏移的根因：章末「下一页」指向下一章首页，导致下一章前半段混入上一章。
    if (i > 0 && pageNo && baseNo && pageNo !== baseNo) break
    // 剔除本章后续分页里重复的本章标题段（首页保留标题，后续页去掉）。
    let content = r.content
    if (i > 0 && inlineTitle && chapterNumber(inlineTitle) === baseNo) {
      content = content.replace(/<p[^>]*>\s*[\s\S]*?<\/p>/i, '')
    }
    parts.push(content)
    if (!r.nextUrl || r.nextUrl === url) break
    url = r.nextUrl
  }
  const result = { title, content: parts.join('<hr/>'), nextUrl: '' }
  contentCache.set(firstUrl, result)
  return result
}

export function prefetchContent(url: string): void {
  if (url && !contentCache.has(url)) void getContentChain(url).catch(() => {})
}

export async function fetchCover(url: string): Promise<string> {
  try { return (await getBook(url)).coverUrl || '' } catch { return '' }
}

export const SOURCE_NAMES = ALL_SOURCES.map(s => s.bookSourceName)
