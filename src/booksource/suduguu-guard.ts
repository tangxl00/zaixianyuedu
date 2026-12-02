// 速读谷专用保障通道（红线隔离层）。
//
// 设计目标：速读谷是兜底书源，任何通用书源引擎、规则包、自定义源、
// 请求链路的改动都不得影响它。因此本模块：
//   1. 不 import 任何 booksource/engine.ts 的解析函数；DOM 规则全部硬编码。
//   2. 不读取 registry / localStorage 中的源规则；站点常量写死在此文件。
//   3. 自带请求实现：直连 → 中转 → 直连（换 UA），每轮带结果自检。
//   4. 解析结果为空视为失败，自动切换通道重试，而不是把空结果交给 UI。
//
// 站点 DOM 约定（2026-12-02 实测 www.sudugu520.com）：
//   搜索/分类：div.container > div.item；.itemtxt h3 a（详情 h1 a）；img@src
//   详情：同 .itemtxt；目录在详情页 #list li（/id/index.html 是推荐页，不是目录）
//   正文：div.con@html；div.submenu h1；下一页 div.prenext > span:last-child > a

import { Capacitor, CapacitorHttp } from '@capacitor/core'
import iconv from 'iconv-lite'
import { Buffer } from 'buffer'
import { RELAY_BASE, RELAY_CODE } from '../config'

declare global { interface Window { Buffer: typeof import('buffer').Buffer } }
window.Buffer = Buffer

const HOST = 'https://www.sudugu520.com'
const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
const UA_MOBILE = 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36'
const NATIVE = Capacitor.isNativePlatform()

export interface GuardBook {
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

export interface GuardChapter { chapterName: string; chapterUrl: string }
export interface GuardContent { title: string; content: string; nextUrl: string }

// ---------- 内部工具 ----------

function absolute(href: string, base = HOST): string {
  if (!href) return ''
  try {
    const u = new URL(href, base)
    u.hash = '' // 去掉 #dir 锚点，避免把目录锚点当成独立页面请求
    return u.toString()
  } catch { return '' }
}

// 速读谷章节 URL 形如 /779/892926.html；站点在末章会把「下一章」指向详情页，
// 这类链接不是正文，必须拒绝，否则 getContentChain 会拉回整页目录。
function isChapterUrl(url: string): boolean {
  return /^https:\/\/[^/]+\/\d+\/\d+\.html$/.test(url)
}

function text(el: Element | null | undefined): string {
  return (el?.textContent || '').replace(/\s+/g, ' ').trim()
}

function attr(el: Element | null | undefined, name: string): string {
  return (el?.getAttribute(name) || '').trim()
}

function doc(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

function authorOf(root: Element): string {
  // 作者链接文本形如「作者：我吃西红柿」，也可能是独立的 <a href="/zuozhe/?tag=...">。
  const links = Array.from(root.querySelectorAll('p a, .author a, a[href*="zuozhe"]'))
  for (const a of links) {
    const v = text(a).replace(/^作者[：:]\s*/, '').trim()
    if (v && v.length <= 30) return v
  }
  const raw = Array.from(root.querySelectorAll('p'))
    .map(p => text(p)).find(t => /^作者[：:]/.test(t)) || ''
  return raw.replace(/^作者[：:]\s*/, '').trim().slice(0, 30)
}

function cleanCover(url: string): string {
  const v = String(url || '').trim()
  if (!/^https?:\/\//i.test(v)) return ''
  if (/^data:/i.test(v) || v.length > 800) return ''
  return v.replace(/##[\s\S]*$/, '')
}

function validHtml(html: string): boolean {
  if (!html || html.length < 200) return false
  if (/<div id="root"[\s>]/.test(html) || /<title>读书<\/title>/.test(html)) return false
  return /<html|<body|<div|<ul|<li/i.test(html)
}

function decodeResponse(data: unknown): string {
  if (data instanceof ArrayBuffer) return iconv.decode(Buffer.from(data), 'utf-8')
  if (Array.isArray(data)) return iconv.decode(Buffer.from(new Uint8Array(data as number[])), 'utf-8')
  if (typeof data === 'string') {
    const clean = data.replace(/^data:[^,]*,/, '').replace(/\s/g, '')
    if (/<[a-z][\s\S]*>/i.test(clean)) return data
    if (clean && /^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
      try {
        const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4)
        const decoded = iconv.decode(Buffer.from(padded, 'base64'), 'utf-8')
        if (/<[a-z][\s\S]*>/i.test(decoded)) return decoded
      } catch { /* 交给上层判定 */ }
    }
    return data
  }
  return ''
}

// ---------- 自有请求通道 ----------

async function fetchDirect(url: string, ua: string): Promise<string> {
  if (NATIVE) {
    const resp = await CapacitorHttp.get({
      url,
      headers: { 'User-Agent': ua, Referer: HOST + '/', Accept: 'text/html,*/*' },
      responseType: 'arraybuffer'
    } as Parameters<typeof CapacitorHttp.get>[0])
    if (resp.status < 200 || resp.status >= 300) throw new Error('direct HTTP ' + resp.status)
    const html = decodeResponse(resp.data)
    if (!validHtml(html)) throw new Error('direct invalid html')
    return html
  }
  const resp = await fetch('/api/raw?url=' + encodeURIComponent(url) + '&charset=utf-8', {
    headers: { Accept: 'text/html,*/*' }
  })
  if (!resp.ok) throw new Error('direct HTTP ' + resp.status)
  const html = await resp.text()
  if (!validHtml(html)) throw new Error('direct invalid html')
  return html
}

async function fetchRelay(url: string): Promise<string> {
  const target = RELAY_BASE + '/api/raw?sharecode=' + encodeURIComponent(RELAY_CODE) +
    '&url=' + encodeURIComponent(url) + '&charset=utf-8'
  let html: string
  if (NATIVE) {
    const resp = await CapacitorHttp.get({
      url: target,
      headers: { 'User-Agent': UA_MOBILE, Accept: 'text/html,*/*' },
      responseType: 'arraybuffer'
    } as Parameters<typeof CapacitorHttp.get>[0])
    if (resp.status < 200 || resp.status >= 300) throw new Error('relay HTTP ' + resp.status)
    html = decodeResponse(resp.data)
  } else {
    const resp = await fetch(target, { headers: { Accept: 'text/html,*/*' } })
    if (!resp.ok) throw new Error('relay HTTP ' + resp.status)
    html = await resp.text()
  }
  if (!validHtml(html)) throw new Error('relay invalid html')
  return html
}

// 三通道 + 两轮重试。只有拿到有效 HTML 才返回；全部失败才抛错。
// 每次请求独立判错，某一次被拦截不会污染下一次。
export async function guardFetch(relativeOrAbsolute: string): Promise<string> {
  const url = absolute(relativeOrAbsolute)
  if (!url) throw new Error('速读谷地址为空')
  const attempts: Array<() => Promise<string>> = [
    () => fetchDirect(url, UA_MOBILE),
    () => fetchRelay(url),
    () => fetchDirect(url, UA_DESKTOP),
    () => fetchRelay(url),
    () => fetchDirect(url, UA_MOBILE)
  ]
  let last: unknown
  for (const attempt of attempts) {
    try { return await attempt() } catch (e) { last = e }
  }
  throw last instanceof Error ? last : new Error('速读谷请求失败')
}

// ---------- 硬编码解析器 ----------

function parseItem(item: Element, base: string): GuardBook | null {
  const titleEl = item.querySelector('.itemtxt h3 a, .itemtxt h1 a, h3 a, h1 a')
  const name = text(titleEl)
  if (!name || name.length > 40) return null
  const bookUrl = absolute(attr(titleEl, 'href'), base)
  if (!bookUrl || !/^https?:$/.test(new URL(bookUrl).protocol)) return null
  const img = item.querySelector('img')
  const spans = Array.from(item.querySelectorAll('.itemtxt p span')).map(text).filter(Boolean)
  const wordCount = text(item.querySelector('.itemtxt h1 i'))
  const lastChapter = text(item.querySelector('.itemtxt ul li a'))
  return {
    name,
    author: authorOf(item),
    kind: spans.find(s => /小说$/.test(s)) || spans[1] || '',
    wordCount,
    lastChapter,
    intro: Array.from(item.querySelectorAll('.des p'))
      .map(text).filter(Boolean).join('\n'),
    coverUrl: cleanCover(attr(img, 'src') || attr(img, 'data-src')),
    bookUrl,
    sourceId: 'suduguu',
    sourceName: '速读谷',
    traditional: false
  }
}

export function guardParseList(html: string, base = HOST): GuardBook[] {
  const d = doc(html)
  const items = Array.from(d.querySelectorAll('div.container > div.item, .container .item, div.item'))
  const seen = new Set<string>()
  const out: GuardBook[] = []
  for (const item of items) {
    const b = parseItem(item, base)
    if (!b) continue
    const key = b.name + '|' + b.author + '|' + b.bookUrl
    if (seen.has(key)) continue
    seen.add(key)
    out.push(b)
  }
  return out
}

export function guardParseBookInfo(html: string, url: string): Omit<GuardBook, 'sourceId' | 'sourceName' | 'traditional'> & { tocUrl: string } {
  const d = doc(html)
  const item = d.querySelector('.container .item, .item') || d.body
  const info = parseItem(item, url) || {
    name: '', author: '', kind: '', wordCount: '', lastChapter: '',
    intro: '', coverUrl: '', bookUrl: url,
    sourceId: 'suduguu', sourceName: '速读谷', traditional: false
  }
  // 目录就在详情页 #list；/id/index.html 是推荐页，不能作为目录地址。
  const tocUrl = info.bookUrl
  return {
    name: info.name || text(d.querySelector('title')).split('-')[0],
    author: info.author,
    kind: info.kind,
    wordCount: info.wordCount,
    lastChapter: info.lastChapter,
    intro: info.intro || Array.from(d.querySelectorAll('.des bb p, .des p'))
      .map(text).filter(Boolean).join('\n'),
    coverUrl: info.coverUrl || cleanCover(attr(d.querySelector('.item img'), 'src')),
    bookUrl: info.bookUrl,
    tocUrl
  }
}

export function guardParseToc(html: string, base: string): GuardChapter[] {
  const d = doc(html)
  const list = d.querySelector('#list') || d.querySelector('.dir')
  if (!list) return []
  const out: GuardChapter[] = []
  const seen = new Set<string>()
  for (const a of Array.from(list.querySelectorAll('li a'))) {
    const chapterName = text(a)
    const chapterUrl = absolute(attr(a, 'href'), base)
    if (!chapterName || !chapterUrl || seen.has(chapterUrl)) continue
    seen.add(chapterUrl)
    out.push({ chapterName, chapterUrl })
  }
  return out
}

export function guardParseContent(html: string, url: string): GuardContent {
  const d = doc(html)
  const con = d.querySelector('div.con') || d.querySelector('#content') || d.querySelector('.content')
  const title = text(d.querySelector('.submenu h1, .con h1, h1'))
    .replace(/^.*?>\s*/, '').trim()
  const nextCandidates = Array.from(d.querySelectorAll('div.prenext a, .prenext a'))
  const nextEl = nextCandidates.find(a => /下一页|下一章/.test(text(a))) ||
    nextCandidates[nextCandidates.length - 1]
  const nextRaw = nextEl ? absolute(attr(nextEl, 'href'), url) : ''
  // 仅接受真正的章节链接；「目录」「返回」等锚点一律停止拼接。
  const nextUrl = isChapterUrl(nextRaw) ? nextRaw : ''
  const content = con ? con.innerHTML.trim() : ''
  return { title, content, nextUrl }
}

// ---------- 组合入口：带自检的上层调用 ----------

export async function guardSearch(key: string): Promise<GuardBook[]> {
  const url = HOST + '/i/sor.aspx?key=' + encodeURIComponent(key)
  const html = await guardFetch(url)
  const books = guardParseList(html)
  if (!books.length) throw new Error('速读谷搜索结果为空')
  return books
}

export async function guardExplore(groupPath: string): Promise<GuardBook[]> {
  const url = absolute(groupPath)
  const html = await guardFetch(url)
  const books = guardParseList(html)
  if (!books.length) throw new Error('速读谷分类结果为空')
  return books
}

export async function guardBookAndToc(url: string): Promise<{
  info: Omit<GuardBook, 'sourceId' | 'sourceName' | 'traditional'> & { tocUrl: string }
  chapters: GuardChapter[]
  html: string
}> {
  const html = await guardFetch(url)
  const info = guardParseBookInfo(html, url)
  const chapters = guardParseToc(html, url)
  return { info, chapters, html }
}

export async function guardToc(url: string): Promise<GuardChapter[]> {
  const html = await guardFetch(url)
  const chapters = guardParseToc(html, url)
  if (!chapters.length) throw new Error('速读谷目录为空')
  return chapters
}

export async function guardContent(url: string): Promise<GuardContent> {
  const html = await guardFetch(url)
  const r = guardParseContent(html, url)
  if (!r.content) throw new Error('速读谷正文为空')
  return r
}
