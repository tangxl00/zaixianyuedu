import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { explore, prefetchExplore, type SearchBook } from '../api'
import { ALL_SOURCES } from '../booksource/registry'
import { addSearchHistory, clearSearchHistory, loadSearchHistory } from '../store'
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

export default function Discover() {
  const [key, setKey] = useState('')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [history, setHistory] = useState<string[]>([])
  const [category, setCategory] = useState(0)
  const [sourceId, setSourceId] = useState(ALL_SOURCES[0]?.id || '')
  const [books, setBooks] = useState<SearchBook[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const nav = useNavigate()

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

  function doSearch(q: string) {
    const value = q.trim()
    if (!value) return
    addSearchHistory(value)
    setHistoryOpen(false)
    inputRef.current?.blur()
    nav('/search?key=' + encodeURIComponent(value))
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
            onKeyDown={e => { if (e.key === 'Enter') doSearch(key) }}
            placeholder="搜索书名 / 作者"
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
                  onClick={() => doSearch(h)}
                  onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') doSearch(h) }}
                >
                  <span>{h}</span>
                  <button onClick={e => { e.stopPropagation(); setKey(h); doSearch(h) }}>搜索</button>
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
          <select value={sourceId} onChange={e => { setSourceId(e.target.value); setCategory(0) }}>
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

      {error && <div className="error">{error}</div>}
      {loading && <div className="loading">加载中…</div>}
      {!loading && !error && books.length === 0 && <div className="empty small"><p>暂无书籍</p></div>}
      <div className="book-list">
        {books.map(b => (
          <div className="book-row" key={b.bookUrl} onClick={() => nav('/book?url=' + encodeURIComponent(b.bookUrl) + '&sourceId=' + encodeURIComponent(b.sourceId || sourceId) + '&name=' + encodeURIComponent(b.name))}>
            <div className="row-cover">
              <CoverImage url={b.coverUrl} name={b.name} />
            </div>
            <div className="row-info">
              <div className="row-title">{b.name}</div>
              <div className="row-sub">{b.author || '佚名'} · {b.kind || '小说'}{b.wordCount ? ' · ' + b.wordCount : ''}</div>
              <div className="row-last">{b.lastChapter ? '最新：' + b.lastChapter : ''}</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
