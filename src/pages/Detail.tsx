import BackButton from '../components/BackButton'
import { useEffect, useMemo, useState } from 'react'
import {Catalog} from '../components/Catalog'
import {status,timestamp} from '../discovery'
import {search,type SearchBook} from '../api'
import {useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { getBook, getToc, prefetchContent, type BookInfo, type Chapter } from '../api'
import { addToShelf, loadShelf, removeFromShelf, loadSettings, saveSettings } from '../store'
import { CoverImage } from '../components/CoverImage'

export default function Detail() {
  const [params] = useSearchParams()
  const url = params.get('url') || ''
  const sourceId = params.get('sourceId') || ''
  const options:SearchBook[]=useLocation().state?.options||[]
  const [tone,setTone]=useState('#22645420')
  const [other,setOther]=useState<SearchBook[]>([])
  const [book, setBook] = useState<BookInfo | null>(null)
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [query,setQuery]=useState('')
  const [tocError,setTocError]=useState('')
  const [retry,setRetry]=useState(0)
  const [error, setError] = useState('')
  const [inShelf, setInShelf] = useState(false)
  const [descOpen, setDescOpen] = useState(false)
  const [invert, setInvert] = useState(() => loadSettings().invertChapter)
  const nav = useNavigate()

  const savedChapter=loadShelf().find(b=>b.url===url)?.lastReadUrl

  function toggleInvert() {
    const next = !invert
    setInvert(next)
    const s = loadSettings()
    s.invertChapter = next
    saveSettings(s)
  }

  const tocUrl = useMemo(() => book?.tocUrl || url, [book, url])

  useEffect(() => {
    if (!url) return
    let alive = true
    setBook(null);setChapters([]);setOther([]);setQuery('');setTone('#22645420')
    setError('')
    setTocError('')
    setInShelf(loadShelf().some(x=>x.url===url))
    void getBook(url, sourceId).then(b=>{if(alive)setBook(b)})
      .catch(e=>{if(alive)setError(String(e))})
    void getToc(url,sourceId).then(t=>{
      if(!alive)return
      setChapters(t.chapters)
      if(!t.chapters.length)setTocError('没有找到章节')
    }).catch(e=>{if(alive)setTocError(String(e))})
    return ()=>{alive=false}
  }, [url,sourceId,retry])

  // 续读：若书架已有进度，优先跳到上次章节与页；否则从第一章开始。
  function startReading() {
    const saved = loadShelf().find(x => x.url === url)
    const chapterUrl = saved?.lastReadUrl && chapters.some(c => c.chapterUrl === saved.lastReadUrl)
      ? saved.lastReadUrl
      : (chapters[0]?.chapterUrl || tocUrl)
    const idx = chapters.findIndex(c => c.chapterUrl === chapterUrl)
    // 后台预取正文，阅读器打开时直接命中缓存，减少封面到正文的等待。
    prefetchContent(chapterUrl,sourceId)
    nav('/read?url=' + encodeURIComponent(chapterUrl) + '&book=' + encodeURIComponent(url)
      + '&name=' + encodeURIComponent(book?.name || '')
      + '&sourceId=' + encodeURIComponent(sourceId)
      + '&idx=' + idx + '&page=' + (saved?.lastPage || 0)
      + '&cover=' + encodeURIComponent(book?.coverUrl || ''))
  }

  function toggleShelf() {
    if (!book) return
    if (inShelf) setInShelf(removeFromShelf(url).some(x => x.url === url))
    else {
      addToShelf({ ...book, bookUrl: url, sourceId })
      setInShelf(true)
    }
  }

  const header = <div className="mobile-head">
    <div className="head-left"><BackButton /></div>
    <div className="head-title">书籍详情</div>
    <div className="head-right" />
  </div>
  if (error && !book) return <section className="page">{header}<div className="error">{error}<button className="btn" onClick={()=>setRetry(retry+1)}>重试</button></div></section>
  if (!book) return <section className="page">{header}<div className="loading">加载中…</div></section>

  return (
    <section className="page detail">
      {header}
      <div className="detail-head" style={{background:'linear-gradient(135deg,'+tone+',transparent)'}} onLoadCapture={e=>{
        const img=e.target
        if(!(img instanceof HTMLImageElement))return
        const canvas=document.createElement('canvas')
        const ctx=canvas.getContext('2d')
        if(ctx)try{
          ctx.drawImage(img,0,0,1,1)
          const [r,g,b]=ctx.getImageData(0,0,1,1).data
          setTone('rgba('+[r,g,b,.21].join(',')+')')
        }catch{setTone('hsl('+(book.name.charCodeAt(0)%360)+' 42% 64% / .2)')}
      }}>
        <div className="detail-cover">
          <CoverImage url={book.coverUrl} name={book.name} />
        </div>
        <div className="detail-info">
          <h1>{book.name}</h1>
          <div className="detail-meta">{book.author || '佚名'} · {book.kind || '小说'} · {book.wordCount || ''}</div>
          <div className="detail-meta">最新：{book.lastChapter || '—'}</div>
          <div className="detail-btns">
            <button disabled={!chapters.length} className="btn primary" onClick={startReading}>
              {loadShelf().find(x => x.url === url && x.lastReadUrl) ? '继续阅读' : '开始阅读'}
            </button>
            <button className={'btn ' + (inShelf ? '' : 'primary')} onClick={toggleShelf}>
              {inShelf ? '已在书架' : '加入书架'}
            </button>
          </div>
        </div>
      </div>
      <div className="detail-meta">{status(book)} · {chapters.length} 章 · {timestamp(book.updateTime)?new Date(timestamp(book.updateTime)).toLocaleDateString()+' 更新':'更新时间未知'}</div>
      <details><summary>{options.length||1} 个已知书源 · 切换</summary>
        <div className="mini-row">{options.map(x=><button key={x.bookUrl} disabled={x.bookUrl===url} onClick={()=>nav('/book?'+new URLSearchParams({url:x.bookUrl,sourceId:x.sourceId}),{state:{options},replace:true})}>{x.sourceName}</button>)}
          <button onClick={()=>nav('/search?key='+encodeURIComponent(book.name))}>查找其他书源</button></div>
      </details>
      {book.author&&<details onToggle={e=>{
        if(e.currentTarget.open)void search(book.author).then(list=>setOther(list.filter(x=>x.author===book.author&&x.name!==book.name).slice(0,8))).catch(()=>setOther([]))
      }}><summary>同作者作品</summary><div className="mini-row">{other.length?other.map(x=><button key={x.bookUrl} onClick={()=>nav('/book?'+new URLSearchParams({url:x.bookUrl,sourceId:x.sourceId}))}>{x.name}</button>):<button onClick={()=>nav('/search?key='+encodeURIComponent(book.author))}>搜索 {book.author}</button>}</div></details>}
      <div className="des-box">
        <div className={'des-text ' + (descOpen ? '' : 'clamp')}>{book.intro || '暂无简介'}</div>
        <button className="link" onClick={() => setDescOpen(!descOpen)}>{descOpen ? '收起' : '展开全部'}</button>
      </div>
      <div className="toc-head">
        <h2>目录</h2>
        <div className="toc-head-right">
          <span className="muted">共 {chapters.length} 章</span>
          <button className="toc-order-btn" onClick={toggleInvert}>{invert ? '倒序' : '正序'}</button>
        </div>
      </div>
      {tocError && <div className="error">{tocError} <button className="btn" onClick={()=>setRetry(retry+1)}>重试</button></div>}
      {!tocError && !chapters.length && <div className="loading">正在加载目录…</div>}
      <input type="search" className="r-input" placeholder="搜索章节名或序号" value={query} onChange={e=>{setQuery(e.target.value)}}/>
      <Catalog chapters={chapters} idx={chapters.findIndex(c=>c.chapterUrl===savedChapter)} book={url} invert={invert} query={query} jump={i=>{
        const c=chapters[i]
        prefetchContent(c.chapterUrl,sourceId)
        nav('/read?'+new URLSearchParams({url:c.chapterUrl,book:url,idx:String(i),sourceId,name:book.name,author:book.author||'',cover:book.coverUrl||''}))
      }}/>
    </section>
  )
}
