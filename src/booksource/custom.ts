import type { BookSource } from './registry'

// 自定义书源持久化：只保存用户导入/编辑的源，内置源始终由 registry 提供。
const CUSTOM_KEY = 'zyyue_custom_sources_v1'

export function loadCustomSources(): BookSource[] {
  try {
    const raw = localStorage.getItem(CUSTOM_KEY)
    if (!raw) return []
    const list = JSON.parse(raw)
    if (!Array.isArray(list)) return []
    return list.filter((s): s is BookSource => {
      if (!s || typeof s !== 'object') return false
      if (typeof s.bookSourceUrl !== 'string' || !s.bookSourceUrl) return false
      return typeof s.id === 'string' && !!s.id
    }).map(s => ({ ...s, builtin: false }))
  } catch {
    return []
  }
}

export function saveCustomSources(list: BookSource[]): void {
  localStorage.setItem(CUSTOM_KEY, JSON.stringify(list))
}
