import { RELAY_BASE, RELAY_CODE } from '../config'
import { clearSourceCache } from '../api'
import { importSources } from './registry'

// 云端书源包：修改只发生在中转站 JSON，App 启动/回到前台自动拉取并覆盖规则，
// 无需重新构建安装包。速读谷在 registry 内为 builtin，导入时永远跳过。
export const SOURCE_PACK_URL =
  RELAY_BASE + '/novel-sources.json?sharecode=' + encodeURIComponent(RELAY_CODE)

const HASH_KEY = 'zyyue.cloudpack.hash.v1'
const SYNCED_KEY = 'zyyue.cloudpack.syncedAt.v1'
const REMOVED_KEY = 'zyyue.cloudpack.removed.v1'
const EDITED_KEY = 'zyyue.cloudpack.edited.v1'
const ATTEMPT_KEY = 'zyyue.cloudpack.lastAttempt.v1'

export interface CloudSyncState {
  hash: string
  syncedAt: number
  removed: string[]
  edited: string[]
}

export interface CloudSyncResult {
  ok: boolean
  changed: boolean
  count: number
  hash: string
  message: string
}

function fnv1a(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}

function toArray(raw: unknown): Record<string, unknown>[] {
  if (Array.isArray(raw)) return raw as Record<string, unknown>[]
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>
    if (Array.isArray(o.bookSources)) return o.bookSources as Record<string, unknown>[]
    if (Array.isArray(o.sources)) return o.sources as Record<string, unknown>[]
  }
  return []
}

function loadSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key)
    const list = raw ? JSON.parse(raw) : []
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}

function saveSet(key: string, set: Set<string>): void {
  localStorage.setItem(key, JSON.stringify([...set]))
}

export function getCloudSyncState(): CloudSyncState {
  let syncedAt = 0
  try { syncedAt = Number(localStorage.getItem(SYNCED_KEY) || 0) || 0 } catch { syncedAt = 0 }
  return {
    hash: localStorage.getItem(HASH_KEY) || '',
    syncedAt,
    removed: [...loadSet(REMOVED_KEY)],
    edited: [...loadSet(EDITED_KEY)]
  }
}

// 用户删除的官方源不再被云端同步悄悄加回来。
export function markSourceRemoved(id: string): void {
  const set = loadSet(REMOVED_KEY)
  set.add(id)
  saveSet(REMOVED_KEY, set)
  const edited = loadSet(EDITED_KEY)
  edited.delete(id)
  saveSet(EDITED_KEY, edited)
}

// 用户手动编辑过的源保留本地规则；强制同步会清除该标记。
export function markSourceEdited(id: string): void {
  const edited = loadSet(EDITED_KEY)
  edited.add(id)
  saveSet(EDITED_KEY, edited)
  const removed = loadSet(REMOVED_KEY)
  removed.delete(id)
  saveSet(REMOVED_KEY, removed)
}

export function clearCloudOverrides(): void {
  localStorage.removeItem(REMOVED_KEY)
  localStorage.removeItem(EDITED_KEY)
}

/**
 * 拉取云端书源包并按内容指纹决定是否覆盖规则。
 * force=true 时忽略本地删除/编辑标记，恢复官方规则全集。
 */
export async function syncCloudSources(force = false): Promise<CloudSyncResult> {
  try {
    const now = Date.now()
    const last = Number(localStorage.getItem(ATTEMPT_KEY) || 0) || 0
    if (!force && now - last < 60_000) {
      return { ok: true, changed: false, count: 0, hash: '', message: '刚刚检查过，稍后再试' }
    }
    localStorage.setItem(ATTEMPT_KEY, String(now))

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)
    let text: string
    try {
      const resp = await fetch(SOURCE_PACK_URL, { cache: 'no-store', signal: controller.signal })
      if (!resp.ok) throw new Error('HTTP ' + resp.status)
      text = await resp.text()
    } finally {
      clearTimeout(timer)
    }

    const list = toArray(JSON.parse(text))
    if (!list.length) throw new Error('云端书源包为空')
    const hash = fnv1a(JSON.stringify(list))
    const saved = localStorage.getItem(HASH_KEY) || ''
    if (!force && hash === saved) {
      return { ok: true, changed: false, count: list.length, hash, message: '云端书源已是最新' }
    }

    const removed = force ? new Set<string>() : loadSet(REMOVED_KEY)
    const edited = force ? new Set<string>() : loadSet(EDITED_KEY)
    const accepted = list.filter(r => {
      const id = typeof r.id === 'string' ? r.id : ''
      return !removed.has(id) && !edited.has(id)
    })
    const stat = accepted.length ? importSources(accepted) : { added: 0, updated: 0, skipped: 0 }

    localStorage.setItem(HASH_KEY, hash)
    localStorage.setItem(SYNCED_KEY, String(Date.now()))
    if (force) clearCloudOverrides()
    clearSourceCache()
    window.dispatchEvent(new Event('zyyue-sources'))

    return {
      ok: true,
      changed: true,
      count: stat.added + stat.updated,
      hash,
      message: force
        ? `已强制恢复云端书源：新增 ${stat.added}，更新 ${stat.updated}`
        : `云端书源已更新：新增 ${stat.added}，更新 ${stat.updated}`
    }
  } catch (e) {
    const err = e as Error & { name?: string }
    const message = err?.name === 'AbortError' ? '云端同步超时' : '云端同步失败：' + String(err?.message || e)
    return { ok: false, changed: false, count: 0, hash: '', message }
  }
}
