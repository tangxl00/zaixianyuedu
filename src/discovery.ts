import type {BookMeta,SearchBook} from './api'
import {loadReadHistory,loadShelf} from './store'
export function timestamp(s=''){
  if(/^\d{10,13}$/.test(s))return Number(s)*(s.length===10?1000:1)
  return Date.parse(s.replace(/[年月]/g,'-').replace('日',''))||0
}
export function status(b:BookMeta&{name:string;kind:string;intro:string;lastChapter:string}){
  const info=[b.status,b.kind,b.lastChapter,b.name,(b.intro||'').slice(0,80)].join(' ')
  return /连载|連載|未完结/.test(info)?'连载':/已完|完[结結本]|大结局|全文完/.test(info)?'完结':'状态未知'
}
export const blocked=():string[]=>JSON.parse(localStorage.getItem('zyyue.blocked')||'[]')
export const visible=(b:SearchBook,list:string[])=>!list.includes('书名 '+b.name)&&!list.includes('作者 '+b.author)
export function rank(books:SearchBook[],mode:string){
  const shelf=loadShelf().filter(b=>b.lastReadUrl)
  const history=loadReadHistory().map(r=>r.bookName)
  const authors=new Set(shelf.map(b=>b.author).filter(Boolean))
  const score=(b:SearchBook)=>Number(authors.has(b.author))*10+history.filter(n=>n&&Array.from(n).some(c=>b.name.includes(c)&&!('的了一之'.includes(c)))).length
  const muted=blocked()
  const list=books.filter(b=>visible(b,muted))
  if(mode==='完结专区')return list.filter(b=>status(b)==='完结')
  if(mode==='新书榜')return list.filter(b=>timestamp(b.published)>0).sort((a,b)=>timestamp(b.published)-timestamp(a.published))
  if(mode==='最近更新')return list.filter(b=>timestamp(b.updateTime)>0).sort((a,b)=>timestamp(b.updateTime)-timestamp(a.updateTime))
  if(mode==='热门榜')return list.sort((a,b)=>parseFloat(b.popularity||'0')-parseFloat(a.popularity||'0'))
  if(mode==='猜你喜欢')return list.filter(b=>!history.includes(b.name)&&score(b)>0).sort((a,b)=>score(b)-score(a))
  return list
}
