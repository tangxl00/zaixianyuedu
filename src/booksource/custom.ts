import type { BookSource } from './registry'

// 自定义书源持久化：只保存用户导入/编辑的源，内置源始终由 registry 提供。
const CUSTOM_KEY = 'zyyue_custom_sources_v1'

// 已导入书源的规则修复：老版本云起规则把 .author 当裸标签解析失败，
// 作者字段塞进整页正文；这里在读取时升级规则，用户无需重新导入书源包。
type RuleKey = 'ruleSearch' | 'ruleExplore' | 'ruleBookInfo' | 'ruleToc' | 'ruleContent'
const RULE_FIXES: Record<string, Partial<Record<RuleKey, Record<string, string>>>> = {
  pkg_yunqi_qq_com: {
    ruleSearch: {
      bookList: '@css:li.book-list',
      name: 'h4@text',
      author: '.author@text',
      kind: '.rect.0@text',
      wordCount: '.rect.2@text',
      intro: '.book-intro@text',
      coverUrl: '@nuxt:cover',
      bookUrl: 'a.0@href'
    }
  }
}

function applyRuleFixes(source: BookSource): BookSource {
  const fixes = RULE_FIXES[source.id]
  if (!fixes) return source
  const patched: BookSource = { ...source }
  for (const key of Object.keys(fixes) as RuleKey[]) {
    const rules = fixes[key]
    if (rules) patched[key] = { ...(source[key] || {}), ...rules }
  }
  return patched
}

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
    }).map(s => applyRuleFixes({ ...s, builtin: false }))
  } catch {
    return []
  }
}

export function saveCustomSources(list: BookSource[]): void {
  localStorage.setItem(CUSTOM_KEY, JSON.stringify(list))
}
