import type { RuleSet } from './engine'
import { firstPageTemplate, normalizeSearchTemplate, pageUrl, resolveSearchUrl, supportedFieldTemplate } from './engine'
import { loadCustomSources, saveCustomSources } from './custom'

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
  fallbackOnline?: boolean
}

// 启动、导入、编辑都保留同一个数组引用。新安装时没有默认源。
export const ALL_SOURCES: BookSource[] = []

export async function initializeSources() {
  const loaded = await loadCustomSources()
  ALL_SOURCES.splice(0, ALL_SOURCES.length, ...loaded)
}

export function getSourceById(id: string): BookSource | undefined {
  return ALL_SOURCES.find(s => s.id === id)
}

function hostOf(url: string): string {
  try {
    const u = new URL(url)
    return /^https?:$/.test(u.protocol) && !u.username && !u.password ? u.host : ''
  } catch { return '' }
}

function parsed(value: unknown): unknown {
  if (typeof value !== 'string') return value
  try { return JSON.parse(value) } catch { return null }
}

function ruleObject(value: unknown): Record<string, string> {
  const obj = parsed(value)
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {}
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, v.trim()]))
}

const scripted = /(?:@js:|<js>|java\.|@put:|@get:|<script|javascript:|eval\()/i

function exploreGroups(raw: unknown, base: string) {
  let items = parsed(raw)
  if (!Array.isArray(items) && typeof raw === 'string') {
    items = raw.split(/\r?\n|&&/).map(line => {
      const i = line.indexOf('::')
      return i > 0 ? { name: line.slice(0, i), url: line.slice(i + 2) } : null
    })
  }
  if (!Array.isArray(items)) return []
  const result: {name:string;url:string}[] = []
  for (const row of items) {
    if (!row || typeof row.url !== 'string') continue
    const name = stringField(row.name) || stringField(row.title)
    const url = firstPageTemplate(row.url.trim().replace(/\{\{page-1==0\?"":page\+"\.html"\}\}/g, ''))
    if (name && !scripted.test(url) && !/[{}<>]/.test(url) && pageUrl(url, base)) result.push({ name, url })
  }
  return result
}

function stringField(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

// 将固定的 JSON 字段拼接形式转换成普通 URL 模板，不接受函数、变量或其他语句。
function bookListRules(raw: unknown): Record<string, string> {
  const rule = ruleObject(raw)
  const link = rule.bookUrl?.match(/^(\$\.[\w.-]+)\s*@js:\s*(['"])(https:\/\/[a-z0-9.-]+\/[\w./-]*)\2\s*\+\s*result\s*;?$/i)
  if (link) rule.bookUrl = link[3] + '{{' + link[1] + '}}'
  if (rule.bookUrl === "@onclick@js:result.match(/\\('(.*?)', '', ''\\)/)[1]") {
    rule.bookUrl = "@xpath:./@onclick##^\\w+\\('(/(?!/)[^'\\s]+)', '', ''\\)$|^[\\s\\S]+$##$1"
  }
  // 列表本身就是链接时，缺省的书名和地址来自同一节点。
  if (/(?:^|[ @>])(?:tag\.)?a(?:\[href\])?$/.test(rule.bookList || '')) {
    rule.name ||= 'text'
    rule.bookUrl ||= 'href'
  }
  return rule
}

export function normalizeImportedSource(raw: unknown): BookSource | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  let bookSourceUrl = stringField(r.bookSourceUrl)
  const host = hostOf(bookSourceUrl)
  if (!host) return null
  const explicit = stringField(r.id)
  const id = /^[a-zA-Z0-9_-]{1,128}$/.test(explicit) && !(explicit in Object.prototype)
    ? explicit : 'import_' + host.replace(/[^a-z0-9]/gi, '_')
  const groups = exploreGroups(r.exploreGroups ?? r.exploreUrl, bookSourceUrl)
  const ruleExplore = bookListRules(r.ruleExplore)
  let ruleSearch = bookListRules(r.ruleSearch)
  let searchUrl = normalizeSearchTemplate(stringField(r.searchUrl))
  let comment = stringField(r.bookSourceComment)
  // 老书源常带 HTTP 域名。表单只尝试同站 HTTPS，失败时不回退到明文传输。
  if (/^http:\/\//i.test(bookSourceUrl) && !new URL(bookSourceUrl).port &&
      /["']method["']\s*:\s*["']post["']/i.test(searchUrl)) {
    bookSourceUrl = bookSourceUrl.replace(/^http:/i, 'https:')
    searchUrl = searchUrl.replace(/^http:/i, 'https:')
  }
  // 仅提供发现书单的来源，可以在同源首个书单内按书名和作者查找。
  if (!searchUrl && !ruleSearch.bookList && ruleExplore.bookList && ruleExplore.name && ruleExplore.bookUrl) {
    const group = groups.find(g => {
      const href = pageUrl(g.url, bookSourceUrl)
      return href && new URL(href).origin === new URL(bookSourceUrl).origin
    })
    if (group) {
      ruleSearch = { ...ruleExplore, localFilter: 'true' }
      searchUrl = group.url
      comment = '仅在「' + group.name + '」首页按书名或作者搜索。' + comment
    }
  }
  return {
    id, bookSourceUrl,
    bookSourceName: stringField(r.bookSourceName) || host,
    bookSourceGroup: stringField(r.bookSourceGroup) || '小说',
    bookSourceComment: comment,
    enabledDefault: ![false, 'false', 0, '0'].includes((r.enabledDefault ?? r.enabled) as boolean | string | number),
    traditional: r.traditional === true,
    searchUrl, exploreGroups: groups, ruleSearch, ruleExplore,
    ruleBookInfo: ruleObject(r.ruleBookInfo),
    ruleToc: ruleObject(r.ruleToc),
    ruleContent: ruleObject(r.ruleContent)
  }
}

function unsupported(s: BookSource): string {
  const required = [s.searchUrl, s.ruleSearch?.bookList, s.ruleSearch?.name, s.ruleSearch?.bookUrl,
    s.ruleToc?.chapterList, s.ruleContent?.content]
  if (required.some(v => !v)) return '缺少必要规则'
  const fields = [...required, s.ruleToc?.chapterName, s.ruleToc?.chapterUrl, s.ruleBookInfo?.tocUrl, s.ruleContent?.nextContentUrl]
  if (fields.some(v => v && scripted.test(v))) return '依赖脚本'
  if (fields.some(v => v && v !== s.searchUrl && !supportedFieldTemplate(v))) return '依赖动态模板'
  try {
    resolveSearchUrl(s, '书')
  } catch { return '暂不支持该搜索模板' }
  return ''
}

type ImportAction = 'added' | 'updated' | 'skipped'
export interface ImportRow { name: string; host: string; action: ImportAction; reason?: string }

export function planSourceImport(raws: unknown[], current: BookSource[] = ALL_SOURCES) {
  const stat = { added: 0, updated: 0, skipped: 0 }
  const entries: ImportRow[] = []
  const next = [...current]
  const ids = new Map(next.map((s, i) => [s.id, i]))
  const hosts = new Map(next.map((s, i) => [hostOf(s.bookSourceUrl), i]))
  const seen = new Set<number>()
  for (const raw of raws) {
    const src = normalizeImportedSource(raw)
    const input = raw as Record<string, unknown> | null
    const name = src?.bookSourceName || stringField(input?.bookSourceName) || '无效书源'
    const host = src ? hostOf(src.bookSourceUrl) : ''
    function record(action: ImportAction, reason?: string) {
      stat[action]++
      entries.push({ name, host, action, reason })
    }
    if (!src) { record('skipped', '网址无效'); continue }
    if (Number(input?.bookSourceType ?? 0) !== 0) { record('skipped', '非文字书源'); continue }
    const reason = unsupported(src)
    if (reason) { record('skipped', reason); continue }
    const byId = ids.get(src.id), byHost = hosts.get(host)
    const idx = byId ?? byHost
    if (byId !== undefined && byHost !== undefined && byId !== byHost) {
      record('skipped', '标识与域名冲突')
    } else if (idx !== undefined && seen.has(idx)) {
      record('skipped', '重复书源')
    } else if (idx !== undefined) {
      const old = next[idx]
      hosts.delete(hostOf(old.bookSourceUrl))
      next[idx] = { ...src, id: old.id }
      hosts.set(host, idx)
      seen.add(idx)
      record('updated')
    } else {
      ids.set(src.id, next.length)
      hosts.set(host, next.length)
      seen.add(next.length)
      if (raws.length > 100) src.enabledDefault = false
      next.push(src)
      record('added')
    }
  }
  return { stat, entries, next }
}

async function commit(next: BookSource[]) {
  await saveCustomSources(next)
  ALL_SOURCES.splice(0, ALL_SOURCES.length, ...next)
}

export async function importSources(raws: unknown[]) {
  const { stat, next } = planSourceImport(raws)
  if (stat.added || stat.updated) await commit(next)
  return stat
}

export async function removeSources(ids: string[]) {
  const removing = new Set(ids)
  const next = ALL_SOURCES.filter(s => !removing.has(s.id))
  const count = ALL_SOURCES.length - next.length
  if (count) await commit(next)
  return count
}

export async function removeSource(id: string) {
  return (await removeSources([id])) === 1
}

export async function updateSource(id: string, patch: Partial<BookSource>) {
  const old = getSourceById(id)
  if (!old) return false
  const src = normalizeImportedSource({ ...old, ...patch, id })
  if (!src || unsupported(src) || ALL_SOURCES.some(s => s !== old && hostOf(s.bookSourceUrl) === hostOf(src.bookSourceUrl))) return false
  await commit(ALL_SOURCES.map(s => s === old ? src : s))
  return true
}

export function exportSources(): BookSource[] {
  return ALL_SOURCES.map(s => ({ ...s }))
}

export function sourceForUrl(url: string): BookSource {
  const host = hostOf(url)
  const found = host && ALL_SOURCES.find(s => hostOf(s.bookSourceUrl) === host)
  if (!found) throw new Error('缺少对应书源，请在书源管理中导入或换源')
  return found
}
