import { readerStorage as localStorage } from './account/storage'
import type {BookMeta,SearchBook} from './api'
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
export const recommendations = ['热门', '新书', '完结'] as const
export function rank(books: SearchBook[], mode: typeof recommendations[number], muted: string[]) {
  const list = books.filter(b => visible(b, muted))
  if (mode === '完结') return list.filter(b => status(b) === '完结')
  if (mode === '新书') return list.filter(b => timestamp(b.published) > 0)
    .sort((a,b) => timestamp(b.published) - timestamp(a.published))
  // 没有热度信息时保持书源原始顺序。
  return list.sort((a,b) => (parseFloat(b.popularity || '') || 0) - (parseFloat(a.popularity || '') || 0))
}
