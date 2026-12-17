import { useEffect, useRef, useState } from 'react'
import { getToc, getContentChain, contentCache } from '../api'
import { loadShelf } from '../store'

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

  useEffect(() => {
    let alive = true
    // 预热：最近加入/阅读的一本书，拉目录与续读章正文到缓存。
    void (async () => {
      try {
        const books = loadShelf().filter(b => !b.local && b.url)
        if (!books.length) return
        const recent = [...books].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)).slice(0, 2)
        for (const b of recent) {
          if (!alive) break
          try {
            const { chapters } = await getToc(b.url, b.sourceId)
            if (!alive || !chapters.length) continue
            const start = b.lastReadUrl
              ? Math.max(0, chapters.findIndex(c => c.chapterUrl === b.lastReadUrl))
              : 0
            // 预热续读章及下一章正文，写进全局 contentCache。
            for (const c of chapters.slice(start, start + 2)) {
              if (!alive) break
              if (!contentCache.has(c.chapterUrl)) {
                await getContentChain(c.chapterUrl, 3, b.sourceId).catch(() => null)
              }
            }
          } catch { /* 预热失败静默 */ }
        }
      } catch { /* ignore */ }
    })()

    const exit = window.setTimeout(() => {
      setLeaving(true)
      window.setTimeout(() => { if (alive) doneRef.current() }, 420)
    }, SPLASH_MS)
    return () => { alive = false; window.clearTimeout(exit) }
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
      <div className="splash-sub">开卷 · 即刻启程</div>
      <div className="splash-progress"><i /></div>
    </div>
  )
}
