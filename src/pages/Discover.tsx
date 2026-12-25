import { Icon } from '../components/Icon'
import Results from '../components/Results'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { explore, prefetchExplore, searchWithProgress, type SearchBook, type SourceSearchState } from '../api'
import { ALL_SOURCES } from '../booksource/registry'
import { addSearchHistory, clearDiscoverSearch, clearSearchHistory, loadDiscoverSearch, loadDiscoverSource, loadSearchHistory, saveDiscoverSearch, saveDiscoverSource } from '../store'
import { useAppConfig } from '../app-config'
import { CoverImage } from '../components/CoverImage'

// 分类与情绪标签走云端配置热更新（默认值为 app-config 内置兜底，见 src/app-config.ts）。

import {rank,blocked} from '../discovery'
import {loadShelf} from '../store'
export default function Discover() {
  const [mode,setMode]=useState('分类')
  const [hide,setHide]=useState(blocked)
  const appConfig = useAppConfig()
  const CATEGORIES = appConfig.categories
  const MOOD_TAGS = appConfig.moodTags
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
    if(searchQuery)return
    let alive = true
    setLoading(true)
    setError('')
    // 云端分类数量变化时钳制索引，避免越界。
    const active = category < CATEGORIES.length ? category : 0
    void explore(CATEGORIES[active].url, sourceId)
      .then(list => {
        if (!alive) return
        setBooks(list)
        // 当前分类加载完成后，延迟预取相邻分类，切换时秒开。
        window.setTimeout(() => {
          if (!alive) return
          for (const next of [active + 1, active - 1, active + 2]) {
            if (next >= 0 && next < CATEGORIES.length) prefetchExplore(CATEGORIES[next].url, sourceId)
          }
        }, 400)
      })
      .catch(e => { if (alive) { setError(String((e as Error).message || e)); setBooks([]) } })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [category, sourceId, CATEGORIES,searchQuery])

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
    if (urlQuery !== value) nav('/discover?q=' + encodeURIComponent(value), { replace: true })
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
    clearDiscoverSearch()
    if (urlQuery) nav('/discover', { replace: true })
    setSearchQuery('')
    setSearchResults([])
    setSearchStates([])
    setSearchFilter('all')
    setKey('')
  }

  const ranked=useMemo(()=>rank(books,mode),[books,mode,hide])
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

      {!searchQuery && <div className="category-tabs">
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
      </div>}

      {!searchQuery && appConfig.features.showMoodTags && (
        <div className="mood-tags">
          <span className="mood-label">按心情找</span>
          <div className="mood-scroll">
            {MOOD_TAGS.map(m => (
              <button key={m.name} onClick={() => void doSearch(m.q)}>{m.name}</button>
            ))}
          </div>
        </div>
      )}

      {error && <div className="error">{error}</div>}

      {searchQuery ? (
        <div className="discover-search-results">
          <div className="inline-search-head">
            <span>“{searchQuery}” 的搜索结果</span>
            <button className="link" onClick={closeSearch}>返回分类</button>
          </div>
          <Results key={searchQuery} books={searchResults} filter={searchFilter} select={setSearchFilter} loading={searchLoading} error={error} states={searchStates} retry={()=>void doSearch(searchQuery)}/>
        </div>
      ) : (
        <>
          <div className="category-tabs">{['分类','完结专区','热门榜','新书榜','最近更新','猜你喜欢'].map(x=><button key={x} className={mode===x?'on':''} onClick={()=>setMode(x)}>{x}</button>)}</div>
          {mode==='热门榜'&&<small>按书源热度排列，未提供热度时保留分类顺序</small>}
          {hide.length>0&&<button className="link" onClick={()=>{localStorage.removeItem('zyyue.blocked');setHide([])}}>恢复屏蔽（{hide.length}）</button>}
          {loading && <div className="loading">加载中…</div>}
          {!loading && !error && ranked.length === 0 && <div className="empty small"><p>{mode==='猜你喜欢'?'暂无匹配的阅读记录':'当前分类未提供符合条件的书籍'}</p></div>}
          <div className="book-list">
            {ranked.map(b => (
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
