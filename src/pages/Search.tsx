import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { searchWithProgress, type SearchBook, type SourceSearchState } from '../api'
import { addSearchHistory } from '../store'

const HOT = ['捞尸人', '离婚后，前妻闺蜜找上我', '玄鉴', '欢迎登陆我的屠宰场']

export default function Search() {
  const [params] = useSearchParams()
  const initialKey = params.get('key') || ''
  const [key, setKey] = useState(initialKey)
  const [results, setResults] = useState<SearchBook[]>([])
  const [sourceStates, setSourceStates] = useState<SourceSearchState[]>([])
  const [filter, setFilter] = useState('all')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [searched, setSearched] = useState(false)
  const nav = useNavigate()

  useEffect(() => {
    if (initialKey) void doSearch(initialKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey])

  async function doSearch(k: string) {
    const q = k.trim()
    if (!q) return
    setKey(q)
    addSearchHistory(q)
    setLoading(true)
    setError('')
    setSearched(true)
    setFilter('all')
    setSourceStates([])
    setResults([])
    try {
      const final = await searchWithProgress(q, (states, books) => {
        setSourceStates(states)
        setResults(books)
      })
      setResults(final)
    } catch (e) {
      setError(String((e as Error).message || e))
    } finally {
      setLoading(false)
    }
  }

  // 来源筛选：全部 + 有结果的书源，标注命中数；与千阅多源搜索一致。
  const sourceFilters = useMemo(() => {
    const map = new Map<string, string>()
    results.forEach(b => { if (b.sourceId) map.set(b.sourceId, b.sourceName || b.sourceId) })
    return Array.from(map, ([id, name]) => ({
      id, name, count: results.filter(b => b.sourceId === id).length
    }))
  }, [results])
  const shown = filter === 'all' ? results : results.filter(b => b.sourceId === filter)
  const doneCount = sourceStates.filter(s => s.status !== 'pending').length

  return (
    <section className="page">
      <div className="page-head">
        <h1>搜索书籍</h1>
        <span className="badge">多源同步搜索</span>
      </div>
      <div className="search-bar">
        <input
          value={key}
          onChange={e => setKey(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') void doSearch(key) }}
          placeholder="输入书名或作者，回车搜索"
        />
        <button className="btn primary" onClick={() => void doSearch(key)} disabled={loading}>
          {loading ? '搜索中…' : '搜索'}
        </button>
      </div>
      {!searched && (
        <div className="hot-wrap">
          <span className="muted">热门搜索</span>
          <div className="hot-tags">
            {HOT.map(h => <button key={h} className="tag" onClick={() => void doSearch(h)}>{h}</button>)}
          </div>
        </div>
      )}

      {/* 多源同步搜索状态：各书源实时进度与命中数 */}
      {searched && sourceStates.length > 0 && (
        <div className="search-source-status">
          <div className="sss-head">
            <span>正在搜索 {sourceStates.length} 个书源</span>
            <span className="muted">{loading ? `已完成 ${doneCount}/${sourceStates.length}` : '搜索完成'}</span>
          </div>
          <div className="sss-chips">
            {sourceStates.map(s => (
              <span key={s.id} className={'sss-chip ' + s.status}>
                <i className="sss-dot" />{s.name}
                <em>{s.status === 'pending' ? '搜索中' : s.status === 'fail' ? '超时' : `${s.count} 本`}</em>
              </span>
            ))}
          </div>
        </div>
      )}

      {error && <div className="error">{error}</div>}

      {/* 来源筛选 Tab */}
      {searched && !loading && sourceFilters.length > 0 && (
        <div className="source-filter">
          <button className={filter === 'all' ? 'on' : ''} onClick={() => setFilter('all')}>全部 <em>{results.length}</em></button>
          {sourceFilters.map(f => (
            <button key={f.id} className={filter === f.id ? 'on' : ''} onClick={() => setFilter(f.id)}>
              {f.name} <em>{f.count}</em>
            </button>
          ))}
        </div>
      )}

      {searched && !loading && shown.length === 0 && !error && (
        <div className="empty small"><p>没有找到相关书籍</p><span>换个关键词试试</span></div>
      )}
      <div className="book-list">
        {shown.map(b => (
          <div className="book-row" key={b.sourceId + '|' + b.bookUrl} onClick={() => nav('/book?url=' + encodeURIComponent(b.bookUrl)
            + '&sourceId=' + encodeURIComponent(b.sourceId)
            + '&name=' + encodeURIComponent(b.name)
            + '&author=' + encodeURIComponent(b.author || '')
            + '&cover=' + encodeURIComponent(b.coverUrl || ''))}>
            <div className="row-cover">
              {b.coverUrl ? <img src={b.coverUrl} alt={b.name} /> : <span>{b.name.slice(0, 1)}</span>}
            </div>
            <div className="row-info">
              <div className="row-title">{b.name}</div>
              <div className="row-sub">{b.author || '佚名'} · {b.kind || '小说'}{b.wordCount ? ' · ' + b.wordCount : ''}</div>
              <div className="row-last">{b.lastChapter ? '最新：' + b.lastChapter : ''}</div>
              <div className="row-source">来源：{b.sourceName || '未知书源'}</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
