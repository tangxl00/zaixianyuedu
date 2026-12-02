import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { search, type SearchBook } from '../api'
import { addSearchHistory } from '../store'

const HOT = ['捞尸人', '离婚后，前妻闺蜜找上我', '玄鉴', '欢迎登陆我的屠宰场']

export default function Search() {
  const [params] = useSearchParams()
  const initialKey = params.get('key') || ''
  const [key, setKey] = useState(initialKey)
  const [results, setResults] = useState<SearchBook[]>([])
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
    try {
      setResults(await search(q))
    } catch (e) {
      setError(String((e as Error).message || e))
      setResults([])
    } finally {
      setLoading(false)
    }
  }

  return (
    <section className="page">
      <div className="page-head">
        <h1>搜索书籍</h1>
        <span className="badge">全源搜索 · 自选书籍</span>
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
      {error && <div className="error">{error}</div>}
      {searched && !loading && results.length === 0 && !error && (
        <div className="empty small"><p>没有找到相关书籍</p><span>换个关键词试试</span></div>
      )}
      <div className="book-list">
        {results.map(b => (
          <div className="book-row" key={b.bookUrl} onClick={() => nav('/book?url=' + encodeURIComponent(b.bookUrl))}>
            <div className="row-cover">
              {b.coverUrl ? <img src={b.coverUrl} alt={b.name} /> : <span>{b.name.slice(0, 1)}</span>}
            </div>
            <div className="row-info">
              <div className="row-title">{b.name}</div>
              <div className="row-sub">{b.author || '佚名'} · {b.kind || '小说'}{b.wordCount ? ' · ' + b.wordCount : ''}</div>
              <div className="row-last">{b.lastChapter ? '最新：' + b.lastChapter : ''}</div>
              <div className="row-source">{b.sourceName || '未知书源'}</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
