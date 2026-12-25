import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { importBook } from '../library'
import { Icon } from '../components/Icon'
import { clearBookUpdate, loadShelf, loadSettings, markBookUpdate, markChapterBaseline, removeFromShelf, saveShelf, saveSettings, setBookGroup, SHELF_GROUPS, type ShelfBook, type Settings } from '../store'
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
  const [query,setQuery] = useState('')
  const [search,setSearch] = useState(false)
  const [undo,setUndo] = useState<ShelfBook[]>([])
  const [notice,setNotice] = useState('')
  const [manage,setManage] = useState(false)
  const [selected,setSelected] = useState<string[]>([])
  const press = useRef<number>()
  const drag=useRef('')
  function reorder(target:string){
    const urls=visibleBooks.map(b=>b.url)
    const src=urls.indexOf(drag.current),dest=urls.indexOf(target)
    drag.current=''
    if(src<0||dest<0||src===dest)return
    urls.splice(dest,0,...urls.splice(src,1))
    change(loadShelf().map(b=>urls.includes(b.url)?{...b,order:urls.indexOf(b.url)}:b))
    doSort('manual')
  }
  function downloads(urls:string[]){
    nav('/library',{state:{urls}})
    setGroupTarget(null)
  }
  const held = useRef(false)
  const start = useRef(0)
  function change(list: ShelfBook[]) { saveShelf(list); setBooks(list) }
  function remove(urls:string[]) {
    const list = loadShelf()
    setUndo(list.filter(b=>urls.includes(b.url)))
    change(list.filter(b=>!urls.includes(b.url)))
    setSelected([]); setManage(false); setGroupTarget(null)
  }
  function update(url:string, values:Partial<ShelfBook>) {
    change(loadShelf().map(b=>b.url===url ? {...b,...values} : b))
    setGroupTarget(null)
  }
  useEffect(()=>{
    const timer = setTimeout(()=>{setUndo(prev=>prev.length?[]:prev);setNotice('')}, 6500)
    return ()=>clearTimeout(timer)
  },[undo.length,notice])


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
    const check = async (b:ShelfBook) => {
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
    }
    for(let i=0;i<candidates.length;i+=3) await Promise.allSettled(candidates.slice(i,i+3).map(check))
    setChecking(false)
  }

  useEffect(() => {
    const list = loadShelf()
    setBooks(list)
    const background = () => {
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
    }
    const timer = window.setTimeout(background, document.querySelector('.splash') ? 3800 : 400)
    const ready = () => { clearTimeout(timer); background() }
    window.addEventListener('reader-ready',ready,{once:true})
    return () => {clearTimeout(timer); window.removeEventListener('reader-ready',ready)}
  }, [])

  function patch(p: Partial<Settings>) {
    const next = { ...settings, ...p }
    setSettings(next)
    saveSettings(next)
    window.dispatchEvent(new Event('zyyue-settings'))
  }

  function doSort(mode: Settings['sortBy']) {
    patch({ sortBy: mode })
    setSortOpen(false)
  }

  async function importLocal(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || [])
    e.target.value = ''
    if (!files.length) return
    setMenuOpen(false)
    setNotice('正在导入…')
    const failed:string[] = []
    for (const file of files) {
      try { await importBook(file,settings.txtTitle) }
      catch(e) { failed.push(file.name+' '+String(e)) }
    }
    setBooks(loadShelf())
    setNotice('已导入 '+(files.length-failed.length)+' 本'+(failed.length?'，失败 '+failed.length+' 本。'+failed[0]:''))
  }

  const isList = settings.shelfMode === 'list'
  const cols = isList ? 1 : settings.columns
  const groups = [...new Set<string>([...SHELF_GROUPS,...books.map(b=>b.group || '未分组'),'未分组'])]
  const recent = books.filter(b=>b.lastReadUrl).sort((a,b)=>(b.lastReadAt||0)-(a.lastReadAt||0))[0]
  const hero = !manage && !search && groupFilter==='全部' && books.length>1 ? recent : null
  const visibleBooks = books.filter(b=> (!hero || b.url!==hero.url) &&
    (groupFilter==='全部'||(b.group||'未分组')===groupFilter) &&
    (!query || (b.name+b.author).toLowerCase().includes(query.trim().toLowerCase())))
    .sort((a,b)=>Number(!!b.pinned)-Number(!!a.pinned)||(
      settings.sortBy==='manual'?(a.order??1e8)-(b.order??1e8):settings.sortBy==='name'?a.name.localeCompare(b.name,'zh-CN'):
      settings.sortBy==='added'?b.addedAt-a.addedAt:
      settings.sortBy==='updated'?Number(!!b.hasUpdate)-Number(!!a.hasUpdate)||(b.updatedAt||0)-(a.updatedAt||0):
      (b.lastReadAt||0)-(a.lastReadAt||0)||b.addedAt-a.addedAt))
  const gestures = (b:ShelfBook) => ({
    onPointerDown: () => {
      held.current=false
      clearTimeout(press.current)
      if(manage)return
      press.current=window.setTimeout(()=>{held.current=true;setGroupTarget(b)},500)
    },
    onPointerUp:()=>clearTimeout(press.current),
    onPointerCancel:()=>clearTimeout(press.current),
    onPointerMove:(e:React.PointerEvent)=>{if(Math.abs(e.movementY)>5)clearTimeout(press.current)},
    onContextMenu:(e:React.MouseEvent)=>{e.preventDefault(); held.current=true;setGroupTarget(b)},
    onClick:()=> {
      if (held.current) {held.current=false;return}
      if (manage) setSelected(v=>v.includes(b.url)?v.filter(id=>id!==b.url):[...v,b.url])
      else openRead(b)
    }
  })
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
      <header className="shelf-head">
        <h1>书架</h1>
        <div>
          <button className="icon-btn" aria-label="搜索书架" onClick={()=>{setSearch(!search);setQuery('')}}><Icon name="search"/></button>
          <button className="icon-btn" aria-label="导入本地书籍" onClick={()=>fileRef.current?.click()}><Icon name="plus"/></button>
          <button className="icon-btn" aria-label="更多" onClick={()=>setMenuOpen(!menuOpen)}><Icon name="more"/></button>
        </div>
      </header>
      {menuOpen && <><div className="menu-mask" onClick={()=>setMenuOpen(false)}/><div className="pop-menu shelf-pop">
        <button onClick={()=>{setManage(!manage);setSelected([]);setMenuOpen(false)}}>{manage?'退出管理':'批量管理'}</button>
        <button onClick={()=>{setLayoutOpen(true);setMenuOpen(false)}}>书架布局</button>
        <button onClick={()=>{setSortOpen(true);setMenuOpen(false)}}>书架排序</button>
        <button onClick={()=>{void checkUpdates(true);setMenuOpen(false)}}>检查更新</button>
        <button onClick={()=>{void requestNotify();setMenuOpen(false)}}>{settings.updateNotify?'关闭':'开启'}追更提醒</button>
        <button onClick={()=>{const txt=prompt('TXT 章节前缀，# 代表编号，如「卷#」。留空自动识别',settings.txtTitle);if(txt!==null)patch({txtTitle:txt.trim().slice(0,60)});setMenuOpen(false)}}>TXT 分章规则</button>
        <button onClick={()=>nav('/library')}>离线与备份</button>
      </div></>}
      <input ref={fileRef} type="file" accept=".txt,.epub,text/plain,application/epub+zip" multiple hidden onChange={importLocal}/>
      {search && <input autoFocus className="r-input" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索书架中的书名或作者"/>}
      {checking && <div className="muted">正在检查更新…</div>}
      {hero && <div className="recent-book">
        <button {...gestures(hero)} className="recent-body">
          <span className="book-cover"><CoverImage name={hero.name} url={hero.coverUrl}/></span>
          <span className="recent-meta"><small>最近阅读　·　{Math.round(hero.progress)}%</small><strong>{hero.name}</strong><span>{hero.lastReadName || '上次阅读位置'}</span><b>继续阅读 <Icon name="right"/></b></span>
        </button>
        <button aria-label="管理最近阅读" className="icon-btn" onClick={()=>setGroupTarget(hero)}><Icon name="more"/></button>
      </div>}
      {books.length>0 && <div className="group-filter">
        {['全部',...groups].map(g=><button className={groupFilter===g?'on':''} key={g} onClick={()=>setGroupFilter(g)}>{g}</button>)}
      </div>}
      {manage && <div className="mini-row"><button onClick={()=>setSelected(visibleBooks.map(b=>b.url))}>全选</button>
        <button disabled={!selected.length} onClick={()=>{
          const group=prompt('输入目标分组')
          if(group?.trim() && group!=='全部') {change(loadShelf().map(b=>selected.includes(b.url)?{...b,group:group.trim()}:b)); setSelected([])}
        }}>分组</button>
        <button disabled={!selected.length} onClick={()=>{change(loadShelf().map(b=>selected.includes(b.url)?{...b,finished:true,progress:100}:b));setSelected([])}}>标为已读</button>
        <button disabled={!books.some(b=>selected.includes(b.url)&&!b.local)} onClick={()=>downloads(selected)}>下载</button>
        <button disabled={!selected.length} onClick={()=>remove(selected)}>移除 {selected.length}</button>
        <button onClick={()=>{setManage(false);setSelected([])}}>完成</button></div>}
      {!visibleBooks.length ? <div className="empty">
        <Icon name="shelf"/><p>{books.length?'没有符合条件的书籍':'书架还是空的'}</p>
        <button className="btn primary" onClick={()=>nav('/discover')}>去发现</button>{' '}
        <button className="btn" onClick={()=>fileRef.current?.click()}>导入 TXT / EPUB</button>
      </div> : <div className={'bookshelf cols-'+cols} style={{gridTemplateColumns:'repeat('+cols+', minmax(0,1fr))'}}
        onTouchStart={e=>{start.current=scrollY===0?e.touches[0].clientY:-1}}
        onTouchEnd={e=>{if(start.current>=0 && e.changedTouches[0].clientY-start.current>95 && !checking)void checkUpdates(true)}}>
        {visibleBooks.map(b=><div className={'book-cell'+(selected.includes(b.url)?' picked':'')} key={b.url} data-book={b.url}>
          {manage&&<button className="move-book" aria-label="拖动排序" style={{touchAction:'none'}} onPointerDown={e=>{drag.current=b.url;e.currentTarget.setPointerCapture(e.pointerId)}} onPointerUp={e=>reorder(document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-book]')?.getAttribute('data-book')||'')}><Icon name="toc"/></button>}
          <button className="book-open" {...gestures(b)}>
            <span className="book-cover"><CoverImage name={b.name} url={b.coverUrl}/>{b.hasUpdate && <i/>}</span>
            <span className="book-info"><strong>{b.name}</strong>{isList && <span>{b.author} · {b.lastReadName || '尚未开始'}</span>}
            <small>{b.pinned?'置顶 · ':''}{b.finished?'已读完':b.lastReadUrl?'已读 '+Math.round(b.progress)+'%':'未读'}</small></span>
          </button>
          {!manage && <button className="book-opt" aria-label={'管理'+b.name} onClick={()=>setGroupTarget(b)}><Icon name="more"/></button>}
        </div>)}
      </div>}
      {(notice || undo.length>0) && <div className="app-notice" role="status">{notice||'已移除 '+undo.length+' 本'}
        {undo.length>0 && <button onClick={()=>{const now=loadShelf();change([...undo.filter(b=>!now.some(n=>n.url===b.url)),...now]);setUndo([])}}>撤销</button>}
      </div>}

      {sortOpen && (
        <div className="sheet-mask" onClick={() => setSortOpen(false)}>
          <div className="bottom-sheet" onClick={e => e.stopPropagation()}>
            <div className="sheet-title">书架排序</div>
            <button className="sort-option" onClick={()=>doSort('recent')}>最近阅读 {settings.sortBy==='recent'?<Icon name="check"/>:''}</button>
            <button className="sort-option" onClick={()=>doSort('updated')}>按更新时间 {settings.sortBy==='updated'?<Icon name="check"/>:''}</button>
            <button className={'sort-option' + (settings.sortBy === 'added' ? ' on' : '')} onClick={() => doSort('added')}>
              <Icon name="clock"/><span>按添加时间</span>{settings.sortBy === 'added' && <i><Icon name="check"/></i>}
            </button>
            <button className={'sort-option' + (settings.sortBy === 'name' ? ' on' : '')} onClick={() => doSort('name')}>
              <Icon name="settings"/><span>按书名排序</span>{settings.sortBy === 'name' && <i><Icon name="check"/></i>}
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
            <div className="mini-row">{[2,3,4].map(n=><button key={n} className={cols===n?'on':''} onClick={()=>patch({columns:n,shelfMode:'grid'})}>{n} 列</button>)}</div>
            <button className="btn primary sheet-done" onClick={() => setLayoutOpen(false)}>完成</button>
          </div>
        </div>
      )}

      {groupTarget && (
        <div className="sheet-mask" onClick={() => setGroupTarget(null)}>
          <div className="bottom-sheet" onClick={e => e.stopPropagation()}>
            <div className="sheet-title">{groupTarget.name}</div>
            <div className="mini-row">
              <button onClick={()=>update(groupTarget.url,{pinned:!groupTarget.pinned})}>{groupTarget.pinned?'取消置顶':'置顶'}</button>
              <button onClick={()=>{const name=prompt('修改书名',groupTarget.name);if(name?.trim())update(groupTarget.url,{name:name.trim()})}}>改名</button>
              <button onClick={()=>{const author=prompt('作者',groupTarget.author);if(author!==null)update(groupTarget.url,{author:author.trim()})}}>作者</button>
              <button onClick={()=>{const url=prompt('封面图片网址，留空使用自动封面',groupTarget.coverUrl);if(url!==null){if(url&&!/^https?:\/\//i.test(url))return alert('请输入图片网址');update(groupTarget.url,{coverUrl:url})}}}>封面</button>
              {!groupTarget.local&&<button onClick={()=>downloads([groupTarget.url])}>缓存</button>}
              {!groupTarget.local && <button onClick={()=>nav('/book?'+new URLSearchParams({url:groupTarget.url,sourceId:groupTarget.sourceId||''}))}>详情</button>}
              <button onClick={()=>remove([groupTarget.url])}>移除</button>
            </div>
            <button className="sort-option" onClick={()=>{const g=prompt('新分组名称')?.trim();if(g && g!=='全部')update(groupTarget.url,{group:g})}}><Icon name="plus"/> 自定义分组</button>
            {['', ...groups.filter(g=>g!=='未分组')].map(g => (
              <button key={g || 'none'} className={'sort-option' + ((groupTarget.group || '') === g ? ' on' : '')} onClick={() => {
                setBooks(setBookGroup(groupTarget.url, g))
                setGroupTarget(null)
              }}>
                <Icon name="shelf"/><span>{g || '未分组'}</span>{((groupTarget.group || '') === g) && <i><Icon name="check"/></i>}
              </button>
            ))}
            <button className="btn primary sheet-done" onClick={() => setGroupTarget(null)}>取消</button>
          </div>
        </div>
      )}
    </section>
  )
}
