import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { getContentChain, getToc, type Chapter, type ContentResult } from '../api'
import { addToShelf, loadSettings, loadShelf, saveSettings, updateProgress, type PageMode, type Settings, type ThemeName } from '../store'

interface LocalChapter extends Chapter {
  content?: string
}

// 章节正文缓存：当前章后面的 5 章会被预取，翻章时直接命中，避免等待网络。
const contentCache = new Map<string, ContentResult>()

function parseLocalChapters(text: string, base: string): LocalChapter[] {
  const lines = text.replace(/\r/g, '').split('\n')
  const chapters: LocalChapter[] = []
  let title = '第一章'
  let buf: string[] = []
  const flush = () => {
    if (!buf.length) return
    chapters.push({ chapterName: title, chapterUrl: base + '#' + chapters.length, content: buf.join('\n') })
    buf = []
  }
  for (const line of lines) {
    const m = line.trim().match(/^(第[零一二三四五六七八九十百千万两\d]+[章节回卷部][^。]{0,40})$/)
    if (m) {
      flush()
      title = m[1]
    } else {
      buf.push(line)
    }
  }
  flush()
  if (!chapters.length) chapters.push({ chapterName: '正文', chapterUrl: base + '#0', content: text })
  return chapters
}

const THEMES: { key: ThemeName; label: string; bg: string; fg: string }[] = [
  { key: 'sepia', label: '黄卷', bg: '#f3e9d2', fg: '#4a3b28' },
  { key: 'green', label: '浅绿', bg: '#e5f2e5', fg: '#2f4a35' },
  { key: 'blue', label: '浅蓝', bg: '#e6f0f8', fg: '#2c4255' },
  { key: 'pink', label: '粉色', bg: '#f8e8ef', fg: '#59333f' },
  { key: 'white', label: '白色', bg: '#ffffff', fg: '#222222' },
  { key: 'night', label: '夜间', bg: '#1b1d22', fg: '#c9cdd4' }
]

export default function Reader() {
  const [params] = useSearchParams()
  const nav = useNavigate()
  const initialUrl = params.get('url') || ''
  const bookUrl = params.get('book') || ''
  const bookName = params.get('name') || ''
  const bookAuthor = params.get('author') || ''
  const initialIdx = Number(params.get('idx') || 0)
  const isLocal = bookUrl.startsWith('local://')

  const [chapters, setChapters] = useState<Chapter[]>([])
  const [idx, setIdx] = useState(initialIdx)
  const [data, setData] = useState<ContentResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  const [chrome, setChrome] = useState(false)
  const [panel, setPanel] = useState<'none' | 'toc' | 'settings' | 'theme'>('none')

  // 屏幕自适应分页：按可视区域高度切页，内容超出自动增加页数。
  const [pageCount, setPageCount] = useState(1)
  const [page, setPage] = useState(0)
  const [pageHeight, setPageHeight] = useState(0)
  const viewportRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef<HTMLDivElement>(null)
  const tocRef = useRef<HTMLDivElement>(null)
  // 新书退出书架提示：记录进入时是否已在书架
  const [askShelf, setAskShelf] = useState(false)
  const [shelfBook, setShelfBook] = useState<{ url: string; name: string; author: string; coverUrl: string } | null>(null)
  const touchStart = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    if (!bookUrl) return
    if (isLocal) {
      const book = loadShelf().find(b => b.url === bookUrl)
      if (book?.content) setChapters(parseLocalChapters(book.content, bookUrl))
      return
    }
    let alive = true
    void getToc(bookUrl).then(t => { if (alive) setChapters(t.chapters) }).catch(() => {})
    return () => { alive = false }
  }, [bookUrl, isLocal])

  const current = chapters[idx]
  const targetUrl = current?.chapterUrl || initialUrl

  useEffect(() => {
    if (!targetUrl) return
    let alive = true
    setLoading(true)
    setError('')
    setPage(0)
    if (isLocal) {
      const local = current as LocalChapter | undefined
      const html = (local?.content || '').split('\n').filter(Boolean).map(l => '<p>' + l + '</p>').join('')
      setData({ title: local?.chapterName || '正文', content: html, nextUrl: '' })
      setLoading(false)
      return
    }
    const cached = contentCache.get(targetUrl)
    if (cached) {
      setData(cached)
      if (bookUrl && current) updateProgress(bookUrl, current, chapters.length ? ((idx + 1) / chapters.length) * 100 : 0)
      setLoading(false)
      return
    }
    void getContentChain(targetUrl)
      .then(d => {
        if (!alive) return
        contentCache.set(targetUrl, d)
        setData(d)
        if (bookUrl && current) updateProgress(bookUrl, current, chapters.length ? ((idx + 1) / chapters.length) * 100 : 0)
      })
      .catch(e => { if (alive) setError(String((e as Error).message || e)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [targetUrl, bookUrl, current, chapters.length, idx, isLocal])

  // 预缓存当前章之后的 5 章，延迟发起以免与当前章抢占网络。
  useEffect(() => {
    if (isLocal || chapters.length === 0) return
    let alive = true
    const targets = chapters.slice(idx + 1, idx + 6).filter(c => !contentCache.has(c.chapterUrl))
    if (!targets.length) return
    const timer = window.setTimeout(() => {
      void (async () => {
        for (const c of targets) {
          if (!alive) break
          try {
            const d = await getContentChain(c.chapterUrl)
            if (alive) contentCache.set(c.chapterUrl, d)
          } catch {
            // 预取失败不影响当前阅读，翻章时会重新请求。
          }
        }
      })()
    }, 350)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [idx, chapters, isLocal])

  useLayoutEffect(() => {
    const vp = viewportRef.current
    const inner = innerRef.current
    if (!vp || !inner) return
    const measure = () => {
      const h = vp.clientHeight
      if (!h) return
      const total = inner.scrollHeight
      const count = Math.max(1, Math.ceil(total / h))
      setPageHeight(h)
      setPageCount(count)
      setPage(p => Math.min(p, count - 1))
    }
    measure()
    const raf = window.requestAnimationFrame(measure)
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(vp)
    ro?.observe(inner)
    window.addEventListener('resize', measure)
    return () => {
      window.cancelAnimationFrame(raf)
      ro?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [data, settings.fontSize, settings.lineHeight, pageCount])

  const go = useCallback((next: number) => {
    if (next < 0 || next >= chapters.length) return
    setIdx(next)
    setData(null)
    setPanel('none')
    setPage(0)
  }, [chapters.length])

  // 左区上一页，右区下一页；到本章末页自动翻到下一章。
  const turn = useCallback((dir: -1 | 1) => {
    if (dir === 1) {
      if (page < pageCount - 1) setPage(p => p + 1)
      else go(idx + 1)
    } else {
      if (page > 0) setPage(p => p - 1)
      else go(idx - 1)
    }
  }, [page, pageCount, idx, go])

  // 打开目录时自动定位到当前章节。
  useEffect(() => {
    if (panel !== 'toc') return
    const timer = window.setTimeout(() => {
      const list = tocRef.current
      const active = list?.querySelector('.panel-toc button.on')
      active?.scrollIntoView({ block: 'center' })
    }, 40)
    return () => window.clearTimeout(timer)
  }, [panel, targetUrl])

  function patch(p: Partial<Settings>) {
    const next = { ...settings, ...p }
    setSettings(next)
    saveSettings(next)
    window.dispatchEvent(new Event('zyyue-settings'))
  }

  function toggleDayNight() {
    const night = settings.theme !== 'night'
    patch({ theme: night ? 'night' : 'sepia', globalNight: night })
  }

  // 退出阅读：若该书尚未加入书架，弹出提示询问是否加入。
  function leaveReader() {
    const onShelf = loadShelf().some(b => b.url === bookUrl)
    if (!isLocal && bookUrl && !onShelf) {
      setShelfBook({ url: bookUrl, name: bookName || '这本书', author: bookAuthor, coverUrl: '' })
      setAskShelf(true)
      return
    }
    nav(bookUrl ? '/book?url=' + encodeURIComponent(bookUrl) : '/')
  }

  function confirmShelf(add: boolean) {
    if (add && shelfBook) addToShelf({ ...shelfBook, bookUrl: shelfBook.url })
    setAskShelf(false)
    nav(bookUrl ? '/book?url=' + encodeURIComponent(bookUrl) : '/')
  }

  // 左右滑动翻页：仅在主内容区生效，避免与顶部/底部控制栏冲突。
  function onTouchStart(e: React.TouchEvent) {
    const t = e.touches[0]
    if (t) touchStart.current = { x: t.clientX, y: t.clientY }
  }
  function onTouchEnd(e: React.TouchEvent) {
    const s = touchStart.current
    touchStart.current = null
    if (!s) return
    const t = e.changedTouches[0]
    if (!t) return
    const dx = t.clientX - s.x
    const dy = t.clientY - s.y
    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.4) return
    turn(dx < 0 ? 1 : -1)
  }

  // 左边缘滑动返回由 App 派发事件到此，统一走加入书架提示
  const backRef = useRef(leaveReader)
  backRef.current = leaveReader
  useEffect(() => {
    const onBack = () => backRef.current()
    window.addEventListener('zyyue-reader-back', onBack)
    return () => window.removeEventListener('zyyue-reader-back', onBack)
  }, [])

  const theme = useMemo(() => THEMES.find(t => t.key === settings.theme) || THEMES[0], [settings.theme])
  const pageClass = 'reader reader-' + settings.pageMode
  const tocItems = settings.invertChapter ? [...chapters].reverse() : chapters

  return (
    <div className={pageClass} ref={viewportRef} style={{ background: theme.bg, color: theme.fg, filter: `brightness(${settings.brightness})` }}>
      {chrome && (
        <div className="reader-top reader-top-floating" onClick={e => e.stopPropagation()}>
          <button className="icon-btn" onClick={leaveReader}>‹</button>
          <div className="reader-top-page">{chapters.length ? (page + 1) + ' / ' + pageCount + ' 页 · ' + (idx + 1) + '/' + chapters.length + ' 章' : ''}</div>
          <button className="icon-btn" onClick={() => setPanel(panel === 'toc' ? 'none' : 'toc')}>☰</button>
        </div>
      )}

      {error && <div className="error reader-message">{error}</div>}
      {loading && <div className="loading reader-message">加载正文…</div>}

      <div className="page-inner" ref={innerRef} style={{ fontSize: settings.fontSize + 'px', lineHeight: settings.lineHeight, transform: `translateY(-${page * pageHeight}px)`, WebkitTransform: `translateY(-${page * pageHeight}px)` }}>
        <article className="article" dangerouslySetInnerHTML={{ __html: data?.content || '' }} />
      </div>

      <div className="page-tap page-tap-left" onClick={() => turn(-1)} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} aria-label="上一页" />
      <div className="page-tap page-tap-center" onClick={() => { setChrome(!chrome); if (panel !== 'none') setPanel('none') }} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} aria-label="显示或隐藏控制栏" />
      <div className="page-tap page-tap-right" onClick={() => turn(1)} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} aria-label="下一页" />

      {chrome && (
        <div className="reader-chrome" onClick={e => e.stopPropagation()}>
          <div className="chrome-bar">
            <button className={panel === 'toc' ? 'on' : ''} onClick={() => setPanel(panel === 'toc' ? 'none' : 'toc')}>
              <span>☰</span><small>目录</small>
            </button>
            <button onClick={toggleDayNight}>
              <span>{settings.theme === 'night' ? '☾' : '☀'}</span><small>{settings.theme === 'night' ? '黑夜' : '白天'}</small>
            </button>
            <button className={panel === 'settings' ? 'on' : ''} onClick={() => setPanel(panel === 'settings' ? 'none' : 'settings')}>
              <span>⚙</span><small>设置</small>
            </button>
          </div>

          {panel === 'toc' && (
            <div className="reader-panel" ref={tocRef}>
              <div className="panel-head">目录 <span className="muted">共 {chapters.length} 章</span></div>
              <div className="panel-toc">
                {tocItems.map((c, i) => {
                  const realIdx = settings.invertChapter ? chapters.length - 1 - i : i
                  return (
                    <button
                      key={c.chapterUrl + i}
                      className={realIdx === idx ? 'on' : ''}
                      onClick={() => go(realIdx)}
                    >{c.chapterName}</button>
                  )
                })}
              </div>
            </div>
          )}

          {panel === 'settings' && (
            <div className="reader-panel settings-panel">
              <div className="set-line">
                <span>亮度</span>
                <input type="range" min="0.5" max="1" step="0.05" value={settings.brightness} onChange={e => patch({ brightness: Number(e.target.value) })} />
                <button onClick={() => patch({ brightness: 1 })}>常亮</button>
              </div>
              <div className="set-line">
                <span>字体</span>
                <button onClick={() => patch({ fontSize: Math.max(14, settings.fontSize - 1) })}>A-</button>
                <b>{settings.fontSize}</b>
                <button onClick={() => patch({ fontSize: Math.min(34, settings.fontSize + 1) })}>A+</button>
                <button onClick={() => setPanel('theme')}>阅读主题</button>
              </div>
              <div className="set-line">
                <span>翻页</span>
                {([['simulate', '仿真'], ['slide', '平移'], ['cover', '覆盖'], ['scroll', '上下'], ['none', '无']] as [PageMode, string][]).map(([k, label]) => (
                  <button key={k} className={settings.pageMode === k ? 'on' : ''} onClick={() => patch({ pageMode: k })}>{label}</button>
                ))}
              </div>
            </div>
          )}

          {panel === 'theme' && (
            <div className="reader-panel theme-panel">
              <div className="panel-head">阅读主题</div>
              <div className="theme-grid">
                {THEMES.map(t => (
                  <button key={t.key} className={settings.theme === t.key ? 'on' : ''} onClick={() => patch({ theme: t.key, globalNight: t.key === 'night' })}>
                    <i style={{ background: t.bg, color: t.fg }}>Aa</i><small>{t.label}</small>
                  </button>
                ))}
              </div>
              <button className="btn theme-back" onClick={() => setPanel('settings')}>返回设置</button>
            </div>
          )}
        </div>
      )}

      {askShelf && shelfBook && (
        <div className="shelf-dialog-mask" onClick={() => setAskShelf(false)}>
          <div className="shelf-dialog" onClick={e => e.stopPropagation()}>
            <div className="shelf-dialog-title">加入书架</div>
            <div className="shelf-dialog-body">是否将《{shelfBook.name}》加入书架？</div>
            <div className="shelf-dialog-actions">
              <button className="btn" onClick={() => confirmShelf(false)}>暂不加入</button>
              <button className="btn primary" onClick={() => confirmShelf(true)}>加入书架</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
