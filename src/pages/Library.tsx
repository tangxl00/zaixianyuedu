import BackButton from '../components/BackButton'
import { useState,useRef,useEffect } from 'react'
import { useLocation,useNavigate } from 'react-router-dom'
import { parseLocalChapters } from '../chapters'
import { library,readBody } from '../library'
import { exportFile, snapshot, restore } from '../backup'
import { loadShelf,loadNotes, type ShelfBook } from '../store'
import { getToc,getContentChain,type Chapter } from '../api'
import { checkReadingCache } from '../api'

type Entry = {name:string; url:string; completed:string[]; bytes:number}
const mb=(n:number)=>(n/1048576).toFixed(2)+' MB'
export default function Library() {
  const nav=useNavigate()
  const urls:string[]=useLocation().state?.urls||[]
  const [sizes,setSizes]=useState<Record<string,number>>({})
  const [books]=useState(loadShelf)
  const [entries,setEntries]=useState<Record<string,Entry>>({})
  const [cache,setCache]=useState(0)
  const [busy,setBusy]=useState('')
  const [msg,setMsg]=useState('')
  const [progress,setProgress]=useState(0)
  const [range,setRange]=useState(50)
  const [query,setQuery]=useState('')
  const [matches,setMatches]=useState<{name:string;url:string;text:string;book:ShelfBook;offset:number}[]>([])
  async function search(){
    const q=query.trim()
    if(!q)return
    const results:typeof matches=[]
    const push=(b:ShelfBook,c:Chapter,t:string)=>{
      const pos=t.indexOf(q)
      if(pos<0)return
      results.push({book:b,name:c.chapterName,url:c.chapterUrl,offset:pos,text:t.slice(Math.max(0,pos-12),pos+28)})
    }
    for (const b of books) {
      if(stop.current||results.length>=50)break
      if(b.local){
        const raw=await readBody(b)
        if(!raw?.includes(q))continue
        for(const c of parseLocalChapters(raw,b.url,b.titlePattern)){
          push(b,c,(c.content||'').split('\n').map(p=>p.trim()).join(''))
          if(results.length>=50)break
        }
      }else if(entries[b.url]){
        const toc=await library<{chapters:Chapter[]}>('downloads','get','toc:'+b.url)
        const downloaded=new Set(entries[b.url].completed)
        for(const c of toc?.chapters||[]){
          if(stop.current || results.length>=50)break
          if(!downloaded.has(c.chapterUrl))continue
          const d=await library<{content:string}>('downloads','get',c.chapterUrl)
          if(d?.content)push(b,c,new DOMParser().parseFromString(d.content,'text/html').body.textContent||'')
        }
      }
    }
    setMatches(results)
    setMsg('找到 '+results.length+' 个匹配章节，最多显示 50 条')
  }
  const [previous,setPrevious]=useState(false)
  const stop=useRef(false)
  const input=useRef<HTMLInputElement>(null)
  async function refresh(){
    const meta=await library<Record<string,Entry>>('downloads','get','index')
    setEntries(meta||{})
    setCache((await checkReadingCache()).bytes)
    const map:Record<string,number>={}
    for(const b of books)if(b.local)map[b.url]=new Blob([await readBody(b)||'']).size
    setSizes(map)
    setPrevious((await library<string[]>('backup','getAllKeys')).includes('before'))
  }
  useEffect(()=>{void refresh().catch(e=>setMsg(String(e)));return()=>{stop.current=true}},[])
  async function run(job:()=>Promise<unknown>,label='操作中'){
    setBusy(label);setMsg('');stop.current=false;setProgress(0)
    try{await job();await refresh()}catch(e){setMsg(String(e))}finally{setBusy('')}
  }
  async function download(b:ShelfBook) {
    const toc=await getToc(b.url,b.sourceId)
    if(!toc.chapters.length)throw new Error('未取得目录')
    await library('downloads','put','toc:'+b.url,toc)
    const start=range===0?0:Math.max(0,toc.chapters.findIndex(c=>c.chapterUrl===b.lastReadUrl))
    const list=toc.chapters.slice(start,range?start+range:undefined)
    const index=await library<Record<string,Entry>>('downloads','get','index')||{}
    const item=index[b.url] || {name:b.name,url:b.url,completed:[],bytes:0}
    const saved=new Set(item.completed)
    let failed=0
    for (const [i,c] of list.entries()) {
      if(stop.current) break
      if(!saved.has(c.chapterUrl)) {
        try {
          const part=await getContentChain(c.chapterUrl,b.sourceId)
          await library('downloads','put',c.chapterUrl,part)
          saved.add(c.chapterUrl)
          item.completed=Array.from(saved)
          item.bytes+=new Blob([part.content]).size
          await library('downloads','put','index',{...index,[b.url]:item})
        } catch(e) {failed++; if(failed>=3)break}
      }
      setProgress((i+1)/list.length)
    }
    setMsg((stop.current?'已暂停':'本次下载结束')+'，已保存 '+item.completed.length+' 章。'+(failed?'有 '+failed+' 章失败，请重试。':''))
    return failed
  }
  async function erase(item:Entry){
    if(!confirm('移除《'+item.name+'》已下载的章节？保留书架和阅读进度。'))return
    const next={...entries}
    delete next[item.url]
    const retained=new Set(Object.values(next).flatMap(e=>e.completed))
    for(const key of item.completed)if(!retained.has(key))await library('downloads','delete',key)
    await library('downloads','delete','toc:'+item.url)
    await library('downloads','put','index',next)
    setMsg('已移除下载')
  }
  async function backup(old=false){
    const data=old?await library<Awaited<ReturnType<typeof snapshot>>>('backup','get','before'):await snapshot()
    if (!data) throw new Error('未找到合并前备份')
    if (data.missing?.length && !confirm('有 '+data.missing.length+' 本本地书缺少原文，只能备份书目和进度。继续导出？')) return
    await exportFile(new File([JSON.stringify(data)],'读书备份-'+new Date().toISOString().slice(0,10)+'.json',{type:'application/json'}))
    setMsg('请确认文件已保存到设备')
  }
  return <section className="page">
    <div className="mobile-head"><div className="head-left"><BackButton /></div><div className="head-title">离线与备份</div><div/></div>
    {msg && <div className="storage-card" role="status">{msg}</div>}
    <div className="storage-card">
      <h3>搜索本地与离线正文</h3>
      <input className="r-input" value={query} onChange={e=>setQuery(e.target.value)} placeholder="输入原文关键词"/>
      <button className="btn" disabled={!!busy||!query.trim()} onClick={()=>run(search)}>全文搜索</button>
      {matches.map(m=><div className="mini-row" key={m.url}><button onClick={()=>nav('/read?'+new URLSearchParams({book:m.book.url,url:m.url,name:m.book.name,sourceId:m.book.sourceId||'',offset:String(m.offset),ratio:'0'}))}>
        {m.book.name} · {m.name}<p>{m.text}</p></button></div>)}
    </div>
    <div className="storage-card">
      <h3>本地备份</h3><p>包含书架、阅读进度、笔记、书签、统计、设置和本地原文。包括自定义书源及听书偏好，可能含私人配置。下载、字体文件与同步码不包含在内，请妥善保管。</p>
      <button disabled={!!busy} className="btn primary" onClick={()=>run(()=>backup())}>导出备份</button>
      <button disabled={!!busy} className="btn" onClick={()=>input.current?.click()}>恢复备份</button>
      {previous && <button disabled={!!busy} className="btn" onClick={()=>run(()=>backup(true))}>导出合并前备份</button>}
      <input ref={input} type="file" hidden accept=".json" onChange={e=>{
        const f=e.target.files?.[0];e.target.value=''
        if(f)void run(async()=>{if(await restore(JSON.parse(await f.text())))location.reload()})
      }}/>
      <button className="btn" disabled={!!busy} onClick={()=>run(async()=>{
        const text=loadNotes().map(n=>'## '+n.bookName+' · '+n.chapterName+'\n\n> '+n.text+'\n\n'+n.comment).join('\n\n')
        if(!text)throw new Error('还没有笔记或书签')
        await exportFile(new File([text],'读书笔记.md',{type:'text/markdown'}))
      })}>导出笔记</button>
    </div>
    <div className="storage-card">
      <h3>存储管理</h3>
      <p>本地正文 {mb(Object.values(sizes).reduce((n,v)=>n+v,0))} · 笔记 {mb(new Blob([JSON.stringify(loadNotes())]).size)}</p>
      <details><summary>查看本地书籍</summary>{books.filter(b=>b.local).map(b=><p key={b.url}>{b.name} · {mb(sizes[b.url]||0)}</p>)}</details>
      <h3>离线阅读</h3>
      <p>已下载 {mb(Object.values(entries).reduce((n,e)=>n+e.bytes,0))}　·　临时缓存 {mb(cache)}</p>
      <p>仅下载获准离线阅读的内容。请保持本页打开，暂停后再下载会跳过已保存章节。</p>
      <select aria-label="下载范围" disabled={!!busy} value={range} onChange={e=>setRange(Number(e.target.value))}>
        <option value={1}>当前章</option><option value={50}>从当前章起 50 章</option><option value={100}>从当前章起 100 章</option><option value={0}>整本</option>
      </select>
      {urls.length>0&&<button className="btn primary" disabled={!!busy} onClick={()=>run(async()=>{
          let failed=0
          for(const b of books.filter(b=>!b.local&&urls.includes(b.url))){
            if(stop.current)break
            setBusy(b.name)
            try{if(await download(b))failed++}catch{failed++}
          }
          if(failed)setMsg(failed+' 本未能下载，可重新尝试')
        },'批量下载')}>下载所选书籍</button>}
      {busy && busy!=='操作中' && <div>{busy}<progress value={progress} max={1}/><button className="btn" onClick={()=>{stop.current=true}}>暂停下载</button></div>}
      {!books.some(b=>!b.local) && <p>网络书籍加入书架后可在这里下载。</p>}
      {books.filter(b=>!b.local).map(b=><div className="mini-row" key={b.url}>{b.name}<button disabled={!!busy} onClick={()=>run(()=>download(b),b.name)}>下载</button></div>)}
      {Object.values(entries).map(item=><div key={item.url} className="mini-row">{item.name} · {item.completed.length}章 · {mb(item.bytes)}<button disabled={!!busy} onClick={()=>run(()=>erase(item))}>移除下载</button></div>)}
    </div>
  </section>
}
