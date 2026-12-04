import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { explore, prefetchExplore, searchWithProgress, type SearchBook, type SourceSearchState } from '../api'
import { ALL_SOURCES } from '../booksource/registry'
import { addSearchHistory, clearDiscoverSearch, clearSearchHistory, loadDiscoverSearch, loadDiscoverSource, loadSearchHistory, saveDiscoverSearch, saveDiscoverSource } from '../store'
import { CoverImage } from '../components/CoverImage'

const CATEGORIES = [
  { name: '玄幻', url: '/xuanhuan/' },
  { name: '仙侠', url: '/xianxia/' },
  { name: '都市', url: '/dushi/' },
  { name: '历史', url: '/lishi/' },
  { name: '军事', url: '/junshi/' },
  { name: '科幻', url: '/kehuan/' },
  { name: '言情', url: '/yanqing/' }
]

// 情绪标签找书：点击后以关键词触发全源搜索（走已有 doSearch 快照链路）。
const MOOD_TAGS = [
  { name: '解压爽看', q: '爽文' },
  { name: '治愈系', q: '治愈' },
  { name: '烧脑推理', q: '推理' },
  { name: '甜宠', q: '甜宠' },
  { name: '重生逆袭', q: '重生' },
  { name: '无限流', q: '无限流' }
]

export default function Discover() {
  const [params] = useSearchParams()
  const urlQuery = params.get('q') || ''
  // 返回还原：URL 带 ?q= 时优先读取搜索快照，直接停在搜索结果界面。
  const snapshot = useMemo(() => {
    if (!urlQuery) return null
    const s = loadDiscoverSearch()
    return s && s.query === urlQuery ? s : null
  }, [urlQuery])
  const [key, setKey] = useState(() => snapshot?.query || urlQuery || '')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [history, setHistory] = useState<string[]>([])
  const [category, setCategory] = useState(0)
  // 书源选择跨界面保持：点书籍进详情再返回时不再回退到默认速读谷。
  const [sourceId, setSourceId] = useState(() => snapshot?.sourceId || loadDiscoverSource() || ALL_SOURCES[0]?.id || '')
  const [books, setBooks] = useState<SearchBook[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  // 原地搜索：结果直接在本页展示，不再跳转到 /search 二级界面。
  const [searchQuery, setSearchQuery] = useState(() => snapshot?.query || '')
  const [searchResults, setSearchResults] = useState<SearchBook[]>(() => snapshot?.results || [])
  const [searchStates, setSearchStates] = useState<SourceSearchState[]>([])
  const [searchFilter, setSearchFilter] = useState(() => snapshot?.filter || 'all')
  const [searchLoading, setSearchLoading] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const nav = useNavigate()

  // 带 ?q= 进入但快照已过期时，重新发起搜索，仍停留在搜索结果界面。
  useEffect(() => {
    if (urlQuery && !snapshot) void doSearch(urlQuery)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 切换书源时立即持久化，保证返回后仍是用户选择的新书源。
  function pickSource(id: string) {
    setSourceId(id)
    saveDiscoverSource(id)
    setCategory(0)
  }

  useEffect(() => {
    setHistory(loadSearchHistory())
  }, [historyOpen])

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    void explore(CATEGORIES[category].url, sourceId)
      .then(list => {
        if (!alive) return
        setBooks(list)
        // 当前分类加载完成后，延迟预取相邻分类，切换时秒开。
        window.setTimeout(() => {
          if (!alive) return
          for (const next of [category + 1, category - 1, category + 2]) {
            if (next >= 0 && next < CATEGORIES.length) prefetchExplore(CATEGORIES[next].url, sourceId)
          }
        }, 400)
      })
      .catch(e => { if (alive) { setError(String((e as Error).message || e)); setBooks([]) } })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [category, sourceId])

  async function doSearch(q: string) {
    const value = q.trim()
    if (!value) return
    addSearchHistory(value)
    setHistoryOpen(false)
    inputRef.current?.blur()
    setKey(value)
    setSearchQuery(value)
    setSearchResults([])
    setSearchStates([])
    setSearchFilter('all')
    setSearchLoading(true)
    setError('')
    // URL 同步搜索词：点进详情后左上角返回（nav(-1)）会回到带 ?q= 的发现页，
    // 配合搜索快照即可直接还原搜索结果界面，不再回退到分类列表。
    if (urlQuery !== value) nav('/discover?q=' + encodeURIComponent(value), { replace: true })
    try {
      const final = await searchWithProgress(value, (states, results) => {
        setSearchStates(states)
        setSearchResults(results)
      })
      setSearchResults(final)
    } catch (e) {
      setError(String((e as Error).message || e))
    } finally {
      setSearchLoading(false)
    }
  }

  // 搜索状态每次变化都写入快照，供详情页返回时原样还原。
  useEffect(() => {
    if (!searchQuery) return
    saveDiscoverSearch({ query: searchQuery, results: searchResults, filter: searchFilter, sourceId, at: Date.now() })
  }, [searchQuery, searchResults, searchFilter, sourceId])

  // 搜索结果按来源分组，书源名纵向排列在左侧，右侧只显示该书源结果。
  const searchSourceFilters = useMemo(() => {
    const map = new Map<string, string>()
    searchResults.forEach(b => { if (b.sourceId) map.set(b.sourceId, b.sourceName || b.sourceId) })
    return Array.from(map, ([id, name]) => ({
      id, name, count: searchResults.filter(b => b.sourceId === id).length
    }))
  }, [searchResults])
  const searchShown = searchFilter === 'all'
    ? searchResults
    : searchResults.filter(b => b.sourceId === searchFilter)

  function closeSearch() {
    clearDiscoverSearch()
    if (urlQuery) nav('/discover', { replace: true })
    setSearchQuery('')
    setSearchResults([])
    setSearchStates([])
    setSearchFilter('all')
    setKey('')
  }

  return (
    <section className="page discover-page">
      <div className="discover-search-wrap">
        <div className="discover-search">
          <span className="search-glass">⌕</span>
          <input
            ref={inputRef}
            className="discover-search-input"
            value={key}
            onFocus={() => setHistoryOpen(true)}
            onChange={e => setKey(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') void doSearch(key) }}
            placeholder="搜索书名 / 作者"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </div>
        {historyOpen && (
          <div className="history-panel">
            <div className="history-head">
              <span>搜索历史</span>
              <button onClick={() => { clearSearchHistory(); setHistory([]) }}>清空</button>
            </div>
            <div className="history-list">
              {history.length === 0 && <span className="muted">暂无搜索历史</span>}
              {history.map(h => (
                <div
                  className="history-item"
                  key={h}
                  role="button"
                  tabIndex={0}
                  onClick={() => void doSearch(h)}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') void doSearch(h) }}
                >
                  <span>{h}</span>
                  <button onClick={e => { e.stopPropagation(); setKey(h); void doSearch(h) }}>搜索</button>
                </div>
              ))}
            </div>
            <button className="btn ghost history-close" onClick={() => { setHistoryOpen(false); inputRef.current?.blur() }}>收起</button>
          </div>
        )}
      </div>

      <div className="category-tabs">
        <label className="source-select">
          <span>书源：</span>
          <select value={sourceId} onChange={e => pickSource(e.target.value)}>
            {ALL_SOURCES.map(s => <option key={s.id} value={s.id}>{s.bookSourceName}</option>)}
          </select>
          <i className="select-arrow">▾</i>
        </label>
        <div className="category-scroll">
          {CATEGORIES.map((c, i) => (
            <button key={c.name} className={i === category ? 'on' : ''} onClick={() => setCategory(i)}>{c.name}</button>
          ))}
        </div>
      </div>

      <div className="mood-tags">
        <span className="mood-label">按心情找</span>
        <div className="mood-scroll">
          {MOOD_TAGS.map(m => (
            <button key={m.name} onClick={() => void doSearch(m.q)}>{m.name}</button>
          ))}
        </div>
      </div>

      {error && <div className="error">{error}</div>}

      {searchQuery ? (
        <div className="discover-search-results">
          <div className="inline-search-head">
            <span>“{searchQuery}” 的搜索结果 · 共 {searchResults.length} 本</span>
            <button className="link" onClick={closeSearch}>返回分类</button>
          </div>
          <div className="search-results-layout">
            {searchSourceFilters.length > 0 && (
              <div className="source-rail">
                <button className={searchFilter === 'all' ? 'on' : ''} onClick={() => setSearchFilter('all')}>
                  <span>全部</span><em>{searchResults.length}</em>
                </button>
                {searchSourceFilters.map(f => (
                  <button key={f.id} className={searchFilter === f.id ? 'on' : ''} onClick={() => setSearchFilter(f.id)}>
                    <span>{f.name}</span><em>{f.count}</em>
                  </button>
                ))}
              </div>
            )}
            <div className="source-results">
              {searchLoading && searchShown.length === 0 && <div className="loading">正在搜索多个书源…</div>}
              {!searchLoading && searchShown.length === 0 && !error && (
                <div className="empty small"><p>没有找到相关书籍</p><span>换个关键词试试</span></div>
              )}
              <div className="book-list">
                {searchShown.map(b => (
                  <div className="book-row" key={b.sourceId + '|' + b.bookUrl} onClick={() => nav('/book?url=' + encodeURIComponent(b.bookUrl)
                    + '&sourceId=' + encodeURIComponent(b.sourceId)
                    + '&name=' + encodeURIComponent(b.name)
                    + '&author=' + encodeURIComponent(b.author || '')
                    + '&cover=' + encodeURIComponent(b.coverUrl || ''))}>
                    <div className="row-cover"><CoverImage url={b.coverUrl} name={b.name} /></div>
                    <div className="row-info">
                      <div className="row-title">{b.name}</div>
                      <div className="row-sub">{b.author || '佚名'} · {b.kind || '小说'}{b.wordCount ? ' · ' + b.wordCount : ''}</div>
                      <div className="row-last">{b.lastChapter ? '最新：' + b.lastChapter : ''}</div>
                      <div className="row-source">来源：{b.sourceName || '未知书源'}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          {loading && <div className="loading">加载中…</div>}
          {!loading && !error && books.length === 0 && <div className="empty small"><p>暂无书籍</p></div>}
          <div className="book-list">
            {books.map(b => (
              <div className="book-row" key={b.bookUrl} onClick={() => nav('/book?url=' + encodeURIComponent(b.bookUrl) + '&sourceId=' + encodeURIComponent(b.sourceId || sourceId) + '&name=' + encodeURIComponent(b.name))}>
                <div className="row-cover"><CoverImage url={b.coverUrl} name={b.name} /></div>
                <div className="row-info">
                  <div className="row-title">{b.name}</div>
                  <div className="row-sub">{b.author || '佚名'} · {b.kind || '小说'}{b.wordCount ? ' · ' + b.wordCount : ''}</div>
                  <div className="row-last">{b.lastChapter ? '最新：' + b.lastChapter : ''}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </section>
  )
}
