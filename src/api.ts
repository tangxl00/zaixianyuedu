import { readerStorage as localStorage } from './account/storage'
import { Capacitor, CapacitorHttp } from '@capacitor/core'
import {
  resolveSearchUrl, parseSearch, parseExplore, parseBookInfo, parseToc, parseContent,
  decodeHtml, absoluteUrl, type RuleSet
} from './booksource/engine'
import { ALL_SOURCES, sourceForUrl, type BookSource } from './booksource/registry'
import {
  isQimao, qimaoSearch, qimaoBookInfo, qimaoToc, qimaoContent,
  parseQimaoBookUrl
} from './booksource/qimao-adapter'
import { toSimplified } from './booksource/zh'
import { loadShelf, loadSourceEnabled } from './store'
import { relayProbeUrl, relayRawUrl } from './config'
import { library } from './library'
import { CACHE_LIMIT_BYTES, idbGetContent, idbSetContent, idbClearContent, idbContentStats } from './content-idb'

import {metric,guarded,limited} from './health'
import { getAppConfig } from './app-config'
export interface BookMeta{status?:string;updateTime?:string;published?:string;popularity?:string}
export interface SearchBook extends BookMeta {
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

export interface BookInfo extends BookMeta {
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

// 七猫按域名短路到专用 API 适配器：它的规则依赖 @js:，通用引擎无法执行。
function qimaoBook(b: { name: string; author: string; kind: string; wordCount: string; intro: string; coverUrl: string; bookUrl: string }, source: BookSource): SearchBook {
  return {
    ...b, sourceId: source.id, sourceName: source.bookSourceName, traditional: false,
    lastChapter: ''
  }
}

// 轻量内存缓存：详情页与阅读器共享，避免重复网络往返。
class BoundedMap<K,V> extends Map<K,V>{
  set(k:K,v:V){super.set(k,v);if(this.size>80)this.delete(this.keys().next().value!);return this}
}
const bookCache = new BoundedMap<string, BookInfo>()
const staticLists = new WeakMap<BookSource, { at: number; books: SearchBook[] }>()
const tocCache = new BoundedMap<string, { chapters: Chapter[]; nextUrl: string }>()
class RecentContent extends Map<string, ContentResult> {
  set(key: string, value: ContentResult) {
    this.delete(key)
    super.set(key,value)
    if (this.size > 40) this.delete(this.keys().next().value!)
    return this
  }
}
export const contentCache = new RecentContent()
type Toc = { chapters: Chapter[]; nextUrl: string }
const tocJobs = new Map<string, Promise<Toc>>()
const jobs = new Map<string, {
  promise: Promise<ContentResult>
  first?: ContentResult
  listeners: Set<(value: ContentResult) => void>
}>()
export interface ReadingCache {
  bytes: number
  removed: number
  cleared: 'manual' | 'auto' | null
}

let cacheQueue: Promise<void> = Promise.resolve()
let cacheGeneration = 0
function enqueueCache(task: () => Promise<ReadingCache>): Promise<ReadingCache> {
  const result = cacheQueue.then(task)
  cacheQueue = result.then(() => {}, () => {})
  return result
}

async function inspectCache(manual: boolean): Promise<ReadingCache> {
  const body = await idbContentStats()
  const raw = localStorage.getItem(DISK_CACHE_KEY)
  const bytes = body.bytes + (raw && raw !== '{}' ? new Blob([raw]).size : 0)
  const result: ReadingCache = { bytes, removed: 0, cleared: null }
  if (manual || bytes > CACHE_LIMIT_BYTES) {
    ++cacheGeneration
    await idbClearContent()
    localStorage.removeItem(DISK_CACHE_KEY)
    diskCache = {}
    for (const source of ALL_SOURCES) staticLists.delete(source)
    bookCache.clear()
    tocCache.clear()
    contentCache.clear()
    result.cleared = manual ? 'manual' : 'auto'
    result.removed = bytes
    result.bytes = 0
  }
  window.dispatchEvent(new CustomEvent('reading-cache-change', {detail:result}))
  return result
}

export function checkReadingCache(manual = false) {
  return enqueueCache(() => inspectCache(manual))
}

function cacheChapter(key: string, data: ContentResult, generation: number) {
  void enqueueCache(async () => {
    if (generation === cacheGeneration) await idbSetContent(key, data)
    return inspectCache(false)
  }).catch(() => { /* 缓存不可写时继续显示已取回的正文 */ })
}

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
  try {
    localStorage.setItem(DISK_CACHE_KEY, JSON.stringify(diskCache))
    void checkReadingCache().catch(() => {})
  } catch { /* 配额满时忽略 */ }
}
function dropDisk(kind: string, key: string): void {
  delete diskCache[kind + '|' + key]
  try {
    localStorage.setItem(DISK_CACHE_KEY, JSON.stringify(diskCache))
    void checkReadingCache().catch(() => {})
  } catch { /* ignore */ }
}

// 当前启用的书源：读取一次并缓存，书源管理变更时通过 clearSourceCache 刷新。
let enabledSourcesCache: BookSource[] | null = null

export function clearSourceCache(): void {
  enabledSourcesCache = null
  for (const source of ALL_SOURCES) staticLists.delete(source)
  exploreCache.clear()
  bookCache.clear()
  tocCache.clear()
  contentCache.clear()
}

export function getEnabledSources(): BookSource[] {
  if (enabledSourcesCache) return enabledSourcesCache
  const state = loadSourceEnabled()
  enabledSourcesCache = ALL_SOURCES.filter(s => {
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

async function requestViaRelay(url: string, charset: string,signal?:AbortSignal): Promise<string> {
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
    const resp = await fetch(target, {signal, headers: { Accept: 'text/html,*/*' } })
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
  if (data && typeof data === 'object' && !(data instanceof ArrayBuffer) &&
      (!Array.isArray(data) || !data.length || typeof data[0] !== 'number')) return JSON.stringify(data)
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
        if (html && /<[a-z][\s\S]*>|^\s*[\[{]/i.test(html)) return html
      } catch (e) { /* 继续走原样返回，由上层校验拦截 */ }
    }
    return data
  }
  return String(data == null ? '' : data)
}

// 判定响应是否为有效 HTML 页面；非 HTML（base64 文本 / SPA 壳 / 错误页）必须走 relay 兜底。
function looksLikeHtml(text: string): boolean {
  if (/^\s*[\[{]/.test(text)) {
    try { return typeof JSON.parse(text) === 'object' } catch { return false }
  }
  if (!text || text.length < 120) return false
  if (/<div id="root"[\s>]/.test(text) || /<title>读书<\/title>/.test(text)) return false
  return /<html|<body|<div|<ul|<li|<table|<article|<section/i.test(text)
}

// 直连快速失败：直连是"更快"的通道，给 3s 抢速度；超时即让中转兜底胜出。
// 中转是"更稳"的通道：回源站实测 1.5–1.8s，真机移动网络叠加 Cap 层握手会更久，
// 必须给足超时，否则直连/中转同时 3s 超时会导致三条路全灭、误报「连接失败」。
const DIRECT_TIMEOUT_MS = 3000
const RELAY_TIMEOUT_MS = 12000
const DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'

function withTimeout<T>(task: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(label + ' timeout')), ms)
    task.then(
      v => { clearTimeout(timer); resolve(v) },
      e => { clearTimeout(timer); reject(e) }
    )
  })
}

async function requestDirect(url: string, charset: string, referer: string, ua: string = UA,signal?:AbortSignal): Promise<string> {
  if (isNative) {
    const resp = await withTimeout(CapacitorHttp.get({
      url,
      headers: { 'User-Agent': ua, Referer: referer },
      responseType: 'arraybuffer',
      timeout: DIRECT_TIMEOUT_MS
    } as Parameters<typeof CapacitorHttp.get>[0]), DIRECT_TIMEOUT_MS, 'direct')
    if (resp.status < 200 || resp.status >= 300) throw new Error('HTTP ' + resp.status)
    const text = decodeNativeData(resp.data, charset)
    if (!looksLikeHtml(text)) throw new Error('直连响应无效')
    return text
  }
  const ctrl = new AbortController()
  signal?.addEventListener('abort',()=>ctrl.abort(),{once:true})
  const resp = await withTimeout(fetch(
    '/api/raw?url=' + encodeURIComponent(url) + '&charset=' + encodeURIComponent(charset),
    { signal: ctrl.signal }
  ), DIRECT_TIMEOUT_MS, 'direct')
  if (!resp.ok) throw new Error('HTTP ' + resp.status)
  const text = await resp.text()
  if (!looksLikeHtml(text)) throw new Error('代理返回无效内容')
  return text
}

// 旧式搜索表单会用 Location 指向一次性的搜索结果页。只允许一个同源数字编号。
function searchResultLocation(url: string, headers: Record<string, string>): string {
  const start = new URL(url)
  const location = Object.entries(headers).find(([k]) => k.toLowerCase() === 'location')?.[1]
  if (start.protocol !== 'https:' || !/^\/e\/search\/index(?:page|search)?\.php$/.test(start.pathname) ||
      !location || location.length > 512) throw new Error('不支持的搜索跳转')
  const next = new URL(location, start)
  if (next.origin !== start.origin || next.username || next.password || next.hash ||
      !/^\/e\/search\/result\/\?searchid=\d{1,18}$/.test(next.pathname + next.search)) {
    throw new Error('无效的搜索结果地址')
  }
  return next.href
}

// 表单始终直连，禁止客户端自动跳转。若结果页单独返回，用它解析相对链接。
function requestSearch(target: ReturnType<typeof resolveSearchUrl>, source: RuleSet, signal?: AbortSignal) {
  const { url, body, charset } = target
  if (body === undefined) return requestHtml(url, charset, source, signal).then(html => ({ html, base: url }))
  return guarded(source.bookSourceUrl, async () => {
    if (signal?.aborted) throw new Error('已取消')
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded' }
    const timeout = 10000
    let text: string
    let base = url
    if (isNative) {
      let resp = await withTimeout(CapacitorHttp.post({
        url, data: body, disableRedirects: true, responseType: 'arraybuffer',
        connectTimeout: timeout, readTimeout: timeout,
        headers: { ...headers, 'User-Agent': UA, Referer: new URL(url).origin + '/' }
      }), timeout, 'search')
      if ([301, 302, 303].includes(resp.status)) {
        if (signal?.aborted) throw new Error('已取消')
        base = searchResultLocation(url, resp.headers)
        resp = await withTimeout(CapacitorHttp.get({
          url: base, disableRedirects: true, responseType: 'arraybuffer',
          connectTimeout: timeout, readTimeout: timeout,
          headers: { 'User-Agent': UA, Referer: url }
        }), timeout, 'search result')
      }
      if (resp.status < 200 || resp.status >= 300) throw new Error('HTTP ' + resp.status)
      text = decodeNativeData(resp.data, charset)
    } else {
      const controller = new AbortController()
      const abort = () => controller.abort()
      const timer = setTimeout(abort, timeout)
      signal?.addEventListener('abort', abort, { once: true })
      try {
        const resp = await fetch(url, { method: 'POST', body, headers, credentials: 'omit',
          redirect: 'error', signal: controller.signal })
        if (!resp.ok) throw new Error('HTTP ' + resp.status)
        text = decodeHtml(await resp.arrayBuffer(), charset)
      } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', abort)
      }
    }
    if (signal?.aborted) throw new Error('已取消')
    if (!looksLikeHtml(text)) throw new Error('搜索响应无效')
    return { html: text, base }
  }, signal)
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

// 共享请求链路（v2.0.8.1 修正）：直连快速失败 → 中转宽松兜底 → 桌面 UA 直连兜底。
// 顺序尝试而非竞速：竞速会让直连抢先返回一个"看起来像 HTML"的错误页/拦截页，
// 解析后得到空白详情与空目录（用户反馈的「点书空白、章节没了」根因）。
// 直连 3s 抢速度；中转 12s 保证真机慢网络下能回源成功；最后桌面 UA 再 3s 直连兜底。
function requestHtml(url:string,charset:string,source:RuleSet,signal?:AbortSignal){
  return guarded(source.bookSourceUrl,()=>fetchPage(url,charset,source,signal),signal)
}
async function fetchPage(url: string, charset: string, source: RuleSet,signal?:AbortSignal): Promise<string> {
  const target = new URL(url)
  if (!/^https?:$/.test(target.protocol) || target.username || target.password) throw new Error('书源链接无效')
  const referer = new URL(source.bookSourceUrl).origin + '/'
  // 1) 直连（移动 UA），3s 快速失败
  try {
    return await requestDirect(url, charset, referer,UA,signal)
  } catch { /* 直连失败，转中转 */ }
  if(signal?.aborted)throw new Error('已取消')
  // 2) 中转兜底，12s 宽松超时（真机慢网络也能拿到回源结果）
  try {
    return await withTimeout(requestViaRelay(url, charset,signal), RELAY_TIMEOUT_MS, 'relay')
  } catch { /* 中转失败，最后桌面 UA 兜底 */ }
  if(signal?.aborted)throw new Error('已取消')
  // 3) 桌面 UA 直连兜底，弥补取消速读谷独立通道后丢失的双 UA 抗封能力
  try {
    return await withTimeout(requestDirect(url, charset, referer, DESKTOP_UA,signal), DIRECT_TIMEOUT_MS, 'desktop')
  } catch {
    throw new Error('连接书源失败，请检查网络后重试')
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

type SearchMode = 'keyword' | 'exactTitle'

function filterSearchBooks(books: SearchBook[], key: string, mode: SearchMode): SearchBook[] {
  // 换源只比较完整书名，不做大小写、标点、空格归一化，也不匹配作者。
  if (mode === 'exactTitle') return books.filter(b => b.name === key)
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
async function searchOneSource(source: BookSource, key: string, signal?: AbortSignal, mode: SearchMode = 'keyword'): Promise<SearchBook[]> {
  // 同域的公开网页也可能有自己的 HTML 规则，优先按用户导入的规则解析。
  if (isQimao(source) && !source.ruleSearch?.bookList) return (await guarded(source.id,()=>qimaoSearch(key),signal)).map(b => qimaoBook(b, source))
  if (signal?.aborted) throw new Error('已取消')
  const local = source.ruleSearch?.localFilter === 'true' && !/\{\s*key\s*\}/.test(source.searchUrl || '')
  const cached = local && staticLists.get(source)
  if (cached && Date.now() - cached.at < 300000) return filterSearchBooks(cached.books, key, mode)
  const generation = cacheGeneration
  const target = resolveSearchUrl(source, key)
  const { html, base } = await requestSearch(target, source, signal)
  const books = parseSearch(html, source, base).map(item => withCleanCover(applyTraditional({
    ...item,
    sourceId: source.id,
    sourceName: source.bookSourceName,
    traditional: !!source.traditional
  }, !!source.traditional))) as unknown as SearchBook[]
  if (!local) return books
  if (books.length && books.length <= 1500 && generation === cacheGeneration) {
    staticLists.set(source, { at: Date.now(), books })
  }
  return filterSearchBooks(books, key, mode)
}

// 多源同步搜索：每个书源独立并发，任一源返回即推送一次结果，
// 让搜索页实时显示各源状态与「来源」角标（参考千阅多源搜索）。
export function searchWithProgress(
  key: string,
  onUpdate: (states: SourceSearchState[], books: SearchBook[]) => void, signal?: AbortSignal,
  mode: SearchMode = 'keyword'
): Promise<SearchBook[]> {
  const sources = getEnabledSources()
  const states: SourceSearchState[] = sources.map(s => ({ id: s.id, name: s.bookSourceName, status: 'pending', count: 0, ms: 0 }))
  const merged: SearchBook[] = []
  const seen = new Set<string>()
  const push = (books: SearchBook[]) => {
    const sorted = mode === 'exactTitle' ? books.slice() : books
      .slice()
      .sort((a, b) => searchRelevance(a, key) - searchRelevance(b, key))
    if(!signal?.aborted)onUpdate(states.map(s => ({ ...s })), sorted)
  }
  push([])
  return Promise.all(sources.map(async (source, si) => {
    const start = Date.now()
    try {
      const results = await searchOneSource(source, key, signal, mode)
      const books = filterSearchBooks(results, key, mode)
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
  })).then(() => merged)
}

export async function search(key: string): Promise<SearchBook[]> {
  return searchWithProgress(key, () => {})
}

// 分类结果内存缓存：同一分类短期内重复进入不再往返书源。
const exploreCache = new BoundedMap<string, { at: number; books: SearchBook[] }>()
const EXPLORE_TTL = 10 * 60 * 1000

export async function explore(groupUrl: string, sourceId?: string, fresh = false): Promise<SearchBook[]> {
  const cacheKey = (sourceId || 'all') + '|' + groupUrl
  const cached = exploreCache.get(cacheKey)
  if (!fresh && cached && Date.now() - cached.at < EXPLORE_TTL) return cached.books
  // 指定书源时只从该书源加载分类；否则并发加载全部启用书源。
  const sources = sourceId ? ALL_SOURCES.filter(s => s.id === sourceId) : getEnabledSources()
  const results = await Promise.allSettled(sources.map(async source => {
    // 七猫发现页：官方 API 没有对应分类页，用分类名走搜索通道。
    if (isQimao(source) && !source.ruleSearch?.bookList) {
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
      list = parseExplore(html, source, full) as unknown as Record<string, string>[]
    } else {
      const keyword = SOURCE_CATEGORY_NAME(groupUrl)
      if (!keyword) return []
      const target = resolveSearchUrl(source, keyword)
      const { html, base } = await requestSearch(target, source)
      list = parseSearch(html, source, base) as unknown as Record<string, string>[]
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
  const category = getAppConfig().categories.find(c => c.url === path)
  if (category?.name) return category.name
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
  const generation = cacheGeneration
  let source: BookSource
  try {
    source = sourceOf(url, sourceId)
  } catch (error) {
    // 没有匹配的规则时，已下载的书籍仍可从书架进入详情并续读。
    const saved = diskGet<BookInfo>('book', url)
    if (saved?.name) return saved
    const book = loadShelf().find(b => b.url === url)
    const toc = book && await library<Toc>('downloads', 'get', 'toc:' + url).catch(() => null)
    if (!book || !toc?.chapters.length) throw error
    return { name: book.name, author: book.author, kind: '', wordCount: '',
      lastChapter: toc.chapters[toc.chapters.length - 1].chapterName, intro: '书源已移除，可继续阅读已下载的章节。',
      coverUrl: book.coverUrl, tocUrl: url, bookUrl: url }
  }
  const full = absoluteUrl(url, source.bookSourceUrl)
  // 七猫书籍 URL 使用 qimao:// scheme，absoluteUrl 不会改动它。
  if (/^qimao:\/\//i.test(full)) {
    const cached = bookCache.get(full)
    if (cached) return cached
    const id = parseQimaoBookUrl(full)
    if (!id) throw new Error('七猫书籍地址无效')
    const info = await qimaoBookInfo(id)
    const final: BookInfo = {
      ...info,name: info.name, author: info.author, kind: info.kind, wordCount: info.wordCount,
      lastChapter: info.lastChapter, intro: info.intro, coverUrl: cleanCoverUrl(info.coverUrl),
      tocUrl: full, bookUrl: full
    }
    if (generation === cacheGeneration) bookCache.set(full, final)
    return final
  }
  const cached = bookCache.get(full)
  if (cached && cached.name && cached.name.trim()) return cached
  if (cached) bookCache.delete(full)
  const disk = diskGet<BookInfo>('book', full)
  if (disk && disk.name && disk.name.trim()) { bookCache.set(full, disk); return disk }
  if (disk) dropDisk('book', full)
  const html = await requestHtml(full, sourceCharset(source), source)
  const info = parseBookInfo(html, source, full) as unknown as BookInfo
  const final = withCleanCover(applyTraditional(info, !!source.traditional)) as BookInfo
  // 空详情（书名为空）绝不落盘，避免错误页解析结果被缓存成「空白书籍」且无法自愈。
  if (generation === cacheGeneration && final.name && final.name.trim()) {
    bookCache.set(full, final)
    diskSet('book', full, final)
  }
  return final
}

export async function getToc(url: string, sourceId?: string): Promise<Toc> {
  const key = (sourceId || '') + '|' + url
  if(!navigator.onLine) return library<Toc>('downloads','get','toc:'+url).then(t=>t || loadToc(url,sourceId))
  const existing = tocJobs.get(key)
  if (existing) return existing
  const job = loadToc(url,sourceId).catch(async error=>{
    const saved = await library<Toc>('downloads','get','toc:'+url).catch(()=>null)
    if(saved?.chapters.length) return saved
    throw error
  }).finally(() => tocJobs.delete(key))
  tocJobs.set(key,job)
  return job
}

async function loadToc(url: string, sourceId?: string): Promise<{ chapters: Chapter[]; nextUrl: string }> {
  const generation = cacheGeneration
  const saved = tocCache.get(url) || diskGet<Toc>('toc', url)
  if (saved?.chapters.length && (!saved.nextUrl || !navigator.onLine)) return saved
  const source = sourceOf(url, sourceId)
  const full = absoluteUrl(url, source.bookSourceUrl)
  if (/^qimao:\/\//i.test(full)) {
    const cached = tocCache.get(full)
    if (cached) return cached
    const id = parseQimaoBookUrl(full)
    if (!id) throw new Error('七猫书籍地址无效')
    const chapters = await qimaoToc(id)
    const result = { chapters, nextUrl: '' }
    if (generation === cacheGeneration) tocCache.set(full, result)
    return result
  }
  const cached = tocCache.get(full)
  if (cached?.chapters.length && !cached.nextUrl) return cached
  if (cached && !cached.chapters.length) tocCache.delete(full)
  const disk = diskGet<{ chapters: Chapter[]; nextUrl: string }>('toc', full)
  if (disk && disk.chapters.length > 0) { tocCache.set(full, disk); return disk }
  if (disk) dropDisk('toc', full)
  // 长目录按批加载。上次尚未读完的目录仅在内存中保留，下次从下一页继续。
  const charset = sourceCharset(source)
  const r0 = cached?.chapters.length && cached.nextUrl ? cached : undefined
  const html = r0 ? '' : await requestHtml(full, charset, source)
  let r: ReturnType<typeof parseToc> = r0
    ? { chapters: r0.chapters.map(c => ({ ...c })), nextUrl: r0.nextUrl }
    : parseToc(html, source, full)
  let tocPage = full
  // 详情页只提供目录链接时，在同一站点跟随一次。
  if (!r.chapters.length && source.ruleBookInfo?.tocUrl) {
    const candidate = parseBookInfo(html, source, full).tocUrl
    let toc: URL | undefined
    try {
      const detail = new URL(full)
      const link = new URL(candidate, detail)
      detail.hash = link.hash = ''
      if (/^https?:$/.test(link.protocol) && link.origin === detail.origin &&
          !link.username && !link.password && link.href !== detail.href) toc = link
    } catch { /* 无效的目录链接，保留原页的空结果 */ }
    if (toc) {
      const page = await requestHtml(toc.href, charset, source)
      tocPage = toc.href
      r = parseToc(page, source, tocPage)
    }
  }
  // 跟随显式目录分页规则。限制同域和总页数，不让循环链接阻塞阅读。
  const visited = new Set([full, tocPage])
  const chapterUrls = new Set(r.chapters.map(c => c.chapterUrl))
  const deadline = Date.now() + 15000
  const maxPages = visited.size + 47
  while (r.chapters.length && r.nextUrl && visited.size < maxPages && Date.now() < deadline) {
    const next = new URL(r.nextUrl)
    next.hash = ''
    if (visited.has(next.href) || next.origin !== new URL(tocPage).origin || next.username || next.password) {
      r.nextUrl = ''
      break
    }
    visited.add(next.href)
    try {
      const page = await requestHtml(next.href, charset, source)
      const more = parseToc(page, source, next.href)
      const fresh = more.chapters.filter(c => !chapterUrls.has(c.chapterUrl))
      if (!fresh.length) break
      fresh.forEach(c => chapterUrls.add(c.chapterUrl))
      r.chapters.push(...fresh)
      r.nextUrl = more.nextUrl
    } catch { break }
  }
  const result = {
    chapters: r.chapters.map(c => applyTraditional(c as unknown as Chapter, !!source.traditional)) as Chapter[],
    nextUrl: r.nextUrl
  }
  // 空目录绝不落盘：解析到错误页/拦截页时 chapters 为空，若写入缓存会导致
  // 后续每次打开都命中空目录且无法自愈（用户反馈的「章节信息没有了」）。
  if (generation === cacheGeneration && result.chapters.length > 0) {
    tocCache.set(full, result)
    if (!result.nextUrl) diskSet('toc', full, result)
  }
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
  if (/^qimao:\/\//i.test(full)) {
    return await qimaoContent(full) as unknown as ContentResult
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

export function getContentChain(firstUrl: string, sourceId?: string, listener?: (r: ContentResult) => void) {
  const cached = contentCache.get(firstUrl)
  if (cached){metric('内存命中');return Promise.resolve(cached)}
  const start=performance.now()
  let job = jobs.get(firstUrl)
  if (!job) {
    const listeners = new Set<(value: ContentResult) => void>()
    const promise = readChain(firstUrl, sourceId, first => {
      const active = jobs.get(firstUrl)
      if (active) active.first = first
      for (const notify of listeners) notify(first)
    }).then(r=>{metric('正文就绪',start);return r}).finally(() => jobs.delete(firstUrl))
    job = { promise, listeners }
    jobs.set(firstUrl, job)
  }
  if (listener) {
    job.listeners.add(listener)
    if (job.first) listener(job.first)
  }
  return job.promise
}

async function readChain(
  firstUrl: string,
  sourceId?: string,
  onFirstPage?: (r: ContentResult) => void
): Promise<ContentResult> {
  const generation = cacheGeneration
  const cached = contentCache.get(firstUrl)
  if (cached) return cached
  // 磁盘兜底：冷启动时内存缓存为空，先查 IndexedDB（已读章秒开，不再 100% 走网络）。
  // 旧缓存可能是被截断的三页预热结果。新版只写入已确认结束的章节。
  const pinned = await library<ContentResult>('downloads','get',firstUrl).catch(() => null)
  const disk = pinned || await idbGetContent('complete:'+firstUrl)
  if (disk) {
    metric('磁盘命中')
    if (generation === cacheGeneration) contentCache.set(firstUrl, disk)
    if (onFirstPage) onFirstPage(disk)
    return disk
  }
  metric('网络正文')
  let url = firstUrl
  let title = ''
  let baseNo = ''
  const parts: string[] = []
  const seen = new Set<string>()
  let complete = false
  for (let i = 0; i < 32 && url; i++) {
    if (seen.has(url)) throw new Error('书源分页循环，请尝试换源')
    seen.add(url)
    let r = await getContent(url, sourceId)
    if(!r.content?.replace(/<[^>]*>|&nbsp;|\s/g,'')){
      await new Promise(resolve=>setTimeout(resolve,300))
      r=await getContent(url,sourceId)
    }
    if (!r.content?.replace(/<[^>]*>|&nbsp;|\s/g,'') || /�{4,}/.test(r.content)) throw new Error('章节内容为空，请尝试换源')
    title = title || r.title
    // 第一页到达即刻回调：Reader 先渲染首屏、关闭「加载正文…」，后续分页后台补全。
    // 不写入 contentCache（内容未完整），避免翻章时拿到半章。
    if (i === 0 && onFirstPage) onFirstPage({ title: r.title, content: r.content, nextUrl: '' })
    const inlineTitle = chapterTitleFromHtml(r.content)
    const pageNo = chapterNumber(inlineTitle || r.title)
    if (i === 0) baseNo = pageNo
    // 跨章保护：分页正文或标题出现与本章不同的章节号，说明站点「下一页」已跳到下一章，停止拼接。
    // 这是速读谷分章偏移的根因：章末「下一页」指向下一章首页，导致下一章前半段混入上一章。
    if (i > 0 && pageNo && baseNo && pageNo !== baseNo) { complete = true; break }
    // 剔除本章后续分页里重复的本章标题段（首页保留标题，后续页去掉）。
    let content = r.content
    if (i > 0 && inlineTitle && chapterNumber(inlineTitle) === baseNo) {
      content = content.replace(/<p[^>]*>\s*[\s\S]*?<\/p>/i, '')
    }
    if(content.length>100&&parts.includes(content))throw new Error('分页正文重复，请换源或反馈错误')
    parts.push(content)
    if (!r.nextUrl) { complete = true; break }
    url = r.nextUrl
  }
  if (!complete) throw new Error('分页未完整获取，请重试或换源')
  const result = { title, content: parts.join('<hr/>'), nextUrl: '' }
  if (generation === cacheGeneration) {
    contentCache.set(firstUrl, result)
    cacheChapter('complete:'+firstUrl, result, generation)
  }
  return result
}

export function prefetchContent(url: string,sourceId?:string): void {
  if (url && !contentCache.has(url)) void getContentChain(url,sourceId).catch(() => {})
}

export async function fetchCover(url: string): Promise<string> {
  try { return (await getBook(url)).coverUrl || '' } catch { return '' }
}


export async function inspectSource(source:BookSource,key:string){
  const start=performance.now()
  let steps=0
  try{
    const b=(await searchOneSource(source,key))[0]
    if(!b)throw new Error('没有样本，请换关键词')
    steps++
    const info=await getBook(b.bookUrl,source.id)
    if(!info.name)throw new Error('详情缺书名')
    steps++
    const c=(await getToc(b.bookUrl,source.id)).chapters[0]
    if(!c)throw new Error('目录为空')
    steps++
    const part=await getContentChain(c.chapterUrl,source.id)
    if(!part.content)throw new Error('正文为空')
    return {steps:4,ms:Math.round(performance.now()-start),note:'搜索、详情、目录、正文通过'}
  }catch(e){
    return {steps,ms:Math.round(performance.now()-start),note:['搜索','详情','目录','正文'][steps]+'未通过，'+String(e).slice(0,90)}
  }
}
