import { readerStorage as localStorage } from '../account/storage'
import type { BookSource } from './registry'
import { library } from '../library'

export const CUSTOM_KEY = 'zyyue_custom_sources_v1'
const RECORD = 'sources-v2'

// 首次读取兼容旧版的本地列表。只有一次完整事务提交后，才丢弃旧副本。
// 空数组同样是有效记录，不能因删除最后一条书源而重新载入旧列表。
export async function loadCustomSources(): Promise<BookSource[]> {
  let list = await library<unknown>('backup', 'get', RECORD)
  if (list === undefined) list = JSON.parse(localStorage.getItem(CUSTOM_KEY) || '[]')
  if (!Array.isArray(list)) throw new Error('书源列表格式错误')
  return list.filter(s => s && typeof s.id === 'string' && typeof s.bookSourceUrl === 'string')
    .map(({ builtin, ...source }) => source as BookSource)
}

export async function saveCustomSources(list: BookSource[]) {
  await library('backup', 'put', RECORD, list)
  try { localStorage.removeItem(CUSTOM_KEY) } catch { /* 以已提交的事务为准 */ }
}
