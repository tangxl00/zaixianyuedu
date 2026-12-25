import { useState } from 'react'
const ink = [
  ['#194e55','#fff5df','#57908d','#f4b574'],['#2f4057','#fff5df','#698496','#d8825e'],
  ['#dce7df','#264840','#8cb5a6','#e5a965'],['#e9d4ae','#633e24','#ac795e','#994331'],
  ['#884a38','#fbe2bd','#c3795e','#f7cd83'],['#d9dfb7','#384c32','#859664','#f9edc4']
]
export function CoverImage({url,name,className}: {url:string; name:string; className?:string}) {
  const [failed,setFailed] = useState('')
  if (url && failed !== url) return <img className={className} src={url} alt={name} referrerPolicy="no-referrer" loading="lazy" onError={()=>setFailed(url)}/>
  const hash = Array.from(name||'书').reduce((n,c)=> (n*31+c.charCodeAt(0))>>>0,0)
  const [background,color,tone,sun] = ink[hash%ink.length]
  return <span className={'art-cover '+(className||'')} style={{background,color}} aria-hidden="true">
    <b>{name}</b>
    <svg viewBox="0 0 100 86">
      <circle cx={hash%2?30:70} cy="32" r={hash%3?18:13} fill={sun}/>
      <g transform={hash%2?'translate(100 0) scale(-1 1)':''}>
        <path d="M0 44 Q22 24 51 48 T110 46 V90H0Z" fill={tone}/>
        <path d="M0 65 Q25 80 66 56 T110 64 V90H0Z" fill={color} opacity=".75"/>
        <path d="M0 72 Q32 55 66 75 L105 83V90H0Z" fill={background} opacity=".82"/>
      </g>
    </svg>
  </span>
}
export default CoverImage
