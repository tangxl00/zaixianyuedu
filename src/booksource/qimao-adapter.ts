// 七猫专用 API 适配器。
// 蓝本：书源站 shuyuan.yiove.com 的「🌙 七猫小说 · API」(157f4791-af0d-4397-b257-2a89c0e74a1a)。
// 站点与 API 完全可用，失效根因是通用引擎不支持 Legado 的 @js: 规则；
// 本模块把 jsLib 中的签名、接口与 AES 解密改写为原生 TS 实现，不依赖规则引擎。
// 红线：不触碰速读谷独立通道，也不改动通用书源解析链路。

import { Capacitor, CapacitorHttp } from '@capacitor/core'
import { unzipSync } from 'fflate'
import { relayQimaoUrl } from '../config'
import type { RuleSet } from './engine'

const QM_KEY = 'd3dGiJc651gSQ8w1'
const QM_AES = '242ccb8230d709e1'
const QM_BC = 'https://api-bc.wtzw.com'
const QM_KS = 'https://api-ks.wtzw.com'
const IMEI = '2937357107'
const isNative = Capacitor.isNativePlatform()

// ---------- MD5（Web Crypto 无同步 MD5，内置紧凑实现） ----------
const MD5_S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]
const MD5_K = (() => {
  const k = new Uint32Array(64)
  for (let i = 0; i < 64; i++) k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) >>> 0
  return k
})()

function md5(input: string): string {
  const bytes = new TextEncoder().encode(input)
  const bitLen = bytes.length * 8
  const buf = new Uint8Array((((bytes.length + 8) >> 6) + 1) * 64)
  buf.set(bytes)
  buf[bytes.length] = 0x80
  const dv = new DataView(buf.buffer)
  dv.setUint32(buf.length - 8, bitLen >>> 0, true)
  dv.setUint32(buf.length - 4, Math.floor(bitLen / 4294967296), true)
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476
  const m = new Uint32Array(16)
  for (let off = 0; off < buf.length; off += 64) {
    for (let j = 0; j < 16; j++) m[j] = dv.getUint32(off + j * 4, true)
    let A = a0, B = b0, C = c0, D = d0
    for (let i = 0; i < 64; i++) {
      let f: number, g: number
      if (i < 16) { f = (B & C) | (~B & D); g = i }
      else if (i < 32) { f = (D & B) | (~D & C); g = (5 * i + 1) % 16 }
      else if (i < 48) { f = B ^ C ^ D; g = (3 * i + 5) % 16 }
      else { f = C ^ (B | ~D); g = (7 * i) % 16 }
      f = (f + A + MD5_K[i] + m[g]) >>> 0
      const s = MD5_S[(i >> 4) * 4 + (i % 4)]
      A = D; D = C; C = B
      B = (B + (((f << s) | (f >>> (32 - s))) >>> 0)) >>> 0
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0
  }
  const hex = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]
    .map(x => x.toString(16).padStart(2, '0')).join('')
  return hex(a0) + hex(b0) + hex(c0) + hex(d0)
}

function sign(o: Record<string, string | number>): string {
  const raw = Object.keys(o).sort().map(k => k + '=' + o[k]).join('') + QM_KEY
  return md5(raw)
}

const QM_HEADERS: Record<string, string> = (() => {
  const h: Record<string, string> = {
    'app-version': '80400', platform: 'android', reg: '0', AUTHORIZATION: '',
    'application-id': 'com.qimao.reader', 'net-env': '1', channel: 'unknown', 'qm-params': ''
  }
  h.sign = sign(h)
  return h
})()

// ---------- 域名识别（按域名匹配，不依赖书源名称/id） ----------
function hostnameOf(url: string): string {
  try { return new URL(url).hostname.toLowerCase() } catch { return '' }
}

export function isQimaoUrl(url: string): boolean {
  if (/^qimao:\/\//i.test(url)) return true
  const h = hostnameOf(url)
  return h === 'wtzw.com' || h.endsWith('.wtzw.com') || h === 'qimao.com' || h.endsWith('.qimao.com')
}

export function isQimao(source: RuleSet): boolean {
  return isQimaoUrl(String(source.bookSourceUrl || ''))
}

// ---------- 数据传输 ----------
function decodeText(data: unknown): string {
  if (data instanceof ArrayBuffer) return new TextDecoder('utf-8').decode(data)
  if (Array.isArray(data)) return new TextDecoder('utf-8').decode(new Uint8Array(data as number[]))
  if (typeof data === 'string') {
    const clean = data.replace(/^data:[^,]*,/, '').replace(/\s/g, '')
    if (clean && /^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
      try {
        const bin = atob(clean + '='.repeat((4 - (clean.length % 4)) % 4))
        const bytes = new Uint8Array(bin.length)
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
        return new TextDecoder('utf-8').decode(bytes)
      } catch { /* 按纯文本返回 */ }
    }
    return data
  }
  return String(data == null ? '' : data)
}

async function requestText(url: string, headers: Record<string, string>, viaRelay: boolean): Promise<string> {
  if (viaRelay) {
    const target = relayQimaoUrl(url)
    if (isNative) {
      const resp = await CapacitorHttp.get({
        url: target, headers: { Accept: 'application/json' }, responseType: 'arraybuffer'
      } as Parameters<typeof CapacitorHttp.get>[0])
      if (Number(resp.status) < 200 || Number(resp.status) >= 300) throw new Error('qimao relay HTTP ' + resp.status)
      const text = decodeText(resp.data)
      if (!text || text.startsWith('relay error:')) throw new Error(text || 'relay empty')
      return text
    }
    const resp = await fetch(target, { headers: { Accept: 'application/json' } })
    if (!resp.ok) throw new Error('qimao relay HTTP ' + resp.status)
    const text = await resp.text()
    if (!text || text.startsWith('relay error:')) throw new Error(text || 'relay empty')
    return text
  }
  if (isNative) {
    const resp = await CapacitorHttp.get({
      url, headers, responseType: 'arraybuffer'
    } as Parameters<typeof CapacitorHttp.get>[0])
    if (Number(resp.status) < 200 || Number(resp.status) >= 300) throw new Error('qimao HTTP ' + resp.status)
    return decodeText(resp.data)
  }
  const resp = await fetch(url, { headers })
  if (!resp.ok) throw new Error('qimao HTTP ' + resp.status)
  return await resp.text()
}

async function api(base: string, path: string, params: Record<string, string | number>): Promise<any> {
  const p: Record<string, string | number> = { ...params }
  p.sign = sign(p)
  const query = Object.keys(p).map(k => k + '=' + encodeURIComponent(String(p[k]))).join('&')
  const url = base + path + '?' + query
  let text: string
  try {
    text = await requestText(url, QM_HEADERS, false)
  } catch (e) {
    text = await requestText(url, QM_HEADERS, true)
  }
  let json: any
  try { json = JSON.parse(text) } catch { throw new Error('七猫返回数据格式异常') }
  if (!json || !json.data) {
    const detail = json?.errors?.details || '未知错误'
    throw new Error('七猫接口错误：' + detail)
  }
  return json.data
}

// ---------- 地址编解码 ----------
// 书籍 URL 与章节 URL 采用独立 scheme，避免与通用引擎的 HTML 抓取混淆；
// sourceId 由调用方随 URL 一起传递，详情页/阅读器全链路保持七猫来源。
export function qimaoBookUrl(id: string): string { return 'qimao://book/' + encodeURIComponent(id) }

function qimaoChapterUrl(bid: string, cid: string, md5: string, agent: '0' | '1'): string {
  const payload = `${cid}/${md5}/${agent}`
  return 'qimao://chapter/' + encodeURIComponent(bid) + '/' + btoa(payload)
}

interface ChapterRef { bid: string; cid: string; md5: string; agent: '0' | '1' }

export function parseQimaoChapterUrl(url: string): ChapterRef | null {
  const m = String(url || '').match(/^qimao:\/\/chapter\/([^/]+)\/([A-Za-z0-9+/=]+)$/i)
  if (!m) return null
  try {
    const bid = decodeURIComponent(m[1])
    const parts = atob(m[2]).split('/')
    if (parts.length < 3) return null
    return { bid, cid: parts[0], md5: parts[1], agent: parts[2] === '1' ? '1' : '0' }
  } catch { return null }
}

export function parseQimaoBookUrl(url: string): string {
  const m = String(url || '').match(/^qimao:\/\/book\/(.+)$/i)
  if (!m) return ''
  try { return decodeURIComponent(m[1]) } catch { return m[1] }
}

// ---------- 业务接口 ----------
export interface QimaoBook extends importMeta {
  name: string
  author: string
  kind: string
  wordCount: string
  intro: string
  coverUrl: string
  bookUrl: string
  id: string
}

function num(v: unknown): string {
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return ''
  return n >= 10000 ? (n / 10000).toFixed(1) + '万字' : String(n) + '字'
}

function toBook(o: Record<string, any>): QimaoBook {
  const id = String(o.id || '')
  return {
    id,
    name: String(o.original_title || o.title || ''),
    author: String(o.original_author || o.author || ''),
    kind: String(o.ptags || ''),
    status:String(o.finish_txt||o.status_name||''),updateTime:String(o.latest_chapter_time||o.update_time||''),
    published:String(o.publish_time||''),popularity:String(o.read_count||''),wordCount: num(o.words_num),
    intro: String(o.intro || ''),
    coverUrl: String(o.image_link || ''),
    bookUrl: qimaoBookUrl(id)
  }
}

export async function qimaoSearch(key: string, page = 1): Promise<QimaoBook[]> {
  const data = await api(QM_BC, '/search/v1/words', {
    gender: '3', imei_ip: IMEI, page, wd: key
  })
  const books = Array.isArray(data.books) ? data.books : []
  return books.map((b: Record<string, any>) => toBook(b)).filter((b: QimaoBook) => !!b.name && !!b.id)
}

interface importMeta {status?:string;updateTime?:string;published?:string;popularity?:string}
export interface QimaoBookInfo extends importMeta {
  name: string
  author: string
  kind: string
  wordCount: string
  lastChapter: string
  intro: string
  coverUrl: string
  readerType: string
}

export async function qimaoBookInfo(id: string): Promise<QimaoBookInfo> {
  const data = await api(QM_BC, '/api/v4/book/detail', {
    id, imei_ip: IMEI, teeny_mode: 0
  })
  const b = (data.book || {}) as Record<string, any>
  const cat = [b.category1_name, b.category2_name].filter(Boolean).join(' · ')
  const tags = String(b.book_tag_list || '')
  return {
    name: String(b.title || b.original_title || ''),
    author: String(b.author || b.original_author || ''),
    kind: cat || tags,
    status:String(b.finish_txt||b.status_name||''),updateTime:String(b.latest_chapter_time||b.update_time||''),
    published:String(b.publish_time||''),popularity:String(b.read_count||''),wordCount: num(b.words_num),
    lastChapter: String(b.latest_chapter_title || ''),
    intro: String(b.intro || ''),
    coverUrl: String(b.image_link || ''),
    readerType: String(b.reader_type ?? b.readerType ?? '')
  }
}

export interface QimaoChapter { chapterName: string; chapterUrl: string }

export async function qimaoToc(id: string): Promise<QimaoChapter[]> {
  // 蓝本规则中 reader_type 取自目录接口顶层（非详情），决定正文是否走听书/特殊 agent 通道。
  const data = await api(QM_KS, '/api/v1/chapter/chapter-list', { id })
  const agent: '0' | '1' = String(data.reader_type) === '4' ? '1' : '0'
  const list = Array.isArray(data.chapter_lists) ? data.chapter_lists : []
  return list.map((c: Record<string, any>) => ({
    chapterName: String(c.title || ''),
    chapterUrl: qimaoChapterUrl(id, String(c.id || ''), String(c.content_md5 || ''), agent)
  })).filter((c: QimaoChapter) => !!c.chapterName && c.chapterUrl.includes('/'))
}

function base64Bytes(value: string): Uint8Array {
  const clean = String(value || '').replace(/\s/g, '')
  const bin = atob(clean + '='.repeat((4 - (clean.length % 4)) % 4))
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

function decodeEntities(s: string): string {
  return s.replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
}

function htmlFromEpub(bytes: Uint8Array): string {
  const files = unzipSync(bytes)
  const names = Object.keys(files).filter(n => /\.x?html?$/i.test(n))
  let out = ''
  for (const name of names) {
    const text = new TextDecoder('utf-8').decode(files[name])
    const body = text.match(/<body[^>]*>([\s\S]*?)<\/body>/i)
    if (body) out += body[1]
  }
  return out.replace(/<h\d[^>]*>[\s\S]*?<\/h\d>/gi, '').trim()
}

async function decryptContent(encoded: string): Promise<string> {
  const raw = base64Bytes(encoded)
  if (raw.length <= 16) return ''
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(QM_AES), { name: 'AES-CBC' }, false, ['decrypt'])
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-CBC', iv: raw.subarray(0, 16) }, key, raw.subarray(16)
  )
  const bytes = new Uint8Array(plain)
  // EPUB/ZIP 分支：解密结果是压缩包，解压后拼接所有 XHTML 的 body。
  if (bytes.length > 3 && bytes[0] === 0x50 && bytes[1] === 0x4b) {
    try { return decodeEntities(htmlFromEpub(bytes)) } catch { return '' }
  }
  return decodeEntities(new TextDecoder('utf-8').decode(bytes))
}

export interface QimaoContent { title: string; content: string; nextUrl: string }

export async function qimaoContent(url: string): Promise<QimaoContent> {
  const ref = parseQimaoChapterUrl(url)
  if (!ref || !ref.bid || !ref.cid) throw new Error('七猫章节地址无效')
  let encoded = ''
  try {
    const data = await api(QM_KS, '/api/v1/chapter/content', {
      id: ref.bid, chapterId: ref.cid, reader_agent: ref.agent
    })
    encoded = String(data.content || '')
  } catch (e) {
    // 部分章节 agent 标志不一致：切换后重试一次。
    const flipped: '0' | '1' = ref.agent === '1' ? '0' : '1'
    const data = await api(QM_KS, '/api/v1/chapter/content', {
      id: ref.bid, chapterId: ref.cid, reader_agent: flipped
    })
    encoded = String(data.content || '')
  }
  if (!encoded) throw new Error('七猫未返回本章正文')
  const content = await decryptContent(encoded)
  if (!content) throw new Error('七猫正文解密失败')
  return { title: '', content, nextUrl: '' }
}
