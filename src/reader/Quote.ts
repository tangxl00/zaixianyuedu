import {exportFile} from '../backup'
import type {Note} from '../store'
export async function quote(n:Note){
  const canvas=document.createElement('canvas')
  const ctx=canvas.getContext('2d')!
  canvas.width=1080
  const lines:string[]=[]
  let line=''
  ctx.font='44px serif'
  for(const ch of n.text){
    if(ctx.measureText(line+ch).width>860||ch==='\n'){lines.push(line);line=''}
    if(ch!=='\n')line+=ch
  }
  if(line)lines.push(line)
  canvas.height=Math.max(1050,500+lines.length*78)
  ctx.fillStyle='#f8f3e7';ctx.fillRect(0,0,1080,canvas.height)
  ctx.fillStyle='#226454';ctx.fillRect(108,108,80,8)
  ctx.font='32px sans-serif';ctx.fillText('读 书    /    摘 抄',108,188)
  ctx.fillStyle='#232e28';ctx.font='44px serif'
  lines.forEach((text,i)=>ctx.fillText(text,108,306+i*78))
  ctx.fillStyle='#467562';ctx.font='32px sans-serif'
  ctx.fillText('《'+n.bookName+'》',108,canvas.height-160,860)
  ctx.fillText(n.chapterName,108,canvas.height-98,860)
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve))
  if(!blob)throw new Error('生成图片失败')
  await exportFile(new File([blob],'读书摘抄.png',{type:'image/png'}))
}
