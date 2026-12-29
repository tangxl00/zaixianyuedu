import { readerStorage as localStorage } from '../account/storage'
import { useEffect, useState } from 'react'
import { library } from '../library'
import { defaultSettings, type Settings } from '../store'
import {toSimplified,toTraditional} from '../booksource/zh'

type Props={s:Settings;patch:(change:Partial<Settings>)=>void}
export function replaceText(text:string,rules:string) {
  const max=text.length*3+256
  for(const line of rules.split('\n').slice(0,100)){
    const cut=line.indexOf('=')
    if(cut<=0)continue
    const next=text.split(line.slice(0,cut)).join(line.slice(cut+1,cut+101))
    if(next.length<=max)text=next
  }
  return text
}
export function formatBody(html:string,s:Settings) {
  const root=new DOMParser().parseFromString(html,'text/html').body
  for(const p of root.querySelectorAll('p')){
    const text=(p.textContent||'').trim().replace(/[ \t\u3000\u00a0]{2,}/g,' ')
    const converted=s.scriptMode==='traditional'?toTraditional(text):s.scriptMode==='simple'?toSimplified(text):text
    const out=replaceText(converted,s.replaceRules)
    if(!out.trim())p.remove()
    else if(p.textContent!==out)p.textContent=out
  }
  return root.innerHTML
}
export function useFont(name:string){
  const [active,set]=useState('')
  useEffect(()=>{
    let face:FontFace|undefined,live=true
    set('')
    if(name)void library<ArrayBuffer>('books','get','font:'+name).then(async data=>{
      if(!data)return
      face=await new FontFace('UserBookFont',data).load()
      if(live){document.fonts.add(face);set('UserBookFont')}
    }).catch(()=>{})
    return ()=>{live=false;if(face)document.fonts.delete(face)}
  },[name])
  return active
}
const layoutKeys=['padX','padRight','titleGap','fontSize','lineHeight','letterSpacing','titleSize','titleBold','padTop','paraGap','textAlign','showTitle','fontName','fontWeight','color','paper','customFont','firstLineIndent','theme'] as const
export function LayoutExtras({s,patch}:Props){
  const [saved,setSaved]=useState<Record<string,Partial<Settings>>>(()=>JSON.parse(localStorage.getItem('zyyue.layouts')||'{}'))
  return <details className="advanced"><summary>个人方案、字体与正文净化</summary>
    <div className="mini-row"><button onClick={()=>{
      const name=prompt('方案名称')?.trim()
      if(!name)return
      const next={...saved,[name]:Object.fromEntries(layoutKeys.map(k=>[k,s[k]]))}
      localStorage.setItem('zyyue.layouts',JSON.stringify(next));setSaved(next)
    }}>保存为方案</button>{Object.keys(saved).map(k=><button key={k} onClick={()=>patch(saved[k])}>{k}</button>)}</div>
    <label>右边距 {s.padRight<0?'跟随左侧':s.padRight+'px'}<input type="range" min={-1} max={50} value={s.padRight} onChange={e=>patch({padRight:+e.target.value})}/></label>
    <label>标题下方 {s.titleGap}px<input type="range" min={0} max={54} value={s.titleGap} onChange={e=>patch({titleGap:+e.target.value})}/></label>
    <div className="mini-row"><label>纸张<input type="color" value={s.paper||'#f7f1df'} onChange={e=>patch({paper:e.target.value})}/></label>
    <label>文字<input type="color" value={s.color||'#34322e'} onChange={e=>patch({color:e.target.value})}/></label>
    <button onClick={()=>patch({paper:'',color:'',customFont:''})}>还原配色和字体</button></div>
    <label>导入字体 {s.customFont.split('/').pop()}<input type="file" accept=".otf,.ttf,.woff,.woff2" onChange={async e=>{
      const f=e.target.files?.[0];if(!f)return
      try{
        const buf=await f.arrayBuffer()
        await new FontFace('PreviewFont',buf).load()
        const name=Date.now()+'/'+f.name
        await library('books','put','font:'+name,buf);patch({customFont:name})
      }catch{alert('字体不可用或存储不足')}
    }}/></label>
    <label>正文转换<select value={s.scriptMode} onChange={e=>patch({scriptMode:e.target.value as Settings['scriptMode']})}>
      <option value="normal">原文</option><option value="simple">简体</option><option value="traditional">繁體</option>
    </select></label>
    <textarea value={s.replaceRules} placeholder="每行 原文=替换文字，等号后留空可删除" onChange={e=>patch({replaceRules:e.target.value})}/>
  </details>
}
export function Gestures({s,patch}:Props){
  return <details className="advanced"><summary>点击区域、翻页速度与状态栏</summary>
    {([['flipMs','动效时长（毫秒）',80,650,10],['dragThreshold','滑动距离（像素）',16,100,2],['autoFlipSeconds','自动翻页（秒，0 关闭）',0,90,1]] as const).map(([key,title,min,max,step])=>
      <label key={key}>{title} {s[key]}<input type="range" min={min} max={max} step={step} value={s[key]} onChange={e=>patch({[key]:+e.target.value})}/></label>)}
    <div className="mini-row"><button onClick={()=>patch({tapZones:Array(3).fill(['next','menu','prev']).flat()})}>左手</button>
    <button onClick={()=>patch({tapZones:defaultSettings.tapZones})}>右手</button></div>
    <div className="zone-grid">{s.tapZones.map((z,i)=><select key={i} aria-label={'点击区域'+(i+1)} disabled={i===4} value={z} onChange={e=>patch({tapZones:s.tapZones.map((x,n)=>i===n?e.target.value:x)})}>
      <option value="menu">菜单</option><option value="next">下一页</option><option value="prev">上一页</option><option value="mark">书签</option><option value="none">无操作</option>
    </select>)}</div>
    <div className="zone-grid">{([['protectTap','防误触'],['showClock','时间'],['showPower','电量'],['showChapter','章节名'],['showPercent','百分比'],['showNav','章节按钮'],['spread','横屏双页']] as const).map(([k,label])=>
      <label key={k}><input type="checkbox" checked={s[k]} onChange={()=>patch({[k]:!s[k]})}/>{label}</label>)}</div>
  </details>
}
export function Status({s}:{s:Settings}){
  const [time,setTime]=useState(new Date())
  const [power,setPower]=useState('')
  useEffect(()=>{
    const refresh=()=>{setTime(new Date())
      if(s.showPower)void (navigator as Navigator&{getBattery?:()=>Promise<{level:number}>}).getBattery?.().then(b=>setPower(Math.round(b.level*100)+'%')).catch(()=>{})
    }
    refresh()
    const timer=setInterval(refresh,30000);return()=>clearInterval(timer)
  },[s.showPower])
  return <small>{s.showClock&&time.toTimeString().slice(0,5)} {s.showPower&&power}</small>
}
