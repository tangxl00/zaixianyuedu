import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { contentCache, getContentChain, getToc, type Chapter, type ContentResult } from '../api'
import { addToShelf, defaultSettings, loadSettings, loadShelf, markChapterBaseline, saveSettings, updateProgress, type FontName, type PageMode, type Settings, type ThemeName } from '../store'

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

// 爱阅记 12 套主题配色，bg/fg 直取 IPA themes.ict 的 101/100 色号，sub 取 102。
// 旧 key（paper/sepia/pink）保留为同色别名，兼容历史存档。
const THEMES: { key: ThemeName; label: string; bg: string; fg: string; sub: string }[] = [
  { key: 'white', label: '白色恋人', bg: '#FFFFFF', fg: '#0F1215', sub: '#767676' },
  { key: 'paper', label: '白灰', bg: '#F3F3F9', fg: '#414441', sub: '#72706B' },
  { key: 'sepia', label: '浅杏', bg: '#F8F0D8', fg: '#4A5560', sub: '#82622C' },
  { key: 'orange', label: '橘色撩心', bg: '#F4EBD0', fg: '#685210', sub: '#CAB679' },
  { key: 'apricot', label: '阅-浅杏', bg: '#F8F0D8', fg: '#4A5560', sub: '#FDE293' },
  { key: 'green', label: '阅-浅绿', bg: '#D4EDD0', fg: '#17500E', sub: '#37832B' },
  { key: 'teal', label: '阅-青绿', bg: '#B5EECD', fg: '#414C41', sub: '#266F45' },
  { key: 'brown', label: '阅-土棕', bg: '#D5C6AC', fg: '#494C49', sub: '#82622C' },
  { key: 'gray', label: '阅-白灰', bg: '#EAEAEF', fg: '#414441', sub: '#72706B' },
  { key: 'graywhite', label: '阅-灰白', bg: '#EBEBEB', fg: '#5A5A5A', sub: '#8A8A8A' },
  { key: 'blue', label: '蓝色传说', bg: '#FFF6EF', fg: '#415062', sub: '#3B8EDD' },
  { key: 'deepcyan', label: '阅-深青', bg: '#123340', fg: '#9AD6ED', sub: '#67AEC9' },
  { key: 'colorful', label: '流光溢彩', bg: '#1C1A18', fg: '#FFE2C7', sub: '#FFBA00' },
  { key: 'night', label: '黑夜琉璃', bg: '#000000', fg: '#C6C6C6', sub: '#65696D' },
  { key: 'pink', label: '浅杏粉', bg: '#F8F0D8', fg: '#59333F', sub: '#FDE293' }
]

// 爱阅记 6 套阅读布局（readLayouts.irl）：字号/行距/段距/标题字号/字间距/首行缩进。
// 数值按 iPhone 逻辑点映射到本项目 px 体系。
interface LayoutPreset { name: string; fontSize: number; lineHeight: number; paraGap: number; titleSize: number; letterSpacing: number; padTop: number }
const LAYOUT_PRESETS: LayoutPreset[] = [
  { name: '超大', fontSize: 26, lineHeight: 1.75, paraGap: 14, titleSize: 30, letterSpacing: 1.2, padTop: 12 },
  { name: '常规', fontSize: 18, lineHeight: 1.8, paraGap: 12, titleSize: 24, letterSpacing: 0.2, padTop: 10 },
  { name: '简洁', fontSize: 16, lineHeight: 1.7, paraGap: 10, titleSize: 20, letterSpacing: 0.2, padTop: 8 },
  { name: '超紧凑', fontSize: 14, lineHeight: 1.5, paraGap: 3, titleSize: 16, letterSpacing: 0, padTop: 4 },
  { name: '竖排', fontSize: 17, lineHeight: 1.8, paraGap: 18, titleSize: 22, letterSpacing: -2, padTop: 10 },
  { name: '无', fontSize: 15, lineHeight: 1.6, paraGap: 6, titleSize: 15, letterSpacing: 0, padTop: 6 }
]

const FONTS: { key: FontName; label: string; css: string }[] = [
  { key: 'sans', label: '黑体', css: '-apple-system, "PingFang SC", "Microsoft YaHei", sans-serif' },
  { key: 'serif', label: '宋体', css: '"Songti SC", "SimSun", "Noto Serif CJK SC", serif' },
  { key: 'kai', label: '楷体', css: '"Kaiti SC", "STKaiti", "KaiTi", serif' },
  { key: 'fangsong', label: '仿宋', css: '"FangSong", "STFangsong", serif' }
]

// 与爱阅记「阅读翻页模式」九项一一对应
const PAGE_MODES: { key: PageMode; label: string }[] = [
  { key: 'simulate', label: '仿真' },
  { key: 'scrollChapter', label: '上下滑动(分章)' },
  { key: 'scrollContinuous', label: '上下滑动(连续)' },
  { key: 'cover', label: '左右覆盖' },
  { key: 'slide', label: '左右平移' },
  { key: 'coverVertical', label: '上下覆盖' },
  { key: 'slideVertical', label: '上下平移' },
  { key: 'fade', label: '渐进淡出' },
  { key: 'none', label: '无动画' }
]

// 把超高段落按中文标点拆成句子级小块，避免单个长段落撑破一屏。
// 测量在 article 内进行，与 page-sheet 完全同构；红线：正文任何情况不越出内容区。
function splitOversized(raw: string, box: HTMLElement, limit: number): string[] {
  box.innerHTML = ''
  box.insertAdjacentHTML('beforeend', raw)
  if (box.scrollHeight <= limit || raw.length < 300) return [raw]
  const wrap = document.createElement('div')
  wrap.innerHTML = raw
  const el = wrap.firstElementChild as HTMLElement | null
  if (!el || el.tagName !== 'P') return [raw]
  const text = el.textContent || ''
  const sentences = text.match(/[^。！？!?；;\n]+[。！？!?；;]?/g) || [text]
  let buf = ''
  const parts: string[] = []
  for (const s of sentences) {
    box.innerHTML = '<p>' + buf + s + '</p>'
    if (box.scrollHeight > limit && buf) {
      parts.push('<p>' + buf + '</p>')
      buf = s
    } else {
      buf += s
    }
  }
  if (buf) parts.push('<p>' + buf + '</p>')
  return parts.length ? parts : [raw]
}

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
  const [panel, setPanel] = useState<'none' | 'toc' | 'settings' | 'theme' | 'layout' | 'flip'>('none')

  // 物理分页：正文按段落切分为多屏，每屏独立成页，横向滑动切换。
  const [pages, setPages] = useState<string[]>([])
  const [page, setPage] = useState(0)
  // 翻页动画：origin 为动画起始页，dir 为翻页方向（1 下一页 / -1 上一页），
  // seq 递增以触发 CSS 过渡；动画结束后归位。方向必须参与视觉计算，
  // 否则点击左侧回上一页时仍会播放向右翻的动画。
  const [anim, setAnim] = useState<{ origin: number; dir: -1 | 1; seq: number }>({ origin: -1, dir: 1, seq: 0 })
  const animTimer = useRef<number | null>(null)
  // 爱阅记风格页脚：实时时间 + 电量，每分钟刷新一次。
  const [clock, setClock] = useState(() => new Date())
  const [battery, setBattery] = useState<number | null>(null)
  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 60 * 1000)
    // 电量 API（Capacitor Battery 或浏览器 Battery Status），不可用时隐藏。
    type BatteryLike = { level: number; charging?: boolean; addEventListener?: (t: string, cb: () => void) => void }
    const navAny = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> }
    let batteryObj: BatteryLike | null = null
    const onLevel = () => setBattery(batteryObj ? Math.round(batteryObj.level * 100) : null)
    if (navAny.getBattery) {
      void navAny.getBattery().then(b => {
        batteryObj = b
        onLevel()
        b.addEventListener?.('levelchange', onLevel)
      }).catch(() => {})
    }
    return () => { window.clearInterval(timer); if (animTimer.current) window.clearTimeout(animTimer.current) }
  }, [])
  const [viewport, setViewport] = useState({ w: 0, h: 0 })
  const viewportRef = useRef<HTMLDivElement>(null)
  const measureRef = useRef<HTMLDivElement>(null)
  const tocRef = useRef<HTMLDivElement>(null)
  // 新书退出书架提示：记录进入时是否已在书架
  const [askShelf, setAskShelf] = useState(false)
  const [shelfBook, setShelfBook] = useState<{ url: string; name: string; author: string; coverUrl: string } | null>(null)
  const touchStart = useRef<{ x: number; y: number } | null>(null)
  // 当前页镜像：供正文加载回调写入进度，避免把 page 放进 effect 依赖导致翻页重载正文。
  const pageRef = useRef(0)
  // 目标页：'end' 表示跳到目标章最后一页，数字表示具体页码。
  // 首次挂载时用续读页码初始化，分页结果就绪后由分页 effect 一次消费，
  // 避免正文 effect 因目录加载 / 章节切换重跑时把恢复的页码冲成 0。
  const pendingPageRef = useRef<number | 'end' | null>(savedPage)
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
      // 阅读时刷新章节基线：更新检测以此为对比起点，避免把已读到的章节误报为「有更新」。
      if (t.chapters.length) markChapterBaseline(bookUrl, t.chapters.length, t.chapters[t.chapters.length - 1].chapterName)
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
    // 页码恢复统一交给分页 effect 消费 pendingPageRef，此处不再重置 page，
    // 否则目录加载导致 current/idx 变化时会把已恢复的页码清成 0。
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
  // 测量容器与 page-sheet 使用完全相同的 CSS 变量（--reader-pad-*），
  // 因此 measure 的可视高度即正文可用高度，超出即分页，正文不会越过页码栏。
  useLayoutEffect(() => {
    const vp = viewportRef.current
    const measureEl = measureRef.current
    if (!vp || !measureEl) return
    const measure = () => {
      const cs = window.getComputedStyle(measureEl)
      const innerH = Math.max(120, measureEl.clientHeight - parseFloat(cs.paddingTop || '0') - parseFloat(cs.paddingBottom || '0'))
      setViewport({ w: measureEl.clientWidth, h: innerH })
    }
    measure()
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(vp)
    window.addEventListener('resize', measure)
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure) }
  }, [])

  // 两种上下滑动模式都使用整章垂直滚动；连续模式额外拼接下一章正文。
  const isScrollMode = settings.pageMode === 'scrollChapter' || settings.pageMode === 'scrollContinuous'
  const isContinuous = settings.pageMode === 'scrollContinuous'

  // 把正文按段落切分成"一屏一页"。
  // 测量容器与 page-sheet 完全同构：同样的 --reader-pad-*、同样的 article 包裹、同样的字体；
  // 因此 scrollHeight 超过可用高度即判定越界，正文不可能越过底部页码栏（红线）。
  useLayoutEffect(() => {
    if (!data?.content) { setPages([]); return }
    if (isScrollMode) { setPages([data.content]); return }
    const measure = measureRef.current
    if (!measure || !viewport.h) return
    // 在测量容器里放一个与正文完全一致的 article，保证 p 的缩进/段距/首行样式一致。
    let box = measure.querySelector('article')
    if (!box) { measure.innerHTML = '<article class="article"></article>'; box = measure.firstElementChild as HTMLElement }
    const article = box as HTMLElement
    const doc = new DOMParser().parseFromString(data.content, 'text/html')
    const rawBlocks: string[] = []
    Array.from(doc.body.children).forEach((el, i) => {
      const isTitle = /^第[0-9零一二三四五六七八九十百千万两]+[章节回卷部]/.test((el.textContent || '').trim())
      if (isTitle) {
        // 爱阅记「首页显示标题」关闭时，去掉本章第一个标题段。
        if (!settings.showTitle && i === 0) return
        el.classList.add('chapter-title')
      }
      rawBlocks.push(el.outerHTML)
    })
    const blocks: string[] = []
    for (const raw of rawBlocks) blocks.push(...splitOversized(raw, article, viewport.h))
    article.innerHTML = ''
    const result: string[] = []
    let currentParts: string[] = []
    for (const block of blocks) {
      article.insertAdjacentHTML('beforeend', block)
      if (article.scrollHeight > viewport.h && currentParts.length) {
        result.push(currentParts.join(''))
        currentParts = []
        article.innerHTML = ''
        article.insertAdjacentHTML('beforeend', block)
      }
      currentParts.push(block)
    }
    if (currentParts.length) result.push(currentParts.join(''))
    if (!result.length) result.push(data.content)
    article.innerHTML = ''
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
  }, [data, viewport.h, viewport.w, isScrollMode, settings.fontSize, settings.lineHeight, settings.fontName, settings.showTitle, bookUrl, idx])

  // 上下滑动(连续)：把下一章正文拼到当前章后面，滚动到底即可连续阅读。
  const [continuousHtml, setContinuousHtml] = useState('')
  useEffect(() => {
    if (!isContinuous || !data || isLocal || idx >= chapters.length - 1) { setContinuousHtml(''); return }
    const nextUrl = chapters[idx + 1].chapterUrl
    const cached = contentCache.get(nextUrl)
    if (cached) { setContinuousHtml(cached.content); return }
    let alive = true
    const timer = window.setTimeout(() => {
      void getContentChain(nextUrl).then(d => {
        if (!alive) return
        contentCache.set(nextUrl, d)
        setContinuousHtml(d.content)
      }).catch(() => {})
    }, 200)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [isContinuous, data, idx, chapters, isLocal])

  const displayPages = useMemo(
    () => (isScrollMode ? (data ? [data.content + (isContinuous ? continuousHtml : '')] : []) : pages),
    [isScrollMode, isContinuous, continuousHtml, data, pages]
  )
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
    const commit = (p: number) => {
      pageRef.current = p
      setPage(p)
      if (bookUrl && chapters[idx]) updateProgress(bookUrl, chapters[idx], chapterPercent(idx), p)
    }
    const animateTo = (p: number) => {
      // 无动画/上下滚动：直接切换。
      if (settings.pageMode === 'none' || isScrollMode) { commit(p); return }
      // 先渲染动画起点（旧页在原位），下一帧再改 page 让 transform 产生过渡。
      // dir 一并写入动画状态，保证「回上一页」播放反向动画。
      setAnim({ origin: page, dir, seq: Date.now() })
      if (animTimer.current) window.clearTimeout(animTimer.current)
      animTimer.current = window.setTimeout(() => setAnim(a => ({ ...a, origin: -1 })), 520)
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => commit(p)))
    }
    if (dir === 1) {
      if (page < pageCount - 1) animateTo(page + 1)
      else go(idx + 1)
    } else {
      if (page > 0) animateTo(page - 1)
      else go(idx - 1, true)
    }
  }, [page, pageCount, idx, go, bookUrl, chapters, chapterPercent, settings.pageMode, isScrollMode])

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

  // 爱阅记 6 套布局预设：一键套用字号/行距/段距/标题/字间距/上边距。
  function applyPreset(p: LayoutPreset) {
    patch({ ...p, layoutPreset: p.name } as Partial<Settings>)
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
  // 爱阅记布局参数以 CSS 变量注入：page-sheet 与 page-measure 同时继承，
  // 保证改字号/段距/字间距/上边距后测量与渲染仍完全同构（正文不越界红线）。
  const readerVars = {
    '--reader-pad-top': `calc(${36 + settings.padTop}px + ${settings.showStatusBar ? 'var(--safe-top)' : '0px'})`,
    '--reader-para-gap': settings.paraGap + 'px',
    '--reader-letter': settings.letterSpacing + 'px',
    '--reader-title-size': settings.titleSize + 'px',
    '--reader-title-weight': String(settings.titleBold >= 1.5 ? 700 : settings.titleBold >= 0.5 ? 600 : 400),
    '--reader-sub': theme.sub
  } as React.CSSProperties

  // 翻页视觉：按模式 + 方向返回每一页的 transform / zIndex / className。
  // origin >= 0 表示动画中（起点页 = origin），dir=1 下一页、-1 上一页。
  // 方向必须参与计算：回上一页时起点页向右退出、目标页从左侧进入，
  // 否则会播放成向右翻的动画。
  function sheetVisual(i: number): { transform: string; z: number; cls: string; origin?: string } {
    const mode = settings.pageMode
    const dir = anim.dir
    const moving = anim.origin >= 0
    const isOrigin = moving && i === anim.origin
    const isCur = i === page
    const resting = (i - page) * 100
    const vertical = mode === 'coverVertical' || mode === 'slideVertical'
    const tx = (v: number) => `translate${vertical ? 'Y' : 'X'}(${v}%)`

    if (mode === 'scrollChapter' || mode === 'scrollContinuous') {
      return { transform: 'translateY(0)', z: isCur ? 2 : 1, cls: '' }
    }
    if (mode === 'none') return { transform: tx(resting), z: isCur ? 2 : 1, cls: '' }
    if (mode === 'fade') {
      if (isOrigin && !isCur) return { transform: tx(0), z: 4, cls: 'pg-fade-out' }
      if (isCur && moving) return { transform: tx(0), z: 5, cls: 'pg-fade-in' }
      return { transform: tx(resting), z: isCur ? 5 : 2, cls: '' }
    }
    if (mode === 'slide' || mode === 'slideVertical') {
      // 平移：起点页朝翻页反方向退出，目标页由 resting(±100%) 滑入 0。
      if (isOrigin && !isCur) return { transform: tx(-dir * 100), z: 2, cls: '' }
      return { transform: tx(isCur ? 0 : resting), z: isCur ? 3 : 2, cls: '' }
    }
    if (mode === 'cover' || mode === 'coverVertical') {
      // 覆盖：起点页静止在下层，目标页从进入侧滑到 0 并盖住。
      if (isOrigin) return { transform: tx(0), z: 4, cls: '' }
      if (isCur && moving) return { transform: tx(0), z: 6, cls: dir === -1 ? 'pg-enter pg-enter-back' : 'pg-enter' }
      return { transform: tx(isCur ? 0 : resting), z: isCur ? 6 : 1, cls: '' }
    }
    // simulate 仿真：起点页绕进入侧的对边 3D 卷起，方向不同则旋转轴与旋转角相反。
    if (isOrigin && !isCur) {
      return {
        transform: tx(-dir * 100) + ` rotateY(${dir === 1 ? -62 : 62}deg)`,
        z: 8,
        cls: dir === -1 ? 'pg-leave pg-leave-back' : 'pg-leave',
        origin: dir === 1 ? 'left center' : 'right center'
      }
    }
    return { transform: tx(isCur ? 0 : resting), z: isCur ? 5 : 2, cls: '' }
  }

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
    <div className={pageClass} ref={viewportRef} style={{ background: theme.bg, color: theme.fg, filter: `brightness(${settings.brightness})`, ...readerVars }}>
      {/* 顶部返回箭头与底部菜单同步显示：仅在 chrome 时出现 */}
      {chrome && (
        <div className="reader-top reader-top-floating" onClick={e => e.stopPropagation()}>
          <button className="icon-btn reader-top-back" onClick={leaveReader} aria-label="返回">‹</button>
          <span className="reader-top-title">{bookName || '读书'}{chapters[idx]?.chapterName ? ' · ' + chapters[idx].chapterName : ''}</span>
          <button className="icon-btn" onClick={() => setPanel(panel === 'toc' ? 'none' : 'toc')}>☰</button>
        </div>
      )}

      {error && <div className="error reader-message">{error}</div>}
      {loading && <div className="loading reader-message">加载正文…</div>}

      <div className={'page-track page-track-' + settings.pageMode}>
        {displayPages.map((html, i) => {
          const v = sheetVisual(i)
          // 只渲染当前页与动画相关页，避免整章几十页同时挂载拖慢渲染。
          // key 必须稳定（仅用 i），否则重新挂载会丢失 CSS transition 的起始状态。
          const keep = i === page || (anim.origin >= 0 && i === anim.origin) || (anim.origin >= 0 && i === page - 1) || (anim.origin >= 0 && i === page + 1)
          if (!keep) return null
          return (
            <div
              key={i}
              className={'pg ' + v.cls}
              style={{
                transform: v.transform, WebkitTransform: v.transform, zIndex: v.z,
                transformOrigin: v.origin,
                fontSize: settings.fontSize + 'px', lineHeight: settings.lineHeight, fontFamily: fontCss
              }}
            >
              <div className="page-sheet">
                <article className="article" dangerouslySetInnerHTML={{ __html: html }} />
              </div>
            </div>
          )
        })}
      </div>

      {/* 隐藏测量容器：与正文同宽同 padding，用于按屏切分段落 */}
      <div className="page-measure" ref={measureRef} style={{ fontSize: settings.fontSize + 'px', lineHeight: settings.lineHeight, fontFamily: fontCss }} />

      <div className="page-tap page-tap-left" onClick={() => handleTap('left')} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} aria-label="上一页" />
      <div className="page-tap page-tap-center" onClick={() => handleTap('center')} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} aria-label="显示或隐藏控制栏" />
      <div className="page-tap page-tap-right" onClick={() => handleTap('right')} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} aria-label="下一页" />

      {/* 爱阅记页码 widget：常显，左下章节名 / 右下「页码 / 总页」，上一章下一章同栏 */}
      {chapters.length > 0 && (
        <div className="reader-page-bar" onClick={e => e.stopPropagation()}>
          <button className="reader-chapter-btn" disabled={idx <= 0} onClick={() => go(idx - 1, true)}>‹</button>
          <span className="reader-page-status">
            <small className="reader-page-chapter">{chapters[idx]?.chapterName || ''}</small>
            <small className="reader-page-extra">
              {String(clock.getHours()).padStart(2, '0')}:{String(clock.getMinutes()).padStart(2, '0')}
              {battery !== null ? ' · ' + battery + '%' : ''}
            </small>
          </span>
          <span className="reader-page-fraction">{page + 1}<em>/</em>{pageCount}</span>
          <button className="reader-chapter-btn" disabled={idx >= chapters.length - 1} onClick={() => go(idx + 1)}>›</button>
        </div>
      )}

      {chrome && (
        <div className="reader-chrome" onClick={e => e.stopPropagation()}>
          <div className="chrome-grid">
            <button className={panel === 'toc' ? 'on' : ''} onClick={() => setPanel(panel === 'toc' ? 'none' : 'toc')}>
              <i className="ci">☰</i><span>目录</span>
            </button>
            <button onClick={toggleDayNight}>
              <i className="ci">{settings.theme === 'night' ? '☀' : '☾'}</i><span>{settings.theme === 'night' ? '白天' : '夜间'}</span>
            </button>
            <button onClick={leaveReader}>
              <i className="ci">‹</i><span>返回</span>
            </button>
            <button className={panel === 'settings' ? 'on' : ''} onClick={() => setPanel(panel === 'settings' ? 'none' : 'settings')}>
              <i className="ci">Aa</i><span>字体</span>
            </button>
            <button className={panel === 'theme' ? 'on' : ''} onClick={() => setPanel(panel === 'theme' ? 'none' : 'theme')}>
              <i className="ci">◐</i><span>主题</span>
            </button>
            <button className={panel === 'layout' ? 'on' : ''} onClick={() => setPanel(panel === 'layout' ? 'none' : 'layout')}>
              <i className="ci">▤</i><span>布局</span>
            </button>
            <button className={panel === 'flip' ? 'on' : ''} onClick={() => setPanel(panel === 'flip' ? 'none' : 'flip')}>
              <i className="ci">⇄</i><span>翻页</span>
            </button>
            <button onClick={() => patch({ brightness: settings.brightness <= 0.7 ? 1 : 0.65 })}>
              <i className="ci">☼</i><span>亮度</span>
            </button>
            <button onClick={() => { setChrome(false); setPanel('none'); if (bookUrl) window.history.back() }}>
              <i className="ci">⌂</i><span>书架</span>
            </button>
          </div>
          <div className="chrome-brightness">
            <span>☾</span>
            <input type="range" min="0.45" max="1" step="0.01" value={settings.brightness} onChange={e => patch({ brightness: Number(e.target.value) })} />
            <span>☀</span>
          </div>

          {panel === 'toc' && (
            <div className="reader-panel" ref={tocRef}>
              <div className="panel-head">
                <span>目录 <span className="muted">共 {chapters.length} 章</span></span>
                <button className="toc-order-btn" onClick={() => patch({ invertChapter: !settings.invertChapter })}>
                  {settings.invertChapter ? '倒序 ↓' : '正序 ↑'}
                </button>
              </div>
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
                <span>版式</span>
                <div className="preset-row">
                  {LAYOUT_PRESETS.map(p => (
                    <button key={p.name} className={settings.layoutPreset === p.name ? 'on' : ''} onClick={() => applyPreset(p)}>{p.name}</button>
                  ))}
                </div>
              </div>
              <div className="set-line">
                <span>布局</span>
                <button className="on" onClick={() => setPanel('layout')}>修改阅读布局配置</button>
              </div>
              <div className="set-line">
                <span>主题</span>
                <button className="on" onClick={() => setPanel('theme')}>阅读主题</button>
              </div>
            </div>
          )}

          {panel === 'flip' && (
            <div className="reader-panel settings-panel">
              <div className="panel-head">翻页方式</div>
              <div className="mode-grid">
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
                  <button key={t.key} className={settings.theme === t.key ? 'on' : ''} onClick={() => {
                    const dark = t.key === 'night' || t.key === 'colorful' || t.key === 'deepcyan'
                    patch({ theme: t.key, globalNight: dark } as Partial<Settings>)
                  }}>
                    <i style={{ background: t.bg, color: t.fg, borderColor: t.sub }}>Aa</i><small>{t.label}</small>
                  </button>
                ))}
              </div>
              <button className="btn theme-back" onClick={() => setPanel('settings')}>返回设置</button>
            </div>
          )}

          {panel === 'layout' && (
            <div className="reader-panel layout-panel">
              <div className="panel-head">修改阅读布局配置</div>
              <div className="layout-group">常规</div>
              <div className="layout-card">
                <div className="set-line">
                  <span>字体名称</span>
                  <div className="layout-fonts">
                    {FONTS.map(f => (
                      <button key={f.key} className={settings.fontName === f.key ? 'on' : ''} onClick={() => patch({ fontName: f.key })}>{f.label}</button>
                    ))}
                  </div>
                </div>
                <div className="set-line">
                  <span>状态栏常显</span>
                  <button className={'layout-switch' + (settings.showStatusBar ? ' on' : '')} onClick={() => patch({ showStatusBar: !settings.showStatusBar })}><i /></button>
                </div>
              </div>
              <div className="layout-group">大标题 <small>每章第一页最前面显示的标题</small></div>
              <div className="layout-card">
                <div className="set-line">
                  <span>首页显示标题</span>
                  <button className={'layout-switch' + (settings.showTitle ? ' on' : '')} onClick={() => patch({ showTitle: !settings.showTitle })}><i /></button>
                </div>
                {([
                  ['字号', 'titleSize', 16, 36, 1],
                  ['加粗', 'titleBold', 0, 2, 1],
                  ['字间距', 'letterSpacing', -1, 4, 0.5],
                  ['上边距', 'padTop', 0, 40, 2],
                  ['正文距', 'paraGap', 0, 60, 2]
                ] as const).map(([label, key, min, max, step]) => (
                  <div className="set-line layout-slider" key={key}>
                    <span>{label}</span>
                    <input
                      type="range" min={min} max={max} step={step} value={settings[key]}
                      onChange={e => patch({ [key]: Number(e.target.value) } as Partial<Settings>)}
                    />
                    <button onClick={() => patch({ [key]: Math.min(max, Number(settings[key]) + step) } as Partial<Settings>)}>+</button>
                    <b>{settings[key]}</b>
                  </div>
                ))}
              </div>
              <div className="layout-actions">
                <button className="btn" onClick={() => setPanel('settings')}>取消</button>
                <button className="btn" onClick={() => patch({
                  titleSize: defaultSettings.titleSize, titleBold: defaultSettings.titleBold,
                  letterSpacing: defaultSettings.letterSpacing, padTop: defaultSettings.padTop,
                  paraGap: defaultSettings.paraGap, showTitle: defaultSettings.showTitle,
                  showStatusBar: defaultSettings.showStatusBar
                })}>还原</button>
                <button className="btn primary" onClick={() => setPanel('settings')}>完成</button>
              </div>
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
