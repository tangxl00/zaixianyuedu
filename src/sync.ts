// 云端书架同步：仅通过中转接口读写云数据库，App 不持有任何云凭证。
// 同步码即凭证，用户输入自己的码即可在多设备间迁移书架/进度/笔记/统计。
import { snapshot as localSnapshot } from './backup'
import { library } from './library'
import { RELAY_BASE, RELAY_CODE } from './config'
import { applySyncSnapshot, buildSyncSnapshot, type SyncSnapshot } from './store'

export interface SyncPushResult { ok: boolean; updatedAt?: string; error?: string }
export interface SyncPullResult { ok: boolean; snapshot?: SyncSnapshot; updatedAt?: string; error?: string }

function authParams(): string {
  return 'sharecode=' + encodeURIComponent(RELAY_CODE)
}

export async function pushSync(code: string): Promise<SyncPushResult> {
  try {
    await library('backup','put','before',await localSnapshot())
    const snapshot = buildSyncSnapshot()
    const resp = await fetch(RELAY_BASE + '/api/sync/push?' + authParams(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, payload: JSON.stringify(snapshot) })
    })
    const json = await resp.json().catch(() => ({}))
    if (!resp.ok || !json.ok) return { ok: false, error: json.error || ('HTTP ' + resp.status) }
    return { ok: true, updatedAt: json.updatedAt }
  } catch (e) {
    return { ok: false, error: String((e as Error).message || e) }
  }
}

export async function pullSync(code: string, merge = true,prefer:'local'|'remote'|'newest'='newest'): Promise<SyncPullResult> {
  try {
    const resp = await fetch(RELAY_BASE + '/api/sync/pull?' + authParams() + '&code=' + encodeURIComponent(code))
    const json = await resp.json().catch(() => ({}))
    if (!resp.ok || !json.ok) return { ok: false, error: json.error || ('HTTP ' + resp.status) }
    let snapshot: SyncSnapshot
    try {
      snapshot = JSON.parse(json.payload)
    } catch {
      return { ok: false, error: '云端数据格式错误' }
    }
    if (merge) {
      // 设备内的正文 ID 无法跨设备使用。
      for (const book of snapshot.shelf) delete book.bodyId
      await library('backup','put','before',await localSnapshot())
      applySyncSnapshot(snapshot,prefer)
    }
    return { ok: true, snapshot, updatedAt: json.updatedAt }
  } catch (e) {
    return { ok: false, error: String((e as Error).message || e) }
  }
}
