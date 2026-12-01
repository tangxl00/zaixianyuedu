import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { contentCache, getContentChain, getToc, type Chapter, type ContentResult } from '../api'
import { addToShelf, loadSettings, loadShelf, saveSettings, updateProgress, type FontName, type PageMode, type Settings, type ThemeName } from '../store'

interface LocalChapter extends Chapter {
  content?: string
}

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

const FONTS: { key: FontName; label: string; css: string }[] = [
  { key: 'sans', label: '黑体', css: '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif' },
  { key: 'serif', label: '宋体', css: '"Songti SC", "SimSun", "Noto Serif CJK SC", serif' },
  { key: 'kai', label: '楷体', css: '"Kaiti SC", "STKaiti", "KaiTi", serif' },
  { key: 'fangsong', label: '仿宋', css: '"FangSong", "STFangsong", serif' }
]

const PAGE_MODES: { key: PageMode; label: string }[] = [
  { key: 'simulate', label: '仿真' }, { key: 'slide', label: '平移' },
  { key: 'cover', label: '覆盖' }, { key: 'scroll', label: '上下' }, { key: 'none', label: '无' }
]

export default function Reader() {
  const [params] = useSearchParams()
  const nav = useNavigate()
  const initialUrl = params.get('url') || ''
  const bookUrl = params.get('book') || ''
  const bookName = params.get('name') || ''
  const bookAuthor = params.get('author') || ''
  const urlIdx = params.get('idx')
  const urlPage = params.get('page')
  const coverUrl = params.get('cover') || ''
  const initialIdx = Number(urlIdx || 0)
  const isLocal = bookUrl.startsWith('local://')
  // 续读：URL 未显式指定页码时，从书架读取上次保存的页（章节由 initialUrl 定位）。
  const savedPage = urlPage !== null ? Number(urlPage) || 0 : (loadShelf().find(x => x.url === bookUrl)?.lastPage || 0)

  const [chapters, setChapters] = useState<Chapter[]>([])
  const [idx, setIdx] = useState(initialIdx)
  const [data, setData] = useState<ContentResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  const [chrome, setChrome] = useState(false)
  const [panel, setPanel] = useState<'none' | 'toc' | 'settings' | 'theme'>('none')

  // 物理分页：正文按段落切分为多屏，每屏独立成页，横向滑动切换。
  const [pages, setPages] = useState<string[]>([])
  const [page, setPage] = useState(0)
  const [viewport, setViewport] = useState({ w: 0, h: 0 })
  const viewportRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const tocRef = useRef<HTMLDivElement>(null)
  // 新书退出书架提示：记录进入时是否已在书架
  const [askShelf, setAskShelf] = useState(false)
  const [shelfBook, setShelfBook] = useState<{ url: string; name: string; author: string; coverUrl: string } | null>(null)
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  // 是否处于首次续读：仅第一次载入章节时恢复保存的页码，之后切章归零。
  const resumePending = useRef(true)
  // 当前页镜像：供正文加载回调写入进度，避免把 page 放进 effect 依赖导致翻页重载正文。
  const pageRef = useRef(0)
  // 切章时的目标页：'end' 表示跳到目标章最后一页，数字表示具体页码。
  const pendingPageRef = useRef<number | 'end' | null>(null)
  const chapterPercent = (i: number) => chapters.length ? ((i + 1) / chapters.length) * 100 : 0

  useEffect(() => {
    if (!bookUrl) return
    if (isLocal) {
      const book = loadShelf().find(b => b.url === bookUrl)
      if (book?.content) setChapters(parseLocalChapters(book.content, bookUrl))
      return
    }
    let alive = true
    void getToc(bookUrl).then(t => {
      if (!alive) return
      setChapters(t.chapters)
      // 续读定位：URL 未带 idx 时，按上次阅读章节 URL 找到对应目录序号。
      if (urlIdx === null && initialUrl) {
        const found = t.chapters.findIndex(c => c.chapterUrl === initialUrl)
        if (found >= 0) setIdx(found)
      }
    }).catch(() => {})
    return () => { alive = false }
  }, [bookUrl, isLocal, initialUrl, urlIdx])

  const current = chapters[idx]
  const targetUrl = current?.chapterUrl || initialUrl

  useEffect(() => {
    if (!targetUrl) return
    let alive = true
    setLoading(true)
    setError('')
    if (resumePending.current) {
      setPage(savedPage)
      resumePending.current = false
    } else {
      setPage(0)
    }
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
      if (bookUrl && current) updateProgress(bookUrl, current, chapterPercent(idx), pageRef.current)
      setLoading(false)
      return
    }
    void getContentChain(targetUrl)
      .then(d => {
        if (!alive) return
        contentCache.set(targetUrl, d)
        setData(d)
        if (bookUrl && current) updateProgress(bookUrl, current, chapterPercent(idx), pageRef.current)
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

  // 追踪视口尺寸，屏幕旋转或窗口变化时重新分页。
  useLayoutEffect(() => {
    const vp = viewportRef.current
    if (!vp) return
    // measure 容器与 page-sheet 同 padding（顶部 46px、底部 52px 已避开按钮行），
    // 因此以完整 clientHeight 作为分页阈值即可保证文字不越过底部按钮行。
    const measure = () => setViewport({ w: vp.clientWidth, h: vp.clientHeight })
    measure()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(vp)
    window.addEventListener('resize', measure)
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure) }
  }, [])

  const isScrollMode = settings.pageMode === 'scroll'

  // 把正文按段落切分成"一屏一页"：测量容器与正文同宽、同 padding、同字体。
  useLayoutEffect(() => {
    if (!data?.content || !viewport.h) { setPages([]); return }
    if (isScrollMode) { setPages([data.content]); return }
    const measure = measureRef.current
    if (!measure) return
    const doc = new DOMParser().parseFromString(data.content, 'text/html')
    const blocks = Array.from(doc.body.children).map(el => el.outerHTML)
    measure.innerHTML = ''
    const result: string[] = []
    let currentParts: string[] = []
    for (const block of blocks) {
      measure.insertAdjacentHTML('beforeend', block)
      if (measure.scrollHeight > viewport.h && currentParts.length) {
        result.push(currentParts.join(''))
        currentParts = []
        measure.innerHTML = ''
        measure.insertAdjacentHTML('beforeend', block)
      }
      currentParts.push(block)
    }
    if (currentParts.length) result.push(currentParts.join(''))
    if (!result.length) result.push(data.content)
    setPages(result)
    if (pendingPageRef.current !== null) {
      const target = pendingPageRef.current === 'end' ? result.length - 1 : Math.min(pendingPageRef.current, result.length - 1)
      pendingPageRef.current = null
      pageRef.current = target
      setPage(target)
      if (bookUrl && chapters[idx]) {
        updateProgress(bookUrl, chapters[idx], chapters.length ? ((idx + 1) / chapters.length) * 100 : 0, target)
      }
    } else {
      setPage(p => Math.min(p, result.length - 1))
    }
  }, [data, viewport.h, viewport.w, isScrollMode, settings.fontSize, settings.lineHeight, settings.fontName, bookUrl, idx])

  const displayPages = useMemo(() => (isScrollMode ? (data ? [data.content] : []) : pages), [isScrollMode, data, pages])
  const pageCount = displayPages.length

  const go = useCallback((next: number, atEnd = false) => {
    if (next < 0 || next >= chapters.length) return
    pendingPageRef.current = atEnd ? 'end' : 0
    setIdx(next)
    setData(null)
    setPanel('none')
    pageRef.current = 0
    setPage(0)
  }, [chapters.length])

  // 横向翻页：右区/左滑进入下一页，左区/右滑返回上一页，越界自动翻章。
  // 每次翻页立即落盘章/页进度，保证下次点开继续到相同位置。
  const turn = useCallback((dir: -1 | 1) => {
    if (!pageCount) return
    const remember = (p: number) => {
      pageRef.current = p
      setPage(p)
      if (bookUrl && chapters[idx]) updateProgress(bookUrl, chapters[idx], chapterPercent(idx), p)
    }
    if (dir === 1) {
      if (page < pageCount - 1) remember(page + 1)
      else go(idx + 1)
    } else {
      if (page > 0) remember(page - 1)
      else go(idx - 1, true)
    }
  }, [page, pageCount, idx, go, bookUrl, chapters, chapterPercent])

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

  // 退出阅读：若该书尚未加入书架，弹出提示询问是否加入；随后退回上一层级界面。
  function leaveReader() {
    const onShelf = loadShelf().some(b => b.url === bookUrl)
    if (!isLocal && bookUrl && !onShelf) {
      setShelfBook({ url: bookUrl, name: bookName || '这本书', author: bookAuthor, coverUrl })
      setAskShelf(true)
      return
    }
    nav(-1)
  }

  function confirmShelf(add: boolean) {
    if (add && shelfBook) addToShelf({ ...shelfBook, bookUrl: shelfBook.url })
    setAskShelf(false)
    nav(-1)
  }

  // 横向滑动翻页：仅在主内容区生效，避免与顶部/底部控制栏冲突。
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

  const theme = useMemo(() => THEMES.find(t => t.key === settings.theme) || THEMES[0], [settings.theme])
  const fontCss = FONTS.find(f => f.key === settings.fontName)?.css || FONTS[1].css
  const pageClass = 'reader reader-' + settings.pageMode + ' font-' + settings.fontName
  const tocItems = settings.invertChapter ? [...chapters].reverse() : chapters
  // 不同翻页模式采用不同的轨道位移语义，形成可见差异。
  const trackTransform = isScrollMode
    ? 'none'
    : settings.pageMode === 'cover'
      ? `translateX(-${page * 22}vw)`
      : `translateX(-${page * 100}vw)`

  // 菜单（顶部返回 + 底部菜单）唤起时，点击屏幕任意位置先收起菜单，不触发翻页。
  function handleTap(zone: 'left' | 'center' | 'right') {
    if (chrome || panel !== 'none') {
      setChrome(false)
      setPanel('none')
      return
    }
    if (zone === 'center') setChrome(true)
    else turn(zone === 'left' ? -1 : 1)
  }

  return (
    <div className={pageClass} ref={viewportRef} style={{ background: theme.bg, color: theme.fg, filter: `brightness(${settings.brightness})` }}>
      {/* 顶部返回箭头与底部菜单同步显示：仅在 chrome 时出现 */}
      {chrome && (
        <div className="reader-top reader-top-floating" onClick={e => e.stopPropagation()}>
          <button className="icon-btn reader-top-back" onClick={leaveReader} aria-label="返回">‹</button>
          <span className="reader-top-title">{chapters[idx]?.chapterName || data?.title || '正文'}</span>
          <button className="icon-btn" onClick={() => setPanel(panel === 'toc' ? 'none' : 'toc')}>☰</button>
        </div>
      )}

      {error && <div className="error reader-message">{error}</div>}
      {loading && <div className="loading reader-message">加载正文…</div>}

      <div
        className={'page-track page-track-' + settings.pageMode}
        style={{ transform: trackTransform, WebkitTransform: trackTransform }}
      >
        {displayPages.map((html, i) => (
          <div className="page-sheet" key={i} style={{ fontSize: settings.fontSize + 'px', lineHeight: settings.lineHeight, fontFamily: fontCss }}>
            <article className="article" dangerouslySetInnerHTML={{ __html: html }} />
          </div>
        ))}
      </div>

      {/* 隐藏测量容器：与正文同宽同 padding，用于按屏切分段落 */}
      <div className="page-measure" ref={measureRef} style={{ fontSize: settings.fontSize + 'px', lineHeight: settings.lineHeight, fontFamily: fontCss }} />

      <div className="page-tap page-tap-left" onClick={() => handleTap('left')} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} aria-label="上一页" />
      <div className="page-tap page-tap-center" onClick={() => handleTap('center')} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} aria-label="显示或隐藏控制栏" />
      <div className="page-tap page-tap-right" onClick={() => handleTap('right')} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} aria-label="下一页" />

      {/* 底部页码条：上一章 / 页码 / 下一章，常显不随菜单隐藏 */}
      {chapters.length > 0 && (
        <div className="reader-page-bar" onClick={e => e.stopPropagation()}>
          <button className="reader-chapter-btn" disabled={idx <= 0} onClick={() => go(idx - 1, true)}>‹ 上一章</button>
          <span className="reader-page-status">{page + 1} / {pageCount} 页 · {idx + 1}/{chapters.length} 章</span>
          <button className="reader-chapter-btn" disabled={idx >= chapters.length - 1} onClick={() => go(idx + 1)}>下一章 ›</button>
        </div>
      )}

      {chrome && (
        <div className="reader-chrome" onClick={e => e.stopPropagation()}>
          <div className="chrome-bar">
            <button className={panel === 'toc' ? 'on' : ''} onClick={() => setPanel(panel === 'toc' ? 'none' : 'toc')}>目录</button>
            <button onClick={toggleDayNight}>{settings.theme === 'night' ? '白天' : '黑夜'}</button>
            <button className={panel === 'settings' ? 'on' : ''} onClick={() => setPanel(panel === 'settings' ? 'none' : 'settings')}>设置</button>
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
                <span>字号</span>
                <button onClick={() => patch({ fontSize: Math.max(14, settings.fontSize - 1) })}>A-</button>
                <b>{settings.fontSize}</b>
                <button onClick={() => patch({ fontSize: Math.min(34, settings.fontSize + 1) })}>A+</button>
              </div>
              <div className="set-line">
                <span>字体</span>
                {FONTS.map(f => (
                  <button key={f.key} className={settings.fontName === f.key ? 'on' : ''} onClick={() => patch({ fontName: f.key })}>{f.label}</button>
                ))}
              </div>
              <div className="set-line">
                <span>主题</span>
                <button className="on" onClick={() => setPanel('theme')}>阅读主题</button>
              </div>
              <div className="set-line">
                <span>翻页</span>
                {PAGE_MODES.map(m => (
                  <button key={m.key} className={settings.pageMode === m.key ? 'on' : ''} onClick={() => patch({ pageMode: m.key })}>{m.label}</button>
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
