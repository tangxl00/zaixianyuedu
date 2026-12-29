import { readerStorage as localStorage, readerSession as sessionStorage } from '../account/storage'
import { blocked, visible } from '../discovery'
import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import DiscoverBook from './DiscoverBook'
import type { SearchBook, SourceSearchState } from '../api'
import './Results.css'

interface Props {
  books: SearchBook[]
  loading: boolean
  error: string
  states: SourceSearchState[]
  retry: () => void
}

export default function Results({ books, loading, error, states, retry }: Props) {
  const nav = useNavigate()
  const [hide, setHide] = useState(blocked)
  useEffect(() => {
    const key = 'results-scroll:' + location.hash
    const pos = sessionStorage.getItem(key)
    if (pos && !loading && books.length) requestAnimationFrame(() => {
      scrollTo(0, Number(pos))
      sessionStorage.removeItem(key)
    })
  }, [loading, books.length])

  const rows = useMemo(() => {
    const grouped = new Map<string, SearchBook[]>()
    for (const book of books) {
      if (!visible(book, hide)) continue
      const author = book.author?.trim()
      const key = author && author !== '佚名' && author !== '未知'
        ? [book.name, author].map(s => s.normalize('NFKC').replace(/\s+/g, '').toLowerCase()).join('|')
        : book.bookUrl
      const records = grouped.get(key) || []
      records.push(book)
      grouped.set(key, records)
    }
    return [...grouped]
  }, [books, hide])

  function open(book: SearchBook, options: SearchBook[]) {
    sessionStorage.setItem('results-scroll:' + location.hash, String(scrollY))
    nav('/book?' + new URLSearchParams({
      url: book.bookUrl, sourceId: book.sourceId, name: book.name,
      author: book.author || '', cover: book.coverUrl || ''
    }), { state: { options } })
  }

  return <div className="search-results-layout">
    <div className="result-summary muted" role="status">
      <span>共 {rows.length} 本</span>
      {states.length > 0
        ? <span>书源成功 {states.filter(s => s.status === 'ok').length} · 搜索中 {states.filter(s => s.status === 'pending').length} · 失败 {states.filter(s => s.status === 'fail').length}</span>
        : loading && <span>正在查询书源…</span>}
    </div>
    {!loading && !rows.length && !error && <div className="empty small">
      <p>没有找到符合条件的书籍</p>
      <button className="btn" onClick={retry}>重新搜索</button>{' '}
      <button className="btn" onClick={() => nav('/sources')}>检查书源</button>
    </div>}
    <div className="book-list result-list">
      {rows.map(([key, list]) => <DiscoverBook key={key} book={list[0]} sources={list}
        onOpen={book => open(book, list)} />)}
    </div>
    {hide.length > 0 && <button className="link result-restore" onClick={() => { localStorage.removeItem('zyyue.blocked'); setHide([]) }}>恢复屏蔽</button>}
  </div>
}
