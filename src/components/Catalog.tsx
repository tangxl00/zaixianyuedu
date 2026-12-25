import {useEffect,useLayoutEffect,useState,useMemo,useRef} from 'react'
import {contentCache,type Chapter} from '../api'
import {library} from '../library'
import {idbGetKeys} from '../content-idb'

export function Catalog({chapters,idx,query,invert,book,jump}:{
  chapters:Chapter[];idx:number;query:string;invert:boolean;book:string;jump:(i:number)=>void
}){
  const rows=useMemo(()=>{
    const q=query.trim()
    const list=chapters.map((c,i)=>({c,i})).filter(({c,i})=>!q||(/^\d+$/.test(q)?i+1===Number(q):c.chapterName.includes(q)))
    return invert?list.reverse():list
  },[chapters,query,invert])
  const [offline,setOffline]=useState(new Set<string>())
  const [top,setTop]=useState(0)
  const ref=useRef<HTMLDivElement>(null)
  useEffect(()=>{
    let alive=true
    void Promise.all([library<Record<string,{completed:string[]}>>('downloads','get','index'),idbGetKeys()]).then(([map,keys])=>{
      if(alive)setOffline(new Set([...(map?.[book]?.completed||[]),...keys]))
    }).catch(()=>{})
    return ()=>{alive=false}
  },[book])
  useLayoutEffect(()=>{
    if(ref.current){ref.current.scrollTop=Math.max(0,rows.findIndex(r=>r.i===idx)*48-96);setTop(ref.current.scrollTop)}
  },[rows,idx])
  const first=Math.max(0,Math.floor(top/48)-6)
  return <div className="panel-toc virtual-toc" ref={ref} onScroll={e=>setTop(e.currentTarget.scrollTop)}>
    {!rows.length&&<p>没有匹配的章节</p>}
    <div style={{height:rows.length*48,position:'relative'}}>
      {rows.slice(first,first+32).map(({c,i},n)=><button key={i} style={{top:(first+n)*48}} className={i===idx?'on':i<idx?'past':''} onClick={()=>jump(i)}>
        <small>{i+1}</small><span>{c.chapterName}</span>
        {(book.startsWith('local://')||offline.has(c.chapterUrl))?<small>离线</small>:contentCache.has(c.chapterUrl)?<small>已载入</small>:null}
      </button>)}
    </div>
  </div>
}
