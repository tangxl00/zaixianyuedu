import {metric} from '../health'
import {readBody} from '../library'
import { useNavigate } from 'react-router-dom'
import { useEffect, useRef, useState } from 'react'
import { getToc, getContentChain } from '../api'
import { loadShelf, loadSettings } from '../store'

// 开屏动态封面：3.5 秒，期间并行预加载最近阅读书的目录与续读章正文，
// 让书架首屏与「继续阅读」几乎瞬时打开。预加载失败静默，绝不阻塞进入主界面。
const SPLASH_MS = 3500

interface Props {
  onDone: () => void
}

export default function Splash({ onDone }: Props) {
  const [leaving, setLeaving] = useState(false)
  const doneRef = useRef(onDone)
  doneRef.current = onDone

  const [progress,setProgress]=useState(0)
  const [status, setStatus] = useState('正在整理书架')
  const nav = useNavigate()
  useEffect(() => {
    let alive = true
    const book = loadShelf().sort((a,b) => (b.lastReadAt || b.addedAt) - (a.lastReadAt || a.addedAt))[0]
    setProgress(1)
    const warm = async () => {
      if(!book)return
      if(book.local){setStatus('正在读取本地原文');if(!await readBody(book))throw new Error('缺少原文');return}
      setStatus('正在准备《'+book.name+'》')
      const toc = getToc(book.url,book.sourceId).then(t=>{if(alive)setProgress(2);return t})
      // 已知章节地址时不等待目录。首屏退出后目录请求仍会完成。
      if (book.lastReadUrl) {
        void toc.catch(() => {})
        await getContentChain(book.lastReadUrl,book.sourceId)
      } else {
        const first = (await toc).chapters[0]
        if (first) await getContentChain(first.chapterUrl,book.sourceId)
      }
    }
    let closing = 0
    const start = performance.now()
    let finished = false
    const finish = () => {
      if (!alive || finished) return
      finished = true
      setLeaving(true)
      closing = window.setTimeout(() => {
        if (!alive) return
        metric('启动',start)
        doneRef.current()
        window.dispatchEvent(new Event('reader-ready'))
        if (loadSettings().autoResume && book?.lastReadUrl && (!location.hash || location.hash === '#/')) {
          nav('/read?'+new URLSearchParams({book:book.url,url:book.lastReadUrl,name:book.name,sourceId:book.sourceId || '',page:String(book.lastPage || 0)}))
        }
      }, 300)
    }
    const deadline = window.setTimeout(finish, SPLASH_MS - 300)
    void warm().then(() => {
      if(alive)setProgress(3)
      if (alive) setStatus(book?.lastReadUrl ? '已准备好继续阅读' : '开卷 · 即刻启程')
    }).catch(() => { if (alive) setStatus('进入书架') }).finally(() => {
      if (alive) window.setTimeout(finish, Math.max(0, 850 - (performance.now()-start)))
    })
    return () => { alive = false; clearTimeout(deadline); clearTimeout(closing) }
  }, [])

  return (
    <div className={'splash' + (leaving ? ' splash-leave' : '')} role="splash">
      <div className="splash-glow" />
      <div className="splash-emblem">
        <div className="splash-book">
          <span className="splash-page splash-page-l" />
          <span className="splash-page splash-page-r" />
        </div>
      </div>
      <div className="splash-title">读书</div>
      <div className="splash-sub" role="status">{status}</div>
      <div className="splash-progress" role="progressbar" aria-label="准备阅读" aria-valuenow={progress} aria-valuemax={3}><i style={{animation:"none",width:(progress*100/3)+"%",transform:"none",transition:"width .2s"}}/></div>
    </div>
  )
}
