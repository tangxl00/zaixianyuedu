import {blocked,visible,status,timestamp} from '../discovery'
import {useMemo,useState,useEffect} from 'react'
import {useNavigate} from 'react-router-dom'
import {CoverImage} from './CoverImage'
import DiscoverBook from './DiscoverBook'
import type {SearchBook,SourceSearchState} from '../api'

export default function Results({books,filter,select,loading,error,states,retry,grid=false}:{
  grid?:boolean
  books:SearchBook[];filter:string;select:(value:string)=>void
  loading:boolean;error:string;states:SourceSearchState[];retry:()=>void
}){
  const nav=useNavigate()
  const [hide,setHide]=useState(blocked)
  const [state,setState]=useState('')
  useEffect(()=>{
    const key='results-scroll:'+location.hash
    const pos=sessionStorage.getItem(key)
    if(pos&&!loading&&books.length)requestAnimationFrame(()=>{scrollTo(0,Number(pos));sessionStorage.removeItem(key)})
  },[loading,books.length])
  function block(key:string){
    const next=key?[...hide,key]:[]
    localStorage.setItem('zyyue.blocked',JSON.stringify(next));setHide(next)
  }
  const [sort,setSort]=useState('综合')
  const [open,setOpen]=useState('')
  const [kind,setKind]=useState('')
  const [limit,setLimit]=useState(0)
  const {sources,grouped,kinds}=useMemo(()=>{
    const sources=new Map<string,string>(), kinds=new Set<string>()
    const grouped=new Map<string,SearchBook[]>()
    for(const b of books){
      if(!visible(b,hide)||state&&state!==status(b))continue
      sources.set(b.sourceId,b.sourceName || b.sourceId)
      if(b.kind)kinds.add(b.kind)
      if(filter!=='all' && b.sourceId!==filter || kind && kind!==b.kind)continue
      const author=b.author?.trim()
      const key=author && author!=='佚名' && author!=='未知' ?
        [b.name,author].map(s=>s.normalize('NFKC').replace(/\s+/g,'').toLowerCase()).join('|') : b.bookUrl
      const records=grouped.get(key)||[]
      records.push(b)
      grouped.set(key,records)
    }
    return {sources,grouped,kinds}
  },[books,filter,kind,hide,state])
  const words=(b:SearchBook)=>{const n=(b.wordCount||'').replace(/,/g,'');return (parseFloat(n)||0)*(n.includes('万')?10000:1)}
  const rows=[...grouped].filter(([,list])=>!limit || list.some(b=>words(b)>=limit))
  if(sort==='更新时间')rows.sort((a,b)=>timestamp(b[1][0].updateTime)-timestamp(a[1][0].updateTime))
  if(sort==='字数')rows.sort((a,b)=>words(b[1][0])-words(a[1][0]))
  if(sort==='书源数')rows.sort((a,b)=>b[1].length-a[1].length)
  const go=(b:SearchBook)=>{
    sessionStorage.setItem('results-scroll:'+location.hash,String(scrollY))
    nav('/book?'+new URLSearchParams({url:b.bookUrl,sourceId:b.sourceId,name:b.name,author:b.author||'',cover:b.coverUrl||''}),{state:{options:books.filter(x=>x.name===b.name&&x.author===b.author)}})
  }
  return <div className="search-results-layout">
    <div className="source-rail">
      <button className={filter==='all'?'on':''} onClick={()=>select('all')}>全部</button>
      {[...sources].map(([id,name])=><button key={id} className={filter===id?'on':''} onClick={()=>select(id)}>{name}</button>)}
    </div>
    <div className="mini-row results-controls">
      <select aria-label="排序" value={sort} onChange={e=>setSort(e.target.value)}><option>综合</option><option>更新时间</option><option>字数</option><option>书源数</option></select>
      <select aria-label="类别" value={kind} onChange={e=>setKind(e.target.value)}><option value="">全部分类</option>{[...kinds].map(k=><option key={k}>{k}</option>)}</select>
      <select aria-label="字数" value={limit} onChange={e=>setLimit(Number(e.target.value))}><option value={0}>不限字数</option><option value={500000}>50 万以上</option><option value={1000000}>100 万以上</option></select>
    </div>
    <div className="mini-row">{['','连载','完结'].map(x=><button className={state===x?'on':''} key={x} onClick={()=>setState(x)}>{x||'全部状态'}</button>)}{hide.length>0&&<button onClick={()=>block('')}>恢复屏蔽</button>}</div>
    {loading&&<div className="loading">正在查询书源…</div>}
    <div className="muted">共 {rows.length} 本　{states.length>0 && '书源成功 '+states.filter(s=>s.status==='ok').length+' · 搜索中 '+states.filter(s=>s.status==='pending').length+' · 失败 '+states.filter(s=>s.status==='fail').length}</div>
    {!loading && !rows.length && !error && <div className="empty small"><p>没有找到符合条件的书籍</p><button className="btn" onClick={retry}>重新搜索</button> <button className="btn" onClick={()=>nav('/sources')}>检查书源</button></div>}
    <div className={grid?'discover-grid':'book-list'}>{rows.map(([key,list])=>{
      const b=list[0]
      if(grid)return <DiscoverBook key={key} book={b} sources={list} onOpen={go} onBlock={block}/>
      return <div key={key}>
        <div className="book-row" role="button" tabIndex={0} onClick={()=>go(b)} onKeyDown={e=>{if(e.key==='Enter')go(b)}}>
          <div className="row-cover"><CoverImage name={b.name} url={b.coverUrl}/></div>
          <div className="row-info"><div className="row-title">{b.name}</div>
          <div className="row-sub">{[b.author||'佚名',b.kind,b.wordCount,status(b),b.updateTime].filter(Boolean).join(' · ')}</div>
          <div className="row-last">{b.lastChapter}</div>
          {list.length>1?<button className="link" onClick={e=>{e.stopPropagation();setOpen(open===key?'':key)}}>{list.length} 个书源 · 选择来源</button>:<div className="row-source">{b.sourceName}</div>}</div>
        </div>
        <details className="hide-options"><summary>不感兴趣</summary>
          <button onClick={()=>block('书名 '+b.name)}>屏蔽此书</button>{b.author&&<button onClick={()=>block('作者 '+b.author)}>屏蔽作者</button>}
        </details>
        {open===key && <div className="mini-row">{list.map(row=><button key={row.bookUrl} onClick={()=>go(row)}>{row.sourceName}</button>)}</div>}
      </div>
    })}</div>
  </div>
}
