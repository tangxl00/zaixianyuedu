import { Icon } from '../components/Icon'
import Results from '../components/Results'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { explore, getEnabledSources, prefetchExplore, searchWithProgress, type SearchBook, type SourceSearchState } from '../api'
import DiscoverMenus from '../components/DiscoverMenus'
import { addSearchHistory, clearDiscoverSearch, clearSearchHistory, loadDiscoverSearch, loadDiscoverSource, loadSearchHistory, loadShelf, saveDiscoverSearch, saveDiscoverSource } from '../store'
import { useAppConfig } from '../app-config'
import DiscoverBook from '../components/DiscoverBook'
import './Discover.css'

import { rank, blocked, recommendations } from '../discovery'

export default function Discover() {
  const [hide, setHide] = useState(blocked)
  const [sources, setSources] = useState(getEnabledSources)
  const {categories} = useAppConfig()
  const [params, setParams] = useSearchParams()
  const category = Math.max(0, categories.findIndex(c => c.name === params.get('category')))
  const mode = recommendations.find(name => name === params.get('recommend')) || recommendations[0]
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
  const [selectedSource, setSelectedSource] = useState(() => snapshot?.sourceId || loadDiscoverSource())
  const sourceId = sources.find(source => source.id === selectedSource)?.id || sources[0]?.id || ''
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

  useEffect(() => {
    const refresh = () => setSources(getEnabledSources())
    window.addEventListener('zyyue-sources', refresh)
    return () => window.removeEventListener('zyyue-sources', refresh)
  }, [])

  function pickSource(id: string) {
    setSelectedSource(id)
    saveDiscoverSource(id)
  }

  // 同步到当前路由，打开详情或搜索再返回时仍然是原来的筛选组合。
  function setFilter(key: 'category' | 'recommend' | 'q', value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }

  useEffect(() => {
    setHistory(loadSearchHistory())
  }, [historyOpen])

  useEffect(() => {
    if(searchQuery)return
    let alive = true
    setLoading(true)
    setError('')
    const active = categories[category]
    void explore(active.url, sourceId)
      .then(list => {
        if (!alive) return
        setBooks(list)
        // 当前分类加载完成后，延迟预取相邻分类，切换时秒开。
        window.setTimeout(() => {
          if (!alive) return
          for (const next of [category + 1, category - 1, category + 2]) {
            if (next >= 0 && next < categories.length) prefetchExplore(categories[next].url, sourceId)
          }
        }, 400)
      })
      .catch(e => { if (alive) { setError(String((e as Error).message || e)); setBooks([]) } })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [category, sourceId, categories, searchQuery])

  const controller=useRef<AbortController>()
  useEffect(()=>()=>controller.current?.abort(),[])
  const sequence=useRef(0)
  async function doSearch(q: string) {
    const value = q.trim()
    if (!value) return
    controller.current?.abort();controller.current=new AbortController()
    const id=++sequence.current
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
    if (urlQuery !== value) setFilter('q', value)
    try {
      const final = await searchWithProgress(value, (states, results) => {
        if(id!==sequence.current)return
        setSearchStates(states)
        setSearchResults(results)
      },controller.current.signal)
      if(id===sequence.current)setSearchResults(final)
    } catch (e) {
      if(id!==sequence.current)return
      setError(String((e as Error).message || e))
    } finally {
      if(id===sequence.current)setSearchLoading(false)
    }
  }

  // 搜索状态每次变化都写入快照，供详情页返回时原样还原。
  useEffect(() => {
    if (!searchQuery) return
    saveDiscoverSearch({ query: searchQuery, results: searchResults, filter: searchFilter, sourceId, at: Date.now() })
  }, [searchQuery, searchResults, searchFilter, sourceId])

  useEffect(()=>{
    const key='results-scroll:'+location.hash
    const pos=sessionStorage.getItem(key)
    if(snapshot && pos) requestAnimationFrame(()=>{window.scrollTo(0,Number(pos));sessionStorage.removeItem(key)})
  },[])

  function closeSearch() {
    controller.current?.abort()
    ++sequence.current
    setSearchLoading(false)
    setError('')
    setHide(blocked())
    clearDiscoverSearch()
    if (urlQuery) setFilter('q', '')
    setSearchQuery('')
    setSearchResults([])
    setSearchStates([])
    setSearchFilter('all')
    setKey('')
  }

  const ranked=useMemo(()=>rank(books,mode,hide),[books,mode,hide])
  const suggestions=key.trim()?[...new Set([...history,...books.flatMap(b=>[b.name,b.author]),...loadShelf().flatMap(b=>[b.name,b.author])].filter(x=>x&&x.includes(key)&&x!==key))].slice(0,6):[]
  return (
    <section className="page discover-page">
      <div className="discover-search-wrap">
        <div className="discover-search">
          <span className="search-glass"><Icon name="search"/></span>
          <input
            ref={inputRef}
            className="discover-search-input"
            value={key}
            onFocus={() => setHistoryOpen(true)}
            onChange={e=>{controller.current?.abort();sequence.current++;setSearchLoading(false);setKey(e.target.value)}}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void doSearch(key) }}
            placeholder="搜索书名 / 作者"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </div>
        {historyOpen && (
          <div className="history-panel">
            {suggestions.length>0&&<div className="mini-row">联想 {suggestions.map(s=><button key={s} onClick={()=>void doSearch(s)}>{s}</button>)}</div>}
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

      {!searchQuery && <DiscoverMenus menus={[
        { label: '书源', value: sourceId, select: pickSource,
          items: sources.map(s => ({id: s.id, name: s.bookSourceName})) },
        { label: '推荐', value: mode, select: value => setFilter('recommend', value),
          items: recommendations.map(name => ({id: name, name})) },
        { label: '分类', value: categories[category].name, select: value => setFilter('category', value),
          items: categories.map(c => ({id: c.name, name: c.name})) }
      ]} />}

      {error && <div className="error">{error}</div>}

      {searchQuery ? (
        <div className="discover-search-results">
          <div className="inline-search-head">
            <span>“{searchQuery}” 的搜索结果</span>
            <button className="link" onClick={closeSearch}>返回分类</button>
          </div>
          <Results grid key={searchQuery} books={searchResults} filter={searchFilter} select={setSearchFilter} loading={searchLoading} error={error} states={searchStates} retry={()=>void doSearch(searchQuery)}/>
        </div>
      ) : (
        <>
          {hide.length>0&&<button className="link" onClick={()=>{localStorage.removeItem('zyyue.blocked');setHide([])}}>恢复屏蔽（{hide.length}）</button>}
          {loading && <div className="loading">加载中…</div>}
          {!loading && !error && ranked.length === 0 && <div className="empty small"><p>{mode === '新书' ? '当前分类没有标注上架时间的新书' : mode === '完结' ? '当前分类没有标注完结的书籍' : '当前分类暂无书籍'}</p></div>}
          <div className="discover-grid">
            {!loading && ranked.map(b => (
              <DiscoverBook key={b.bookUrl} book={b} onOpen={() => nav('/book?' + new URLSearchParams({
                url: b.bookUrl, sourceId: b.sourceId || sourceId, name: b.name
              }))} />
            ))}
          </div>
        </>
      )}
    </section>
  )
}
