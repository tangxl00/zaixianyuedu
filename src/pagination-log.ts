import { readerStorage as localStorage } from './account/storage'
// 分页诊断日志：默认关闭，开启后环形缓存最近 40 次分页决策，随反馈一并上报。
// 纯 localStorage，不参与正常阅读；关闭即清空，不影响书架/设置/正文任何旧数据。
const KEY = 'zyyue.pageDiag.v1'
const LOG_KEY = KEY + '.log'
const MAX = 40

export type PageDiag = {
  t: number
  ch: string
  vh: number
  w: number
  fe: number
  hit: 0 | 1
  pages: number
  sizes: number[]
  split: number
  nosplit: number
}

let buf: PageDiag[] = []

export function diagEnabled(): boolean {
  try { return localStorage.getItem(KEY) === '1' } catch { return false }
}

export function setDiagEnabled(on: boolean): void {
  try { localStorage.setItem(KEY, on ? '1' : '0') } catch { /* ignore */ }
  if (!on) { buf = []; try { localStorage.removeItem(LOG_KEY) } catch { /* ignore */ } }
}

export function loadPageDiag(): PageDiag[] {
  try { buf = JSON.parse(localStorage.getItem(LOG_KEY) || '[]') as PageDiag[] } catch { buf = [] }
  return buf
}

export function pushPageDiag(e: PageDiag): void {
  if (!diagEnabled()) return
  if (!buf.length) loadPageDiag()
  buf.push(e)
  if (buf.length > MAX) buf = buf.slice(-MAX)
  try { localStorage.setItem(LOG_KEY, JSON.stringify(buf)) } catch { /* ignore */ }
}

export function pageDiagText(): string {
  const rows = loadPageDiag()
  if (!rows.length) return ''
  return rows.map(e => {
    const d = new Date(e.t)
    const ts = [d.getMonth() + 1, d.getDate()].map(n => String(n).padStart(2, '0')).join('-') + ' ' +
      [d.getHours(), d.getMinutes(), d.getSeconds()].map(n => String(n).padStart(2, '0')).join(':')
    return `${ts} ch=${String(e.ch || '').slice(0, 12)} vh=${e.vh} w=${e.w} fe=${e.fe} hit=${e.hit} p=${e.pages} sz=[${e.sizes.join(',')}] sp=${e.split}/${e.nosplit}`
  }).join('\n')
}
