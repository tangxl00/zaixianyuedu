import Results from '../components/Results'
import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { searchWithProgress, type SearchBook } from '../api'
import { addSearchHistory } from '../store'
import { CoverImage } from '../components/CoverImage'

const HOT = ['捞尸人', '离婚后，前妻闺蜜找上我', '玄鉴', '欢迎登陆我的屠宰场']

export default function Search() {
  const [params] = useSearchParams()
  const initialKey = params.get('key') || ''
  const [key, setKey] = useState(initialKey)
  const [results, setResults] = useState<SearchBook[]>([])
  const [filter, setFilter] = useState('all')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [searched, setSearched] = useState(false)
  const nav = useNavigate()

  useEffect(() => {
    if (initialKey) void doSearch(initialKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey])

  const controller=useRef<AbortController>()
  useEffect(()=>()=>controller.current?.abort(),[])
  const sequence=useRef(0)
  async function doSearch(k: string) {
    const q = k.trim()
    if (!q) return
    controller.current?.abort();controller.current=new AbortController()
    const id=++sequence.current
    setKey(q)
    addSearchHistory(q)
    setLoading(true)
    setError('')
    setSearched(true)
    setFilter('all')
    setResults([])
    try {
      const final = await searchWithProgress(q, (states, books) => {if(id===sequence.current){setStates(states);setResults(books)}},controller.current.signal)
      if(id===sequence.current)setResults(final)
    } catch (e) {
      if(id!==sequence.current)return
      setError(String((e as Error).message || e))
    } finally {
      if(id===sequence.current)setLoading(false)
    }
  }

  const [states,setStates]=useState<import("../api").SourceSearchState[]>([])
  return (
    <section className="page">
      <div className="page-head">
        <h1>搜索书籍</h1>
        <span className="badge">多源同步搜索</span>
      </div>
      <div className="search-bar">
        <input
          value={key}
          onChange={e=>{controller.current?.abort();sequence.current++;setLoading(false);setKey(e.target.value)}}
          onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void doSearch(key) }}
          placeholder="输入书名或作者，回车搜索"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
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

      {searched && <Results books={results} filter={filter} select={setFilter} loading={loading} error={error} states={states} retry={()=>void doSearch(key)}/>}
    </section>
  )
}
