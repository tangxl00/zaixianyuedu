import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { addToShelf, loadShelf, loadSettings, removeFromShelf, saveShelf, saveSettings, type ShelfBook, type Settings } from '../store'

export default function Shelf() {
  const [books, setBooks] = useState<ShelfBook[]>([])
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  const [menuOpen, setMenuOpen] = useState(false)
  const [layoutOpen, setLayoutOpen] = useState(false)
  const [sortBy, setSortBy] = useState<'added' | 'name'>('added')
  const fileRef = useRef<HTMLInputElement>(null)
  const nav = useNavigate()

  useEffect(() => { setBooks(loadShelf()) }, [])

  function patch(p: Partial<Settings>) {
    const next = { ...settings, ...p }
    setSettings(next)
    saveSettings(next)
  }

  function doSort(mode: typeof sortBy) {
    setSortBy(mode)
    const sorted = [...loadShelf()].sort((a, b) => mode === 'name' ? a.name.localeCompare(b.name, 'zh-CN') : b.addedAt - a.addedAt)
    setBooks(sorted)
    saveShelf(sorted)
    setMenuOpen(false)
  }

  function tidy() {
    const sorted = [...loadShelf()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    setBooks(sorted)
    saveShelf(sorted)
    setMenuOpen(false)
  }

  async function importLocal(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const text = await file.text()
    if (!text.trim()) return
    const name = file.name.replace(/\.txt$/i, '')
    addToShelf({
      url: 'local://' + encodeURIComponent(name),
      name,
      author: '本地导入',
      coverUrl: '',
      content: text,
      local: true
    } as ShelfBook)
    setBooks(loadShelf())
    setMenuOpen(false)
  }

  const cols = settings.shelfMode === 'list' ? 1 : Math.max(2, Math.min(5, settings.columns))

  return (
    <section className="page shelf-page">
      <div className="mobile-head">
        <div className="head-left">
          <button className="icon-btn" title="搜索" onClick={() => nav('/discover')}>⌕</button>
          <button className="icon-btn" title="阅读记录" onClick={() => nav('/mine')}>◷</button>
        </div>
        <div className="head-title">书架</div>
        <div className="head-right">
          <button className="icon-btn" title="菜单" onClick={() => setMenuOpen(!menuOpen)}>☰</button>
          {menuOpen && (
            <>
              <div className="menu-mask" onClick={() => setMenuOpen(false)} />
              <div className="pop-menu">
                <button onClick={() => { setLayoutOpen(true); setMenuOpen(false) }}><span>⚙</span>书架设置</button>
                <button onClick={() => fileRef.current?.click()}><span>↥</span>本地导入</button>
                <button onClick={tidy}><span>✎</span>书架整理</button>
                <button onClick={() => doSort(sortBy === 'name' ? 'added' : 'name')}><span>☰</span>书架排序</button>
              </div>
            </>
          )}
        </div>
      </div>
      <input ref={fileRef} type="file" accept=".txt,text/plain" hidden onChange={importLocal} />

      {books.length === 0 ? (
        <div className="empty">
          <div className="empty-icon">书</div>
          <p>书架还是空的</p>
          <span>去发现页搜索，或导入本地 TXT</span>
          <button className="btn primary" onClick={() => nav('/discover')}>去发现</button>
        </div>
      ) : (
        <div className="shelf-grid" style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
          {books.map(b => (
            <div className="shelf-card" key={b.url}>
              <div className="cover" onClick={() => nav('/read?url=' + encodeURIComponent(b.lastReadUrl || b.url) + '&book=' + encodeURIComponent(b.url))}>
                {b.coverUrl ? <img src={b.coverUrl} alt={b.name} /> : <span>{b.name.slice(0, 1)}</span>}
                {b.progress > 0 && <i className="cover-progress">{b.progress.toFixed(1)}%</i>}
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

      {layoutOpen && (
        <div className="sheet-mask" onClick={() => setLayoutOpen(false)}>
          <div className="bottom-sheet" onClick={e => e.stopPropagation()}>
            <div className="sheet-title">书架布局设置</div>
            <div className="setting-row">
              <span>布局模式</span>
              <div className="seg">
                <button className={settings.shelfMode === 'grid' ? 'on' : ''} onClick={() => patch({ shelfMode: 'grid' })}>宫格模式</button>
                <button className={settings.shelfMode === 'list' ? 'on' : ''} onClick={() => patch({ shelfMode: 'list' })}>列表模式</button>
              </div>
            </div>
            <div className="setting-row">
              <span>列数</span>
              <div className="seg">
                {[2, 3, 4, 5].map(n => <button key={n} className={settings.columns === n ? 'on' : ''} onClick={() => patch({ columns: n })}>{n}列</button>)}
              </div>
            </div>
            <button className="btn primary sheet-done" onClick={() => setLayoutOpen(false)}>完成</button>
          </div>
        </div>
      )}
    </section>
  )
}
