import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { loadShelf, removeFromShelf, type ShelfBook } from '../store'

export default function Shelf() {
  const [books, setBooks] = useState<ShelfBook[]>([])
  const nav = useNavigate()

  useEffect(() => {
    setBooks(loadShelf())
  }, [])

  return (
    <section className="page">
      <div className="page-head">
        <h1>我的书架</h1>
        <button className="btn primary" onClick={() => nav('/search')}>找书</button>
      </div>
      {books.length === 0 ? (
        <div className="empty">
          <div className="empty-icon">书</div>
          <p>书架还是空的</p>
          <span>去搜索一本书，加入书架开始阅读</span>
          <button className="btn primary" onClick={() => nav('/search')}>去搜索</button>
        </div>
      ) : (
        <div className="shelf-grid">
          {books.map(b => (
            <div className="shelf-card" key={b.url}>
              <div className="cover" onClick={() => nav('/book?url=' + encodeURIComponent(b.url))}>
                {b.coverUrl ? <img src={b.coverUrl} alt={b.name} /> : <span>{b.name.slice(0, 1)}</span>}
              </div>
              <div className="shelf-meta">
                <div className="shelf-name" title={b.name}>{b.name}</div>
                <div className="shelf-author">{b.author || '佚名'}</div>
                <div className="progress"><i style={{ width: (b.progress || 0) + '%' }} /></div>
                <div className="shelf-last">{b.lastReadName ? '读到：' + b.lastReadName : '尚未开始阅读'}</div>
              </div>
              <div className="shelf-actions">
                <button className="btn" onClick={() => nav('/read?url=' + encodeURIComponent(b.lastReadUrl || b.url) + '&book=' + encodeURIComponent(b.url))}>
                  {b.lastReadUrl ? '继续阅读' : '开始阅读'}
                </button>
                <button className="btn ghost danger" onClick={() => setBooks(removeFromShelf(b.url))}>移除</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
