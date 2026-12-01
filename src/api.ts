import { Capacitor, CapacitorHttp } from '@capacitor/core'
import builtin from './booksource/suduguu.json'
import {
  resolveSearchUrl, parseSearch, parseExplore, parseBookInfo, parseToc, parseContent,
  decodeHtml, absoluteUrl, type RuleSet
} from './booksource/engine'
import { relayRawUrl } from './config'

export interface SearchBook {
  name: string
  author: string
  kind: string
  wordCount: string
  lastChapter: string
  intro: string
  coverUrl: string
  bookUrl: string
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

const SOURCE = builtin[0] as RuleSet
const UA = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36'
const isNative = Capacitor.isNativePlatform()

// 书籍信息、目录、正文的轻量内存缓存：详情页与阅读器共享，避免重复网络往返。
const bookCache = new Map<string, BookInfo>()
const tocCache = new Map<string, { chapters: Chapter[]; nextUrl: string }>()
export const contentCache = new Map<string, ContentResult>()

async function requestViaRelay(url: string, charset: string): Promise<string> {
  const resp = await fetch(relayRawUrl(url, charset), {
    headers: { Accept: 'text/html,*/*' }
  })
  if (!resp.ok) throw new Error('relay HTTP ' + resp.status)
  const text = await resp.text()
  if (!text || text.startsWith('relay error:')) throw new Error(text || 'relay empty')
  return text
}

function base64ToArrayBuffer(value: string): ArrayBuffer {
  // CapacitorHttp 在 Android 上把 responseType:'arraybuffer' 序列化为 base64 字符串，
  // iOS 上则可能是标准 base64 或带 data: 前缀；这里统一还原成字节。
  const clean = value.replace(/^data:[^,]*,/, '').replace(/\s/g, '')
  const binary = atob(clean)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

function looksLikeBase64(value: string): boolean {
  const clean = value.replace(/^data:[^,]*,/, '').replace(/\s/g, '')
  return clean.length > 64 && clean.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(clean)
}

async function requestDirect(url: string, charset: string): Promise<string> {
  if (isNative) {
    const resp = await CapacitorHttp.get({
      url,
      headers: { 'User-Agent': UA, 'Referer': SOURCE.bookSourceUrl + '/' },
      responseType: 'arraybuffer'
    } as Parameters<typeof CapacitorHttp.get>[0])
    if (resp.status < 200 || resp.status >= 300) throw new Error('HTTP ' + resp.status)
    const data = resp.data
    if (data instanceof ArrayBuffer) return decodeHtml(data, charset)
    if (Array.isArray(data)) return decodeHtml(new Uint8Array(data).buffer, charset)
    if (typeof data === 'string' && looksLikeBase64(data)) {
      return decodeHtml(base64ToArrayBuffer(data), charset)
    }
    return String(data)
  }
  const resp = await fetch('/api/raw?url=' + encodeURIComponent(url) + '&charset=' + encodeURIComponent(charset))
  if (!resp.ok) throw new Error('HTTP ' + resp.status)
  return resp.text()
}

async function requestHtml(url: string, charset = 'utf-8'): Promise<string> {
  // 当前站点 www.sudugu520.com 直连稳定（旧站 suduguu.com 已被运营商重置），
  // 因此优先直连，失败再回退到中转，保证新域名与旧网络环境都可用。
  try {
    return await requestDirect(url, charset)
  } catch (directError) {
    try {
      return await requestViaRelay(url, charset)
    } catch (relayError) {
      throw new Error('连接书源失败，请检查网络后重试')
    }
  }
}

export const SOURCE_NAME = (builtin[0] as { bookSourceName: string }).bookSourceName

export async function search(key: string): Promise<SearchBook[]> {
  const target = resolveSearchUrl(SOURCE, key)
  const html = await requestHtml(target.url, 'utf-8')
  return parseSearch(html, SOURCE) as unknown as SearchBook[]
}

export async function explore(url: string): Promise<SearchBook[]> {
  const full = absoluteUrl(url, SOURCE.bookSourceUrl)
  const html = await requestHtml(full, 'utf-8')
  return parseExplore(html, SOURCE) as unknown as SearchBook[]
}

export async function getBook(url: string): Promise<BookInfo> {
  const full = absoluteUrl(url, SOURCE.bookSourceUrl)
  const cached = bookCache.get(full)
  if (cached) return cached
  const html = await requestHtml(full, 'utf-8')
  const info = parseBookInfo(html, SOURCE, full) as unknown as BookInfo
  bookCache.set(full, info)
  return info
}

export async function getToc(url: string): Promise<{ chapters: Chapter[]; nextUrl: string }> {
  const full = absoluteUrl(url, SOURCE.bookSourceUrl)
  const cached = tocCache.get(full)
  if (cached) return cached
  const html = await requestHtml(full, 'utf-8')
  const r = parseToc(html, SOURCE, full)
  const result = { chapters: r.chapters as unknown as Chapter[], nextUrl: r.nextUrl }
  tocCache.set(full, result)
  return result
}

export async function getContent(url: string): Promise<ContentResult> {
  const full = absoluteUrl(url, SOURCE.bookSourceUrl)
  const html = await requestHtml(full, 'utf-8')
  return parseContent(html, SOURCE, full)
}

export async function getContentChain(firstUrl: string, maxPages = 5): Promise<ContentResult> {
  const cached = contentCache.get(firstUrl)
  if (cached) return cached
  let url = firstUrl
  let title = ''
  const parts: string[] = []
  for (let i = 0; i < maxPages && url; i++) {
    const r = await getContent(url)
    title = title || r.title
    parts.push(r.content)
    if (!r.nextUrl || r.nextUrl === url) break
    url = r.nextUrl
  }
  const result = { title, content: parts.join('<hr/>'), nextUrl: '' }
  contentCache.set(firstUrl, result)
  return result
}

// 详情页点开阅读前后台预取正文，打开阅读器时直接命中缓存。
export function prefetchContent(url: string): void {
  if (url && !contentCache.has(url)) void getContentChain(url).catch(() => {})
}

// 书架中历史书籍缺少封面时，从书源重新解析并回填。
export async function fetchCover(url: string): Promise<string> {
  try { return (await getBook(url)).coverUrl || '' } catch { return '' }
}
