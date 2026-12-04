import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { addToShelf, clearBookUpdate, loadShelf, loadSettings, markBookUpdate, markChapterBaseline, removeFromShelf, saveShelf, saveSettings, setBookGroup, SHELF_GROUPS, type ShelfBook, type Settings } from '../store'
import { getBook, getToc, refreshToc } from '../api'
import { CoverImage } from '../components/CoverImage'

// 同一会话内每本书只尝试补全一次封面，避免反复进入书架重复请求。
const coverAttempted = new Set<string>()
// 更新检测节流：同一会话内每本书最多检测一次；跨会话按 lastCheckAt 6 小时节流。
const updateChecked = new Set<string>()
const UPDATE_INTERVAL = 6 * 60 * 60 * 1000

// 判断是否为完本：书名/简介含「完结/完本/全文完」等标记时不再检测。
function isCompleted(book: ShelfBook): boolean {
  return /完结|完本|全文完|已完结|全本/.test(book.name)
}

export default function Shelf() {
  const [books, setBooks] = useState<ShelfBook[]>([])
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  const [menuOpen, setMenuOpen] = useState(false)
  const [sortOpen, setSortOpen] = useState(false)
  const [layoutOpen, setLayoutOpen] = useState(false)
  const [checking, setChecking] = useState(false)
  const [groupFilter, setGroupFilter] = useState('全部')
  const [groupTarget, setGroupTarget] = useState<ShelfBook | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const nav = useNavigate()

  // 追更提醒：前台检测到新章节时发系统通知。WebView 内 Notification 可能不可用，
  // 因此静默降级为应用内提示，不阻断检测流程。
  function notifyUpdate(name: string, chapter: string) {
    if (!loadSettings().updateNotify) return
    try {
      if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
      new Notification('追更提醒 · ' + name, { body: '更新至：' + chapter, tag: 'zyyue-' + name })
    } catch { /* WebView 不支持时静默降级 */ }
  }

  async function requestNotify() {
    if (loadSettings().updateNotify) {
      patch({ updateNotify: false })
      window.alert('已关闭追更提醒')
      return
    }
    if (typeof Notification === 'undefined') {
      window.alert('当前环境不支持系统通知，追更更新仍会在书架显示「有更新」角标。')
      return
    }
    try {
      const p = await Notification.requestPermission()
      patch({ updateNotify: p === 'granted' })
      window.alert(p === 'granted' ? '已开启追更提醒' : '未获得通知权限，更新仍会显示角标')
    } catch {
      patch({ updateNotify: true })
    }
  }

  // 更新检测：force=true 时跳过会话节流与目录缓存，供「一键刷新」使用。
  // only 限定单本书，供封面角标点击刷新使用。
  async function checkUpdates(force = false, only?: string) {
    const list = loadShelf()
    if (force) {
      if (only) updateChecked.delete(only)
      else updateChecked.clear()
    }
    const now = Date.now()
    const candidates = list.filter(b =>
      !b.local && !isCompleted(b) && b.url &&
      (!only || b.url === only) &&
      (force || !updateChecked.has(b.url)) &&
      (force || now - (b.lastCheckAt || 0) > UPDATE_INTERVAL)
    )
    if (!candidates.length) return
    setChecking(true)
    await Promise.allSettled(candidates.map(async b => {
      updateChecked.add(b.url)
      try {
        const { chapters } = force ? await refreshToc(b.url, b.sourceId) : await getToc(b.url, b.sourceId)
        if (!chapters.length) return
        const latest = loadShelf()
        const i = latest.findIndex(x => x.url === b.url)
        if (i < 0) return
        const book = latest[i]
        const lastChapter = chapters[chapters.length - 1].chapterName
        const hadUpdate = !!book.hasUpdate
        if (book.totalChapters === undefined) {
          // 首次检测：仅建立基线，不误报为有更新。
          markChapterBaseline(b.url, chapters.length, lastChapter)
        } else {
          markBookUpdate(b.url, chapters.length, lastChapter, chapters.length > (book.totalChapters || 0))
        }
        setBooks(loadShelf())
        // 追更提醒：仅对「本次新产生」的更新发通知，避免每次进书架重复打扰。
        const after = loadShelf().find(x => x.url === b.url)
        if (!hadUpdate && after?.hasUpdate) notifyUpdate(after.name, lastChapter)
      } catch {
        // 单本失败不影响其他书籍的刷新结果。
      }
    }))
    setChecking(false)
  }

  useEffect(() => {
    const list = loadShelf()
    setBooks(list)
    // 历史书籍可能缺少封面：并发补全（封面与目录互不依赖，一起发起）。
    const coverJobs: Promise<void>[] = []
    for (const b of list) {
      if (b.local || b.coverUrl || coverAttempted.has(b.url)) continue
      coverAttempted.add(b.url)
      coverJobs.push(getBook(b.url, b.sourceId).then(info => {
        if (!info.coverUrl) return
        const latest = loadShelf()
        const i = latest.findIndex(x => x.url === b.url)
        if (i >= 0 && !latest[i].coverUrl) {
          latest[i].coverUrl = info.coverUrl
          // 同时记录章节基线，供更新检测使用。
          const infoChapters = info.lastChapter ? 1 : 0
          if (infoChapters && latest[i].totalChapters === undefined) latest[i].lastKnownChapter = info.lastChapter
          saveShelf(latest)
          setBooks([...latest])
        }
      }).catch(() => {}))
    }

    // 非完本书更新检测：并发拉取目录，对比章节总数；带会话 + 时间双重节流。
    void checkUpdates(false)
    void Promise.allSettled(coverJobs)
  }, [])

  function patch(p: Partial<Settings>) {
    const next = { ...settings, ...p }
    setSettings(next)
    saveSettings(next)
    window.dispatchEvent(new Event('zyyue-settings'))
  }

  function doSort(mode: Settings['sortBy']) {
    patch({ sortBy: mode })
    const sorted = [...loadShelf()].sort((a, b) => mode === 'name' ? a.name.localeCompare(b.name, 'zh-CN') : b.addedAt - a.addedAt)
    setBooks(sorted)
    saveShelf(sorted)
    setSortOpen(false)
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

  const isList = settings.shelfMode === 'list'
  // 宫格模式固定一行三本，不再提供列数设置
  const cols = isList ? 1 : 3
  const visibleBooks = groupFilter === '全部' ? books : books.filter(b => (b.group || '未分组') === groupFilter)
  const openRead = (b: ShelfBook) => {
    if (b.hasUpdate) {
      clearBookUpdate(b.url)
      setBooks(loadShelf())
    }
    nav('/read?url=' + encodeURIComponent(b.lastReadUrl || b.url)
      + '&book=' + encodeURIComponent(b.url)
      + '&name=' + encodeURIComponent(b.name)
      + '&sourceId=' + encodeURIComponent(b.sourceId || '')
      + '&page=' + (b.lastPage || 0)
      + '&cover=' + encodeURIComponent(b.coverUrl || ''))
  }

  return (
    <section className="page shelf-page">
      <div className="mobile-head">
        <div className="head-left" />
        <div className="head-title">书架</div>
        <div className="head-right">
          <button className={'icon-btn refresh-btn' + (checking ? ' spinning' : '')} title="一键检测更新" onClick={() => void checkUpdates(true)}>⟳</button>
          <button className="icon-btn" title="菜单" onClick={() => setMenuOpen(!menuOpen)}>☰</button>
          {menuOpen && (
            <>
              <div className="menu-mask" onClick={() => setMenuOpen(false)} />
              <div className="pop-menu">
                <button onClick={() => { setLayoutOpen(true); setMenuOpen(false) }}><span>⚙</span>书架设置</button>
                <button onClick={() => fileRef.current?.click()}><span>↥</span>本地导入</button>
                <button onClick={() => { setSortOpen(true); setMenuOpen(false) }}><span>☰</span>书架排序</button>
                <button onClick={() => { void requestNotify(); setMenuOpen(false) }}><span>◔</span>{settings.updateNotify ? '关闭追更提醒' : '开启追更提醒'}</button>
              </div>
            </>
          )}
        </div>
      </div>
      <input ref={fileRef} type="file" accept=".txt,text/plain" hidden onChange={importLocal} />

      {books.length > 0 && (
        <div className="group-filter">
          {['全部', ...SHELF_GROUPS, '未分组'].map(g => (
            <button key={g} className={groupFilter === g ? 'on' : ''} onClick={() => setGroupFilter(g)}>{g}</button>
          ))}
        </div>
      )}

      {visibleBooks.length === 0 ? (
        <div className="empty">
          <div className="empty-icon">书</div>
          <p>书架还是空的</p>
          <span>去发现页搜索，或导入本地 TXT</span>
          <button className="btn primary" onClick={() => nav('/discover')}>去发现</button>
        </div>
      ) : (
        <div className={'shelf-grid' + (isList ? ' shelf-list' : '')} style={{ gridTemplateColumns: `repeat(${cols}, 1fr)` }}>
          {visibleBooks.map(b => (
            <div className={'shelf-card' + (isList ? ' list-card' : '')} key={b.url}>
              <div className="cover" onClick={() => openRead(b)}>
                <span className="cover-fallback">{b.name.slice(0, 1)}</span>
                <CoverImage url={b.coverUrl} name={b.name} />
                {b.progress > 0 && <i className="cover-progress">{b.progress.toFixed(1)}%</i>}
                {b.hasUpdate && <i className="cover-update" title="点击重新检测" onClick={e => { e.stopPropagation(); void checkUpdates(true, b.url) }}>⟳ 有更新</i>}
              </div>
              <div className="shelf-meta">
                <div className="shelf-name" title={b.name}>{b.name}</div>
                <div className="shelf-author">{b.author || '佚名'}</div>
                <div className="progress"><i style={{ width: (b.progress || 0) + '%' }} /></div>
                <div className="shelf-last">{b.lastReadName ? '读到：' + b.lastReadName : '尚未开始阅读'}</div>
              </div>
              <div className="shelf-actions">
                <button className="btn" onClick={() => openRead(b)}>
                  {b.lastReadUrl ? '继续阅读' : '开始阅读'}
                </button>
                <button className="btn ghost" onClick={() => setGroupTarget(b)}>{b.group || '分组'}</button>
                <button className="btn ghost danger" onClick={() => setBooks(removeFromShelf(b.url))}>移除</button>
              </div>
            </div>
          ))}
        </div>
      )}

      {sortOpen && (
        <div className="sheet-mask" onClick={() => setSortOpen(false)}>
          <div className="bottom-sheet" onClick={e => e.stopPropagation()}>
            <div className="sheet-title">书架排序</div>
            <button className={'sort-option' + (settings.sortBy === 'added' ? ' on' : '')} onClick={() => doSort('added')}>
              <span>◷</span><span>按添加时间</span>{settings.sortBy === 'added' && <i>✓</i>}
            </button>
            <button className={'sort-option' + (settings.sortBy === 'name' ? ' on' : '')} onClick={() => doSort('name')}>
              <span>Ａ</span><span>按书名排序</span>{settings.sortBy === 'name' && <i>✓</i>}
            </button>
            <button className="btn primary sheet-done" onClick={() => setSortOpen(false)}>取消</button>
          </div>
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
            <button className="btn primary sheet-done" onClick={() => setLayoutOpen(false)}>完成</button>
          </div>
        </div>
      )}

      {groupTarget && (
        <div className="sheet-mask" onClick={() => setGroupTarget(null)}>
          <div className="bottom-sheet" onClick={e => e.stopPropagation()}>
            <div className="sheet-title">「{groupTarget.name}」分组</div>
            {['', ...SHELF_GROUPS].map(g => (
              <button key={g || 'none'} className={'sort-option' + ((groupTarget.group || '') === g ? ' on' : '')} onClick={() => {
                setBooks(setBookGroup(groupTarget.url, g))
                setGroupTarget(null)
              }}>
                <span>◧</span><span>{g || '未分组'}</span>{((groupTarget.group || '') === g) && <i>✓</i>}
              </button>
            ))}
            <button className="btn primary sheet-done" onClick={() => setGroupTarget(null)}>取消</button>
          </div>
        </div>
      )}
    </section>
  )
}
