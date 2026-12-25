import {terminateTtsText,splitTtsText,splitTtsTextWithRoles,roleMapStorageKey,loadRoleMap,saveRoleMap,type RoleState} from '../reader/Speech'
import {decorateContent} from '../reader/Notes'
import {THEMES,FONTS,LAYOUT_PRESETS,PAGE_MODES,type LayoutPreset} from '../reader/Typography'
import {LayoutExtras,Gestures,Status,useFont,formatBody,replaceText} from '../reader/Preferences'
import {Catalog} from '../components/Catalog'
import {metric} from '../health'
import {useMedia} from '../reader/Media'
import {gesture,tapAction} from '../reader/Gesture'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { contentCache, getContentChain, getToc, searchWithProgress, type Chapter, type ContentResult, type SearchBook, type SourceSearchState } from '../api'
import { getAppConfig, useAppConfig } from '../app-config'
import {
  checkNeuralTts, getDefaultVoiceSid, getModelUrl, getNeuralStatus, getNeuralVoices, getSelectedModelId,
  playNeural, prepareNeuralTts, setSelectedModelId, stopNeuralTts, subscribeNeuralStatus, synthNeural,
  type NeuralTtsStatus, type NeuralVoice
} from '../neural-tts'
import {
  cloudAvailable, getCloudDefaultSid, getCloudVoices, getPreferredEngine, prefetchCloud, prefetchChapterBatch,
  rateToPercent, setPreferredEngine, speakCloud, stopCloud, syncCloudToken, unlockAudioAutoplay, type TtsEngine
} from '../cloud-tts'
import {
  addNote, addReadingTime, addToShelf, defaultSettings, getChapterNotes, loadNotes, saveNotes,
  loadSettings, loadShelf, markChapterBaseline, removeNote, saveSettings,
  switchShelfSource, updateNote, updateProgress,
  type FontName, type Note, type NoteColor, type PageMode, type Settings, type ThemeName
} from '../store'
import { readBody, localHtml } from '../library'
import { Icon } from '../components/Icon'
import { pushPageDiag } from '../pagination-log'

import { parseLocalChapters, CHAPTER_TITLE_RE, type LocalChapter } from '../chapters'

// 书源正文常在章节开头带一个孤立标点段落（如单独的引号、破折号），
// 排版上多占一行，端侧 Kokoro 又会因 OOV 无 token 返回空音频导致听书中断。
// 在正文渲染前统一剔除这类无发音内容的 <p>，显示与朗读同时干净。
function stripPunctuationOnlyParagraphs(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const speakable = /[\u3400-\u9fffA-Za-z0-9\u3040-\u30ff\uac00-\ud7af]/
  let changed = false
  Array.from(doc.body.querySelectorAll('p')).forEach(p => {
    const text = (p.textContent || '').replace(/\s+/g, '').trim()
    if (text && !speakable.test(text)) { p.remove(); changed = true }
  })
  return changed ? doc.body.innerHTML : html
}

import { splitOversized, fillRemaining, locateTextPoint, sliceParagraph } from '../paginate'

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
  const sourceId = params.get('sourceId') || ''
  const initialIdx = Math.max(0,Number(urlIdx)||0)
  const [saved] = useState(()=>loadShelf().find(x=>x.url===bookUrl && x.lastReadUrl===initialUrl))
  const anchor = useRef<number|undefined>(params.has('offset') ? Number(params.get('offset')) : saved?.offset)
  const ratio = useRef(params.has('ratio')?Number(params.get('ratio')):saved?.scrollRatio || 0)
  const starts = useRef<number[]>([])
  const [partial,setPartial]=useState(false)
  const [retry,setRetry] = useState(0)
  const [tocQuery,setTocQuery] = useState('')
  const [seek,setSeek] = useState<number|null>(null)
  const [previous,setPrevious] = useState<{idx:number;page:number;offset?:number;ratio:number}|null>(null)
  const [marks,setMarks] = useState(()=>loadNotes().filter(n=>n.bookUrl===bookUrl && n.bookmark))

  const isLocal = bookUrl.startsWith('local://')
  // 续读：URL 未显式指定页码时，从书架读取上次保存的页（章节由 initialUrl 定位）。
  const savedPage = urlPage !== null ? Number(urlPage) || 0 : (saved?.lastPage || 0)

  const [chapters, setChapters] = useState<Chapter[]>([])
  const [idx, setIdx] = useState(initialIdx)
  const [data, setData] = useState<ContentResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [toast, setToast] = useState('')
  const toastTimer = useRef<number | null>(null)
  // 后 3 章预取：每章只发起一次，且必须等当前章首屏渲染完成后才开始。
  const prefetchedRef = useRef<string>('')
  const prefetchTimerRef = useRef<number | null>(null)
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  const layoutStart = useRef<Settings|null>(null)
  useEffect(()=>{
    const refresh=()=>setSettings(loadSettings())
    window.addEventListener('reader-appearance',refresh)
    return ()=>window.removeEventListener('reader-appearance',refresh)
  },[])
  const [chrome, setChrome] = useState(false)
  const [panel, setPanel] = useState<'none' | 'toc' | 'settings' | 'theme' | 'layout' | 'flip' | 'brightness' | 'source' | 'tts' | 'notes'>('none')
  // 听书：端侧神经 TTS（Kokoro）逐段合成；倍速、定时、音色、起点在本地状态维护。
  const [tts, setTts] = useState<{ speaking: boolean; rate: number; minutes: number; scope: 'chapter' | 'page'; voice: number; roleRead: boolean }>(() => {
    let voice = getPreferredEngine() === 'cloud' ? getCloudDefaultSid() : getDefaultVoiceSid()
    try {
      const saved = Number(localStorage.getItem('zyyue.ttsSid.v1'))
      if (Number.isInteger(saved) && saved >= 0 && saved <= 102) voice = saved
    } catch { /* ignore */ }
    // 倍速优先取用户上次设置，未设置时走云端默认值。
    let rate = getAppConfig().ttsDefaultRate
    try {
      const savedRate = Number(localStorage.getItem('zyyue.ttsRate.v1'))
      if ([0.75, 1, 1.25, 1.5, 2].includes(savedRate)) rate = savedRate
    } catch { /* ignore */ }
    let roleRead = true
    try { roleRead = localStorage.getItem('zyyue.ttsRoleRead.v1') !== '0' } catch { /* ignore */ }
    return { speaking: false, rate, minutes: 0, scope: 'chapter', voice, roleRead }
  })
  const appConfig = useAppConfig()
  // 朗读引擎：云端神经语音默认，可手动切端侧；引擎决定音色表与播放链路。
  const [ttsEngine, setTtsEngine] = useState<TtsEngine>(() => getPreferredEngine())
  const ttsEngineRef = useRef<TtsEngine>(ttsEngine)
  // 当前选中端侧模型（本地持久化）；音色表随引擎/模型变化。
  const [ttsModel, setTtsModel] = useState<string>(() => getSelectedModelId())
  const voices: NeuralVoice[] = useMemo(() => {
    if (ttsEngine === 'cloud') return getCloudVoices()
    const m = appConfig.ttsModels.find(x => x.id === ttsModel)
    return m ? m.voices : appConfig.ttsVoices
  }, [appConfig, ttsModel, ttsEngine])
  const [neural, setNeural] = useState<NeuralTtsStatus>(() => getNeuralStatus())
  const [ttsActiveIdx, setTtsActiveIdx] = useState(-1)
  const sleepTimerRef = useRef<number | null>(null)
  // sid = 该句朗读使用的音色；分角色朗读时对话句用角色音色，旁白用默认音色。
  const ttsQueueRef = useRef<{ text: string; page: number; idx: number; sent: number; sid: number; sentText: string }[]>([])
  // 高亮定位：朗读队列的句文本已剥离引号/空白，渲染段落仍带引号。
  // 用「忽略引号与所有空白」的字符映射定位区间，避免句索引与原文切分不一致导致只高亮半句。
  const QUOTE_CHARS_RE = /[""“”‘’「」『』'']/
  function locateSentRange(raw: string, sentText: string): { from: number; to: number } | null {
    if (!sentText) return null
    const norm = (s: string) => Array.from(s).filter(c => !/\s/.test(c) && !QUOTE_CHARS_RE.test(c))
    const rc: string[] = []
    const idxMap: number[] = []
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i]
      if (/\s/.test(c) || QUOTE_CHARS_RE.test(c)) continue
      rc.push(c); idxMap.push(i)
    }
    const needle = norm(sentText)
    if (!needle.length || needle.length > rc.length) return null
    let start = -1
    outer: for (let i = 0; i + needle.length <= rc.length; i++) {
      for (let j = 0; j < needle.length; j++) if (rc[i + j] !== needle[j]) continue outer
      start = i; break
    }
    if (start < 0) return null
    const from = idxMap[start]
    const to = idxMap[start + needle.length - 1] + 1
    return { from, to }
  }
  const ttsPosRef = useRef(0)
  const ttsTokenRef = useRef(0)
  const ttsRateRef = useRef(tts.rate)
  const ttsVoiceRef = useRef(tts.voice)
  const ttsSpeakRef = useRef(false)
  useEffect(() => { flushReadingTime();ttsSpeakRef.current = tts.speaking }, [tts.speaking])
  // 划线笔记：本章笔记随章节切换刷新；选区浮条在用户长按/选中文字后出现。
  const [notes, setNotes] = useState<Note[]>([])
  const [pendingText, setPendingText] = useState('')
  const [noteDraft, setNoteDraft] = useState('')
  const [noteEditing, setNoteEditing] = useState(false)
  const [noteColor, setNoteColor] = useState<NoteColor>('yellow')
  // 长按选区只在正文内生效；selectionchange 监听依赖此 ref 锚点，避免误捕获笔记输入框里的选区。
  const articleRef = useRef<HTMLElement | null>(null)
  const selectionActiveRef = useRef(false)
  // 自定义逐字选区：iOS WKWebView 原生选字会弹系统菜单/蓝色手柄，正文保持
  // user-select:none，改由本应用把段落拆成字符 span 自行计算起止并绘制高亮。
  const selPRef = useRef<HTMLElement | null>(null)
  const selOriginalHtmlRef = useRef<string | null>(null)
  const selAnchorRef = useRef(0)
  const selFocusRef = useRef(0)
  const selectionModeRef = useRef(false)
  // 笔记浮条打开后，抓住首/尾光标拖动微调选区；记录当前正被拖动的一端。
  const dragHandleRef = useRef<'start' | 'end' | null>(null)
  // 阅读计时：每 15 秒累计一次，离开页面/切后台时补写，避免频繁写 localStorage。
  const elapsedRef = useRef(0)
  const lastTickRef = useRef(Date.now())
  // 换源：按书名搜索全部启用书源，列出各源的同名书，切换后按章节名智能定位。
  const [sourceBooks, setSourceBooks] = useState<SearchBook[]>([])
  const [sourceStates, setSourceStates] = useState<SourceSearchState[]>([])
  const [sourceLoading, setSourceLoading] = useState(false)

  // 物理分页：正文按段落切分为多屏，每屏独立成页，横向滑动切换。
  const [pages, setPages] = useState<string[]>([])
  const [page, setPage] = useState(0)
  // 翻页动画：origin 为动画起始页，dir 为翻页方向（1 下一页 / -1 上一页），
  // seq 递增以触发 CSS 过渡；动画结束后归位。方向必须参与视觉计算，
  // 否则点击左侧回上一页时仍会播放向右翻的动画。
  const [anim, setAnim] = useState<{ origin: number; dir: -1 | 1; seq: number }>({ origin: -1, dir: 1, seq: 0 })
  const animTimer = useRef<number | null>(null)
  useEffect(() => () => {
    if (animTimer.current) window.clearTimeout(animTimer.current)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
  }, [])
  const [viewport, setViewport] = useState({ w: 0, h: 0 })
  // 字体就绪计数器：内置字体异步加载会改变段落折行与高度，必须作为分页依赖强制重排。
  const [fontEpoch, setFontEpoch] = useState(0)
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
  // 分页结果缓存：同一章在「首次打开」与「翻章回来」两条路径下，DOM 测量状态
  // （字体就绪、safe-area 注入、两段式 setData）可能不同，导致同一内容被分出
  // 两种页面——首屏铺满、返回留白。缓存以「内容 + 版式 + 字体就绪轮次」为键，
  // 命中即复用首次结果，保证同一章分页确定性；字体就绪后 fontEpoch 变化自然失效。
  const pagesCacheRef = useRef<Map<string, string[]>>(new Map())
  const chapterPercent = (i: number) => chapters.length ? ((i + 1) / chapters.length) * 100 : 0

  useEffect(() => {
    if (!bookUrl) return
    let alive = true
    if (isLocal) {
      const book = loadShelf().find(b => b.url === bookUrl)
      setLoading(true)
      setError('')
      void (async () => {
        const text = book && await readBody(book)
        if (!alive) return
        if (!text) throw new Error('本机没有这本书的正文，请重新导入原文件')
        const list = parseLocalChapters(text, bookUrl,book?.titlePattern)
        const found = list.findIndex(c => c.chapterUrl === initialUrl)
        setIdx(found >= 0 ? found : Math.min(initialIdx,list.length-1))
        setChapters(list)
      })().catch(e => { if (alive) { setError(String(e));setLoading(false) } })
      return () => { alive=false }
    }
    void getToc(bookUrl, sourceId).then(t => {
      if (!alive) return
      setChapters(t.chapters)
      // 阅读时刷新章节基线：更新检测以此为对比起点，避免把已读到的章节误报为「有更新」。
      if (t.chapters.length) markChapterBaseline(bookUrl, t.chapters.length, t.chapters[t.chapters.length - 1].chapterName)
      // 续读定位：URL 未带 idx 时，按上次阅读章节 URL 找到对应目录序号。
      if (urlIdx === null && initialUrl) {
        const found = t.chapters.findIndex(c => c.chapterUrl === initialUrl)
        if (found >= 0) setIdx(found)
      }
      if (!t.chapters.length) throw new Error('目录为空')
    }).catch(() => {
      if (!alive) return
      if (initialUrl && initialUrl !== bookUrl) {
        setChapters([{chapterUrl:initialUrl,chapterName:saved?.lastReadName || '上次阅读'}])
        setIdx(0)
        showToast('目录暂不可用，已打开上次阅读的章节')
      } else { setLoading(false);setError('目录加载失败，请重试或换源') }
    })
    return () => { alive = false }
  }, [bookUrl, isLocal, initialUrl, urlIdx, sourceId,retry])

  const current = chapters[idx]
  const targetUrl = current?.chapterUrl || initialUrl

  useEffect(() => {
    if (!targetUrl || (!current && (isLocal || initialUrl===bookUrl))) return
    let alive = true
    setLoading(true)
    setPartial(false)
    setError('')
    // 页码恢复统一交给分页 effect 消费 pendingPageRef，此处不再重置 page，
    // 否则目录加载导致 current/idx 变化时会把已恢复的页码清成 0。
    if (isLocal) {
      const local = current as LocalChapter | undefined
      const html = localHtml(local?.content || '')
      setData({ title: local?.chapterName || '正文', content: html, nextUrl: '' })
      setLoading(false)
      return
    }
    function checkChapter(d:ContentResult){
      const expected=chapterNo(current?.chapterName||'')
      const got=chapterNo(d.title)
      const previous=contentCache.get(chapters[idx-1]?.chapterUrl)
      if((got&&expected&&got!==expected)||(previous&&previous.content===d.content))showToast('疑似错章或重复章节，请检查目录或换源')
    }
    const cached = contentCache.get(targetUrl)
    if (cached) {
      checkChapter(cached)
      metric('内存命中')
      setData(cached)

      setLoading(false)
      return
    }
    // 两段式加载：第一页到达即渲染并关闭「加载正文…」，后续分页后台补全。
    // 慢章不再让用户对着空白页等待全部 5 页串行拉完。
    void getContentChain(targetUrl, sourceId, first => {
      if (anchor.current || pendingPageRef.current) return
      if (!alive) return
      setPartial(true)
      setData(first)
      setLoading(false)
    })
      .then(d => {
        if (!alive) return
        checkChapter(d)
        contentCache.set(targetUrl, d)
        setPartial(false)
        setData(d)

      })
      .catch(e => { if (alive) {autoListen.current=false;setError(String((e as Error).message || e))} })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [targetUrl, bookUrl, current, chapters.length, idx, isLocal, sourceId, retry])

  // 预缓存当前章之后的 3 章（朗读连续性的关键），延迟发起以免与当前章抢占网络。
  // 内容到达后：若正在云端朗读，立即把这章的句子批量预合成到音频缓存，翻章即可无缝续读。
  // 当前章首屏已渲染（不再 loading 且 data 到位）才允许预取；
  // 依赖用布尔 ready 而非 data 对象身份，避免首屏→完整内容更新时重跑并清掉定时器。
  const prefetchReady = !partial && !loading && !!data && !!targetUrl
  useEffect(() => {
    if (isLocal || chapters.length === 0 || !prefetchReady) return
    if (prefetchedRef.current === targetUrl) return
    prefetchedRef.current = targetUrl
    let alive = true
    const net = (navigator as Navigator & {connection?:{saveData?:boolean;effectiveType?:string}}).connection
    const slow = net?.saveData || net?.effectiveType?.includes('2g')
    const targets = [...chapters.slice(idx+1,idx+(slow?2:6)),...(slow?[]:chapters.slice(Math.max(0,idx-2),idx))].filter(c=>!contentCache.has(c.chapterUrl))
    const applyChapterAudio = (d: ContentResult) => {
      if (!ttsSpeakRef.current || ttsEngineRef.current !== 'cloud' || !cloudAvailable()) return
      const doc = new DOMParser().parseFromString(d.content, 'text/html')
      const items: { text: string; sid: number; ratePct: number }[] = []
      const baseSid = ttsVoiceRef.current
      const ratePct = rateToPercent(ttsRateRef.current)
      Array.from(doc.body.querySelectorAll('p')).forEach(p => {
        const text = terminateTtsText((p.textContent || '').replace(/\s+/g, ' ').trim())
        if (!text || !/[\u3400-\u9fffA-Za-z0-9]/.test(text)) return
        splitTtsText(text).forEach(t => items.push({ text: t, sid: baseSid, ratePct }))
      })
      if (items.length) prefetchChapterBatch(items.slice(0,4).map(i=>({...i,text:replaceText(i.text,settings.dictionary)})))
    }
    // 已在缓存的后 3 章也要补一次音频预合成（内容先于朗读到达的情况）。
    const cachedTargets = chapters.slice(idx + 1, idx + 4).filter(c => contentCache.has(c.chapterUrl))
    if (prefetchTimerRef.current) window.clearTimeout(prefetchTimerRef.current)
    prefetchTimerRef.current = window.setTimeout(() => {
      void (async () => {
        for (const c of cachedTargets) {
          if (!alive) break
          const d = contentCache.get(c.chapterUrl)
          if (d) applyChapterAudio(d)
        }
        // 并发上限 2：既加快后 3 章到位，又不把当前章分页通道挤满。
        for (let i = 0; i < targets.length; i += 2) {
          if (!alive) break
          const batch = targets.slice(i, i + 2)
          await Promise.all(batch.map(async c => {
            try {
              const d = await getContentChain(c.chapterUrl, sourceId)
              if (!alive) return
              contentCache.set(c.chapterUrl, d)
              applyChapterAudio(d)
            } catch {
              // 预取失败不影响当前阅读，翻章时会重新请求。
            }
          }))
        }
      })()
    }, 350)
    return () => { alive = false }
  }, [idx, chapters, isLocal, prefetchReady, targetUrl,sourceId])

  // 追踪视口尺寸，屏幕旋转或窗口变化时重新分页。
  // 测量容器与 page-sheet 使用完全相同的 CSS 变量（--reader-pad-*），
  // 因此 measure 的可视高度即正文可用高度，超出即分页，正文不会越过页码栏。
  useLayoutEffect(() => {
    const vp = viewportRef.current
    const measureEl = measureRef.current
    if (!vp || !measureEl) return
    const measure = () => {
      const cs = window.getComputedStyle(measureEl)
      // 留 8px 安全余量：测量与渲染的亚像素取整、末段 margin 会让末行贴边，
      // 少排一行确保任何页的末行都完整落在页码栏上方，不被 overflow:hidden 裁切。
      const innerH = Math.max(120, measureEl.clientHeight - parseFloat(cs.paddingTop || '0') - parseFloat(cs.paddingBottom || '0') - 8)
      const w = vp.clientWidth
      // 数值相同就返回同一对象，避免 measure 抖动引起无意义的重渲染/重分页。
      // 关键：分页缓存键含 w 不含 h——高度抖动（safe-area/字体）不清缓存，
      // 才能真正消除「首次铺满、翻章回来按另一高度重算导致留白」；旋转屏改 w 自然失效。
      setViewport(prev => (prev.w === w && prev.h === innerH) ? prev : { w, h: innerH })
    }
    measure()
    // 内置思源字体异步加载完成后会改变行高与折行，必须重新测量并重排。
    // 关键：字体加载同时改变 article.scrollHeight（折行），viewport.h 不变，
    // 若只 setViewport（数值相同）分页 effect 不会重跑，末行就被 overflow:hidden 裁切。
    // 故字体就绪后额外递增 fontEpoch，强制分页 effect 用已加载字体重新计算。
    let alive = true
    if (typeof document !== 'undefined' && (document as Document & { fonts?: FontFaceSet }).fonts) {
      void (document as Document & { fonts: FontFaceSet }).fonts.ready.then(() => {
        if (alive) { measure(); setFontEpoch(e => e + 1) }
      })
    }
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    ro?.observe(vp)
    // 观察测量容器自身：iOS 的 --safe-top/--safe-bottom 异步注入会改变 page-measure
    // 的 padding（可用高度随之变化），但父容器 vp 尺寸不变，只观察 vp 捕获不到。
    // 这正是「首次打开铺满、翻章回来留白」的根因——分页按不同可用高度算了两次。
    ro?.observe(measureEl)
    window.addEventListener('resize', measure)
    return () => { alive = false; ro?.disconnect(); window.removeEventListener('resize', measure) }
  }, [])

  // 两种上下滑动模式都使用整章垂直滚动；连续模式额外拼接下一章正文。
  // 笔记高亮在此处注入统一正文：分页测量与最终渲染都基于 highlightedContent，
  // <mark> 仅改变背景色不改变行高，正文不越界红线不受影响。
  const highlightedContent = useMemo(
    () => (data ? decorateContent(formatBody(stripPunctuationOnlyParagraphs(data.content),settings), notes) : ''),
    [data,notes,settings.replaceRules,settings.scriptMode]
  )

  const isScrollMode = settings.pageMode === 'scrollChapter' || settings.pageMode === 'scrollContinuous'
  const isContinuous = settings.pageMode === 'scrollContinuous'

  const custom=useFont(settings.customFont)
  const spread=!isScrollMode&&settings.spread&&viewport.w>=900&&viewport.w>viewport.h
  // 把正文按段落切分成"一屏一页"。
  // 测量容器与 page-sheet 完全同构：同样的 --reader-pad-*、同样的 article 包裹、同样的字体；
  // 因此 scrollHeight 超过可用高度即判定越界，正文不可能越过底部页码栏（红线）。
  useLayoutEffect(() => {
    if (!highlightedContent) { setPages([]); return }
    if (isScrollMode) { setPages([highlightedContent]); setPage(0);pageRef.current=0; return }
    const measure = measureRef.current
    if (!measure || !viewport.h) return
    // 页码恢复统一入口：首次打开/翻章回来两条路径共用，避免缓存命中时漏掉续读定位。
    const applyPages = (result: string[]) => {
      setPages(result)
      const scratch = document.createElement('div')
      let total = 0
      starts.current = result.map(html=>{
        const at=total
        scratch.innerHTML=html
        total+=(scratch.textContent||'').length
        return at
      })
      const target = pendingPageRef.current === 'end' ? result.length-1 :
        anchor.current !== undefined ? Math.max(0,starts.current.filter(x=>x<=anchor.current!).length-1) :
        Math.max(0,Math.min(pendingPageRef.current ?? pageRef.current,result.length-1))
      if (current) {
        if (anchor.current===undefined || anchor.current>=total) anchor.current=starts.current[target]
        pendingPageRef.current=null
        updateProgress(bookUrl,current,chapterPercent(idx),target,anchor.current)
      }
      pageRef.current=target
      setPage(target)
    }
    // 版式和可用高度变化后按原文位置重新排版。
    const cacheKey = [
      highlightedContent,spread,settings.padRight,settings.titleGap,custom, fontEpoch, viewport.w, viewport.h, settings.padX, settings.fontWeight, settings.titleSize, settings.titleBold,
      settings.fontSize, settings.lineHeight, settings.fontName, settings.showTitle,
      settings.textAlign, settings.firstLineIndent, settings.paraGap, settings.letterSpacing,
      settings.padTop, settings.showStatusBar
    ].join('\u0001')
    const writeDiag = (pages: string[], hit: 0 | 1, split: number, nosplit: number) => {
      pushPageDiag({
        t: Date.now(), ch: chapters[idx]?.chapterName || '', vh: viewport.h, w: viewport.w,
        fe: fontEpoch, hit, pages: pages.length,
        sizes: pages.map(p => (p.match(/<p[ >]/g) || []).length), split, nosplit
      })
    }
    const hit = pagesCacheRef.current.get(cacheKey)
    if (hit) { writeDiag(hit, 1, 0, 0); applyPages(hit); return }
    // 在测量容器里放一个与正文完全一致的 article，保证 p 的缩进/段距/首行样式一致。
    let box = measure.querySelector('article')
    if (!box) { measure.innerHTML = '<article class="article"></article>'; box = measure.firstElementChild as HTMLElement }
    const article = box as HTMLElement
    const doc = new DOMParser().parseFromString(highlightedContent, 'text/html')
    const rawBlocks: string[] = []
    Array.from(doc.body.children).forEach((el, i) => {
      const isTitle = el.tagName==='P' && CHAPTER_TITLE_RE.test((el.textContent || '').trim())
      if (isTitle) {
        // 爱阅记「首页显示标题」关闭时，去掉本章第一个标题段。
        if (!settings.showTitle && i === 0) return
        el.classList.add('chapter-title')
      }
      rawBlocks.push(el.outerHTML)
    })
    const blocks: string[] = []
    let aborted=false
    const calculate=async()=>{
    let frame=performance.now()
    for (const raw of rawBlocks) {
      blocks.push(...splitOversized(raw, article, viewport.h))
      if(performance.now()-frame>14){await new Promise(requestAnimationFrame);if(aborted)return;frame=performance.now()}
    }
    article.innerHTML = ''
    const single: string[] = []
    let currentParts: string[] = []
    let diagSplit = 0
    let diagNoSplit = 0
    for (const block of blocks) {
      if(performance.now()-frame>14){await new Promise(requestAnimationFrame);if(aborted)return;frame=performance.now()}
      article.insertAdjacentHTML('beforeend', block)
      if (article.scrollHeight > viewport.h && currentParts.length) {
        // 先把放不下的段落拆到当前页剩余空间，能填则填，消除页底大片空白。
        const split = fillRemaining(block, article, viewport.h)
        if(!split&&currentParts.length>1&&currentParts[currentParts.length-1].includes('chapter-title')){
          const title=currentParts.pop()!
          single.push(currentParts.join(''))
          article.innerHTML=title+block
          if(article.scrollHeight<=viewport.h){currentParts=[title,block];continue}
          single.push(title);currentParts=[block];article.innerHTML=block;continue
        }
        if (split) {
          diagSplit++
          currentParts.push(split.head)
          single.push(currentParts.join(''))
          currentParts = [split.tail]
          article.innerHTML = ''
          article.insertAdjacentHTML('beforeend', split.tail)
        } else {
          diagNoSplit++
          single.push(currentParts.join(''))
          currentParts = [block]
          article.innerHTML = ''
          article.insertAdjacentHTML('beforeend', block)
        }
      } else {
        currentParts.push(block)
      }
    }
    if (currentParts.length) single.push(currentParts.join(''))
    if(!single.length)single.push(highlightedContent)
    const result:string[]=[]
    for(let i=0;i<single.length;i+=spread?2:1){
      result.push(spread?'<section>'+single[i]+'</section><section>'+(single[i+1]||'')+'</section>':single[i])
    }
    article.innerHTML = ''
    pagesCacheRef.current.set(cacheKey, result)
    // 缓存上限：长时间连读会累积每章一份，限制 60 章防止内存无界增长。
    if (pagesCacheRef.current.size > 60) {
      const oldest = pagesCacheRef.current.keys().next().value
      if (oldest !== undefined) pagesCacheRef.current.delete(oldest)
    }
    writeDiag(result, 0, diagSplit, diagNoSplit)
    applyPages(result)
    }
    void calculate().catch(()=>{if(!aborted)setError('排版失败，请调整字号或重试')})
    return ()=>{aborted=true}
  }, [highlightedContent, spread,settings.padRight,settings.titleGap,custom,viewport.h, viewport.w, fontEpoch, isScrollMode, settings.fontSize, settings.lineHeight, settings.fontName, settings.showTitle, settings.textAlign, settings.firstLineIndent, settings.paraGap, settings.letterSpacing, settings.padTop, settings.showStatusBar, settings.padX, settings.fontWeight,settings.titleSize,settings.titleBold,bookUrl,idx,current])

  // 上下滑动(连续)：把下一章正文拼到当前章后面，滚动到底即可连续阅读。
  const [continuousHtml, setContinuousHtml] = useState('')
  useEffect(() => {
    if (!isContinuous || !data || idx >= chapters.length - 1) { setContinuousHtml(''); return }
    if (isLocal) {setContinuousHtml(localHtml((chapters[idx+1] as LocalChapter).content || '')); return}
    const nextUrl = chapters[idx + 1].chapterUrl
    const cached = contentCache.get(nextUrl)
    if (cached) { setContinuousHtml(cached.content); return }
    let alive = true
    const timer = window.setTimeout(() => {
      void getContentChain(nextUrl, sourceId).then(d => {
        if (!alive) return
        contentCache.set(nextUrl, d)
        setContinuousHtml(d.content)
      }).catch(() => {})
    }, 200)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [isContinuous, data, idx, chapters, isLocal, sourceId])

  const displayPages = useMemo(
    () => (isScrollMode ? (highlightedContent ? [highlightedContent + (isContinuous && continuousHtml ? '<div class="next-section">'+formatBody(continuousHtml,settings)+'</div>' : '')] : []) : pages),
    [isScrollMode, isContinuous, continuousHtml, highlightedContent, pages,settings.replaceRules,settings.scriptMode]
  )
  const pageCount = displayPages.length

  const go = useCallback((next: number, atEnd = false) => {
    if (next < 0 || next >= chapters.length || next===idx) return
    // 翻章时停止当前章朗读，避免语音内容与章节脱节。
    void stopNeuralTts(); stopCloud()
    setTts(t => ({ ...t, speaking: false }))
    anchor.current=undefined
    ratio.current=atEnd?1:0
    setSeek(null)
    setContinuousHtml('')
    pendingPageRef.current = atEnd ? 'end' : 0
    setIdx(next)
    setData(null)
    setPages([])
    setAnim(a=>({...a,origin:-1}))
    setPanel('none')
    pageRef.current = 0
    setPage(0)
  }, [chapters.length,idx])

  function jump(next:number) {
    if(next===idx) {setPanel('none');setSeek(null);return}
    setPrevious({idx,page,offset:anchor.current,ratio:ratio.current})
    go(next)
  }

  function toggleMark() {
    if (!current) return
    const old=marks.find(m=>m.chapterUrl===current.chapterUrl && (isScrollMode?Math.abs((m.bookmark?.ratio||0)-ratio.current)<0.01:m.bookmark?.page===page))
    const next=old?removeNote(old.id):addNote({bookUrl,bookName,chapterUrl:current.chapterUrl,chapterName:current.chapterName,
      text:(articleRef.current?.textContent||'').slice(0,60), comment:'书签',color:'green',bookmark:{page,offset:anchor.current,ratio:isScrollMode?ratio.current:undefined}})
    setMarks(next.filter(n=>n.bookUrl===bookUrl && n.bookmark))
    showToast(old?'已移除书签':'已添加书签')
  }

  useLayoutEffect(()=>{
    if (!isScrollMode || !current || !highlightedContent) return
    const el=articleRef.current?.parentElement
    if(!el) return
    const max=()=>Math.max(0,el.scrollHeight-el.clientHeight)
    const limit=()=>el.querySelector<HTMLElement>('.next-section')?.offsetTop || max()
    if(!ratio.current && anchor.current) {
      const point=locateTextPoint(articleRef.current!,anchor.current)
      const range=document.createRange()
      range.setStart(point.node,point.offset);range.collapse(true)
      ratio.current=Math.min(1,Math.max(0,(range.getBoundingClientRect().top-el.getBoundingClientRect().top+el.scrollTop-52)/Math.max(1,limit())))
    }
    el.scrollTop=ratio.current * limit()
    pendingPageRef.current=null
    let timer=0
    const save=()=>{
      let n=0
      for(const p of Array.from(el.querySelectorAll('.article > p'))){
        if(p.getBoundingClientRect().bottom>50)break
        n+=(p.textContent||'').length
      }
      anchor.current=n
      updateProgress(bookUrl,current,chapterPercent(idx),0,n,ratio.current)
    }
    const onScroll=()=>{
      if(el.querySelector('.next-section') && el.scrollTop>=limit() && idx<chapters.length-1) {
        clearTimeout(timer)
        go(idx+1)
        return
      }
      ratio.current=el.scrollTop/Math.max(1,limit())
      clearTimeout(timer)
      timer=window.setTimeout(save,200)
    }
    save()
    el.addEventListener('scroll',onScroll)
    window.addEventListener('pagehide', save)
    return ()=>{el.removeEventListener('scroll',onScroll);window.removeEventListener('pagehide',save);clearTimeout(timer)}
  },[isScrollMode,current,highlightedContent,continuousHtml,idx,page])

  // ===== 阅读计时 =====
  const flushReadingTime = useCallback(() => {
    const secs = Math.floor(elapsedRef.current)
    if (secs > 0) {
      addReadingTime(bookUrl, bookName || '未命名', secs,ttsSpeakRef.current)
      elapsedRef.current -= secs
    }
    lastTickRef.current = Date.now()
  }, [bookUrl, bookName])

  useEffect(() => {
    if (!bookUrl) return
    lastTickRef.current = Date.now()
    const timer = window.setInterval(() => {
      if (!ttsSpeakRef.current && document.visibilityState !== 'visible') { lastTickRef.current = Date.now(); return }
      const now = Date.now()
      elapsedRef.current += Math.min(60, (now - lastTickRef.current) / 1000)
      lastTickRef.current = now
      if (elapsedRef.current >= 15) flushReadingTime()
    }, 1000)
    const onHide = () => { if (document.visibilityState === 'hidden') flushReadingTime() }
    document.addEventListener('visibilitychange', onHide)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onHide)
      flushReadingTime()
      void stopNeuralTts(); stopCloud()
      if (sleepTimerRef.current) window.clearTimeout(sleepTimerRef.current)
    }
  }, [bookUrl, flushReadingTime])

  // 章节切换时刷新本章笔记，并停止上一章朗读
  useEffect(() => {
    setNotes(bookUrl ? getChapterNotes(bookUrl, targetUrl) : [])
    setPendingText('')
    setNoteDraft('')
    setNoteEditing(false)
    restoreParagraph()
    selectionActiveRef.current = false
    longPressFired.current = false
    if (longPressTimer.current) { window.clearTimeout(longPressTimer.current); longPressTimer.current = null }
    ttsTokenRef.current += 1
    stopCloud()
    ttsQueueRef.current = []
    ttsPosRef.current = 0
    setTtsActiveIdx(-1)
    setTts(t => ({ ...t, speaking: false }))
  }, [bookUrl, targetUrl])

  // 端侧神经 TTS：进入阅读器检查插件与模型状态，并订阅下载/合成进度。
  useEffect(() => {
    const unsub = subscribeNeuralStatus(() => setNeural(getNeuralStatus()))
    void checkNeuralTts().then(s => setNeural(s))
    return unsub
  }, [])

  function buildTtsQueue(scope: 'chapter' | 'page', engine: TtsEngine = ttsEngineRef.current) {
    const q: { text: string; page: number; idx: number; sent: number; sid: number; sentText: string }[] = []
    const from = scope === 'page' ? pageRef.current : 0
    // 分角色音色池：按引擎直接取音色表，避免 setTtsEngine 异步更新导致用错音色。
    const narratorSid = ttsVoiceRef.current
    const list = engine === 'cloud'
      ? getCloudVoices()
      : (appConfig.ttsModels.find(x => x.id === ttsModel)?.voices || appConfig.ttsVoices)
    // 性别一致池：角色音色全部取与旁白相反性别（不足时回退全池），
    // 避免「忽男忽女」——同一角色即使被识别成多个称呼，也只会落在同性别音色之间。
    const narratorGender = list.find(v => v.sid === narratorSid)?.gender
    const opposite = list.filter(v => v.sid !== narratorSid && narratorGender && v.gender && v.gender !== narratorGender).map(v => v.sid)
    const voicePool = opposite.length ? opposite : list.map(v => v.sid).filter(s => s !== narratorSid)
    const rkey = roleMapStorageKey(bookUrl)
    const roleState: RoleState = { map: loadRoleMap(rkey), cursor: 0, lastSid: narratorSid, key: rkey }
    // cursor 从已分配数量继续，避免新角色与历史映射撞到同一个音色。
    roleState.cursor = roleState.map.size
    for (let pi = from; pi < pages.length; pi++) {
      const doc = new DOMParser().parseFromString(pages[pi] || '', 'text/html')
      const ps = Array.from(doc.body.querySelectorAll('p'))
      ps.forEach((p, idx) => {
        const text = terminateTtsText((p.textContent || '').replace(/\s+/g, ' ').trim())
        // Kokoro/VITS 词表不含纯标点/破折号/孤立引号：这类段落 tokenize 后为空，
        // 引擎返回 0 samples（iOS 报 synthesis failed Code=4），会让朗读在第 0 段直接中断。
        // 只把含实际可发音字符的段落入队，避免"点开始朗读没反应"。
        if (!text || !/[\u3400-\u9fffA-Za-z0-9\u3040-\u30ff\uac00-\ud7af]/.test(text)) return
        // 句读切分：本地引擎合成 76 字需 ~50 秒，整段 500 字会逼近 90 秒超时。
        // 按中文句读切成短句逐句合成，既压低单次耗时，也让引擎在句边界正确停顿。
        // 每段上限 120 字，超长句再按逗号细分。sent 记录句序号供逐句高亮定位。
        const pieces = splitTtsTextWithRoles(text, narratorSid, voicePool, roleState,tts.roleRead)
        pieces.forEach((piece, sent) => {
          q.push({ text: replaceText(piece.text,settings.dictionary), page: pi, idx, sent, sid: piece.sid, sentText: piece.text })
        })
      })
    }
    return q
  }

  const autoListen=useRef(false)
  const remaining=useRef(0)
  const [chapterTimer,setChapterTimer]=useState(0)
  const [favorite,setFavorite]=useState<number[]>(()=>JSON.parse(localStorage.getItem('zyyue.voices')||'[]'))
  const [recent,setRecent]=useState<number[]>(()=>JSON.parse(localStorage.getItem('zyyue.recentVoice')||'[]'))
  const [role,setRole]=useState('')
  const [roleVoice,setRoleVoice]=useState(tts.voice)
  function speakFrom(x:number,y:number){
    const p=paragraphAt(x,y)
    if(!p||!articleRef.current)return false
    const index=Array.from(articleRef.current.querySelectorAll('p')).indexOf(p as HTMLParagraphElement)
    if(index<0)return false
    stopTts()
    const q=buildTtsQueue('page','cloud')
    const pos=q.findIndex(it=>it.page===page&&it.idx===index)
    if(pos<0)return false
    ttsQueueRef.current=q;ttsPosRef.current=pos;void startTts()
    return true
  }
  function skipAudio(delta:number){
    if(!chapters[idx+delta])return
    autoListen.current=true
    go(idx+delta)
  }
  useEffect(()=>{
    if(autoListen.current&&pages.length&&current&&data&&!partial&&!loading){
      autoListen.current=false
      void startTts('chapter',true)
    }
  },[pages,current,data,partial,loading])
  useEffect(()=>{
    if(ttsActiveIdx>=0&&isScrollMode)
      articleRef.current?.querySelector('.tts-active')?.scrollIntoView({block:'center',behavior:'smooth'})
  },[ttsActiveIdx,isScrollMode])
  function stopTts(keepQueue = false) {
    autoListen.current=false
    ttsTokenRef.current += 1
    void stopNeuralTts(); stopCloud()
    if (sleepTimerRef.current) { window.clearTimeout(sleepTimerRef.current); sleepTimerRef.current = null }
    if (!keepQueue) { ttsQueueRef.current = []; ttsPosRef.current = 0; setTtsActiveIdx(-1) }
    setTts(t => ({ ...t, speaking: false }))
  }

  // 逐句播放 + 预取流水线：播放第 pos 句时后台已备好后 5 句音频，
  // 段间停顿从"整句合成耗时"降到毫秒级切换（番茄小说式连续朗读的核心）。
  // 队列覆盖整章所有页，跨页句子同样落在预取窗口内，翻页无额外等待。
  async function speakAt(pos: number, token: number) {
    if (token !== ttsTokenRef.current) return
    const q = ttsQueueRef.current
    if(pos>=q.length){
      if(remaining.current>0 && --remaining.current===0){stopTts();showToast('已到设定章节');return}
      if(chapters[idx+1])skipAudio(1)
      else {stopTts();showToast('已朗读至末章')}
      return
    }
    const item = q[pos]
    ttsPosRef.current = pos
    if (item.page !== pageRef.current) {
      pageRef.current = item.page
      setPage(item.page)
      if (bookUrl && chapters[idx]) updateProgress(bookUrl, chapters[idx], chapterPercent(idx), item.page,anchor.current=starts.current[item.page])
    }
    setTtsActiveIdx(pos)
    const ratePct = rateToPercent(ttsRateRef.current)
    // 预取窗口 = 后 5 句（不 await），与本句播放并行；内容寻址缓存让后三章预合成也可命中。
    for (let k = 1; k <= 5; k++) {
      const n = q[pos + k]
      if (n) prefetchCloud(n.text, n.sid, ratePct, `${token}:${pos + k}`)
    }
    const res = await speakCloud(item.text, item.sid, ratePct, `${token}:${pos}`, token)
    if (token !== ttsTokenRef.current) return
    if (!res.ok) {
      // 云端连续失败已熔断：提示网络问题并停止（端侧离线已移除，无降级链路）。
      if (!cloudAvailable()) {
        showToast('云端语音暂不可用，请检查网络后重试')
        stopTts()
        return
      }
      // 单句失败（空音频/超时/合成异常）只跳过该句继续，不能终止整章。
      if (res.error) showToast(`跳过一句：${res.error.slice(0, 30)}`)
      speakAt(pos + 1, token)
      return
    }
    speakAt(pos + 1, token)
  }

  async function startTts(scopeArg?: 'chapter' | 'page',continuing=false) {
    // 立即给出点击反馈：后续 await 原生桥时用户能看到状态，不再表现为"没实装"。
    showToast('正在准备朗读…')
    // 用户手势内解锁 WebView 音频自动播放；后续异步 fetch 完成的播放不再被系统拦截。
    unlockAudioAutoplay()
    // 云端唯一引擎：端侧离线已移除。云端不可用时给出提示，不再降级到端侧。
    const engine: TtsEngine = 'cloud'
    ttsEngineRef.current = engine
    setTtsEngine(engine)
    if (!cloudAvailable()) { showToast('云端语音暂不可用，请检查网络后重试'); return }
    if(!continuing)remaining.current=chapterTimer
    const ids=[ttsVoiceRef.current,...recent.filter(x=>x!==ttsVoiceRef.current)].slice(0,5)
    setRecent(ids);localStorage.setItem('zyyue.recentVoice',JSON.stringify(ids))
    const scope = scopeArg || tts.scope
    if (scopeArg || !ttsQueueRef.current.length) {
      const q = buildTtsQueue(scope, engine)
      if (!q.length) { showToast('本页暂无可朗读内容'); return }
      ttsQueueRef.current = q
      ttsPosRef.current = 0
    }
    setTts(t => ({ ...t, speaking: true, scope }))
    const token = ++ttsTokenRef.current
    // 云端模块持有独立的 currentToken，必须同步，否则每句都会被误判为 cancelled。
    syncCloudToken(token)
    // 首句也走预取：与首句播放并行，句间不再出现合成等待。
    const first = ttsQueueRef.current[ttsPosRef.current]
    if (first) {
      prefetchCloud(first.text, first.sid, rateToPercent(ttsRateRef.current), `${token}:${ttsPosRef.current}`)
    }
    void speakAt(ttsPosRef.current, token)
    if (tts.minutes > 0&&!continuing) {
      if (sleepTimerRef.current) window.clearTimeout(sleepTimerRef.current)
      sleepTimerRef.current = window.setTimeout(() => { stopTts(); showToast(`已朗读 ${tts.minutes} 分钟，定时关闭`) }, tts.minutes * 60 * 1000)
    }
  }

  // 当前朗读段落 + 当前句加高亮 class，其余保持原样（逐句跟随，接近番茄小说的听书体验）。
  function decorateTtsHtml(html: string, pageIdx: number): string {
    if (ttsActiveIdx < 0) return html
    const item = ttsQueueRef.current[ttsActiveIdx]
    if (!item || item.page !== pageIdx) return html
    const doc = new DOMParser().parseFromString(html, 'text/html')
    const p = doc.body.querySelectorAll('p')[item.idx]
    if (!p) return html
    p.classList.add('tts-active')
    // 句级高亮：用朗读队列实际播放的句文本（已剥离引号）在段落原文里做「忽略引号/空白」匹配，
    // 得到字符区间后跨文本节点精确包 span。旧实现用 splitTtsText 重切并按 sent 索引取句，
    // 与分角色切分结果不一致，导致定位失败、只高亮段落或半句。
    const raw = p.textContent || ''
    const range = locateSentRange(raw, item.sentText || item.text)
    if (range) {
      const walker = p.ownerDocument.createTreeWalker(p, NodeFilter.SHOW_TEXT)
      let consumed = 0
      let placed = false
      const nodes: { node: Text; start: number; end: number }[] = []
      let n: Node | null = walker.nextNode()
      while (n) {
        const t = n as Text
        const len = t.data.length
        nodes.push({ node: t, start: consumed, end: consumed + len })
        consumed += len
        n = walker.nextNode()
      }
      const { from, to } = range
      for (const { node, start, end } of nodes) {
        if (end <= from || start >= to) continue
        const s = Math.max(0, from - start)
        const e = Math.min(node.data.length, to - start)
        if (s >= e) continue
        const mid = node.splitText(s)
        if (e - s < mid.data.length) mid.splitText(e - s)
        const span = p.ownerDocument.createElement('span')
        span.className = 'tts-active-sent'
        mid.parentNode?.insertBefore(span, mid)
        span.appendChild(mid)
        placed = true
      }
      if (placed) return doc.body.innerHTML
    }
    return doc.body.innerHTML
  }

  // ===== 划线笔记（长按段落）=====
  // iOS WKWebView 长按正文弹出的是原生 UIMenuController（蓝色手柄 + 拷贝/查询/翻译）。
  // user-select:none 单独使用无效；必须在 touchstart/touchmove 阶段 preventDefault 才能
  // 阻止系统手势。React 的 onTouchStart 是 passive 监听，preventDefault 不生效，
  // 故用原生 addEventListener({passive:false}) 绑到翻页热区/正文容器上。
  // 长按与翻页逻辑仍由 React 事件处理；preventDefault 会阻止 click 合成，
  // 因此点击（显示控制栏）改由 touchend 直接驱动。
  const longPressTimer = useRef<number | null>(null)
  const longPressFired = useRef(false)

  useEffect(() => {
    const root = viewportRef.current
    if (!root) return
    if (isScrollMode) return
    const block = (e: Event) => e.preventDefault()
    // 只拦正文区与翻页热区；顶部栏、底部按钮、笔记浮条不拦，保证可点击可输入。
    const targets: Element[] = [
      ...Array.from(root.querySelectorAll('.page-tap')),
      ...Array.from(root.querySelectorAll('.pg')),
      ...Array.from(root.querySelectorAll('.page-measure'))
    ]
    targets.forEach(el => {
      el.addEventListener('touchstart', block, { passive: false })
      el.addEventListener('touchmove', block, { passive: false })
    })
    return () => {
      targets.forEach(el => {
        el.removeEventListener('touchstart', block)
        el.removeEventListener('touchmove', block)
      })
    }
  }, [page, displayPages.length,isScrollMode])

  function clearLongPressTimer() {
    if (longPressTimer.current) { window.clearTimeout(longPressTimer.current); longPressTimer.current = null }
  }

  function restoreParagraph() {
    const p = selPRef.current
    if (p && selOriginalHtmlRef.current !== null) p.innerHTML = selOriginalHtmlRef.current
    selPRef.current = null
    selOriginalHtmlRef.current = null
    selAnchorRef.current = 0
    selFocusRef.current = 0
    selectionModeRef.current = false
    dragHandleRef.current = null
  }

  function paragraphAt(x: number, y: number): HTMLElement | null {
    const article = articleRef.current
    if (!article) return null
    // page-tap 热区在正文之上；elementsFromPoint 返回层叠元素，从中找正文内的 <p>。
    const stack = typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(x, y) : []
    for (const el of stack) {
      if (article.contains(el) && el.tagName === 'P') return el as HTMLElement
    }
    // 回退：热区元素本身没有 <p> 时，从 article 内按坐标取最深的段落。
    let best: HTMLElement | null = null
    let bestArea = Infinity
    article.querySelectorAll('p').forEach(p => {
      const r = p.getBoundingClientRect()
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
        const area = r.width * r.height
        if (area < bestArea) { bestArea = area; best = p }
      }
    })
    return best
  }

  // 把段落的每个文本节点拆成单字 span，用于坐标命中和自定义高亮。
  // 不修改正文源 HTML：进入选区前保存 innerHTML，退出时原样恢复。
  function splitParagraph(p: HTMLElement) {
    const walker = document.createTreeWalker(p, NodeFilter.SHOW_TEXT)
    const textNodes: Text[] = []
    let n: Node | null = walker.nextNode()
    while (n) {
      if ((n.nodeValue || '').length) textNodes.push(n as Text)
      n = walker.nextNode()
    }
    let idx = 0
    for (const node of textNodes) {
      const frag = document.createDocumentFragment()
      const value = node.nodeValue || ''
      for (let i = 0; i < value.length; i++) {
        const span = document.createElement('span')
        span.className = 'sel-char'
        span.setAttribute('data-char-idx', String(idx++))
        span.textContent = value[i]
        frag.appendChild(span)
      }
      node.parentNode?.replaceChild(frag, node)
    }
  }

  function charIndexAt(x: number, y: number): number {
    const p = selPRef.current
    if (!p) return -1
    const spans = Array.from(p.querySelectorAll<HTMLElement>('.sel-char'))
    if (!spans.length) return -1
    const stack = typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(x, y) : []
    for (const el of stack) {
      if (el instanceof HTMLElement && el.classList.contains('sel-char') && p.contains(el)) {
        return Number(el.getAttribute('data-char-idx')) || 0
      }
    }
    let best = 0
    let bestDist = Infinity
    spans.forEach((el, i) => {
      const r = el.getBoundingClientRect()
      const dx = Math.max(r.left - x, 0, x - r.right)
      const dy = Math.max(r.top - y, 0, y - r.bottom)
      const d = dx * dx + dy * dy
      if (d < bestDist) { bestDist = d; best = i }
    })
    return best
  }

  // 浮条打开后，判断触点是否落在首/尾光标端点附近（容差 30px，照顾手指精度）。
  // 光标本身是伪元素无法命中，改判它附着的字符 span；a===b 时同一 span 两端都有，
  // 用触点相对字符中心的左右决定抓哪一端。
  function hitHandle(x: number, y: number): 'start' | 'end' | null {
    const p = selPRef.current
    if (!p || !selectionActiveRef.current) return null
    const startEl = p.querySelector<HTMLElement>('.sel-cursor-start')
    const endEl = p.querySelector<HTMLElement>('.sel-cursor-end')
    if (!startEl && !endEl) return null
    const TOL = 30
    const rect = (el: HTMLElement | null) => el ? el.getBoundingClientRect() : null
    const a = rect(startEl)
    const b = rect(endEl)
    const inY = (r: DOMRect | null) => !!r && y >= r.top - TOL && y <= r.bottom + TOL
    const cands: { kind: 'start' | 'end'; r: DOMRect }[] = []
    if (a && inY(a)) cands.push({ kind: 'start', r: a })
    if (b && inY(b)) cands.push({ kind: 'end', r: b })
    if (!cands.length) return null
    let best = cands[0]
    let bestD = Infinity
    for (const c of cands) {
      const d = Math.abs(x - (c.r.left + c.r.right) / 2)
      if (d < bestD) { bestD = d; best = c }
    }
    if (bestD > TOL) return null
    if (startEl === endEl) return x < (best.r.left + best.r.right) / 2 ? 'start' : 'end'
    return best.kind
  }

  function paintSelection() {
    const p = selPRef.current
    if (!p) return
    const a = Math.min(selAnchorRef.current, selFocusRef.current)
    const b = Math.max(selAnchorRef.current, selFocusRef.current)
    p.querySelectorAll<HTMLElement>('.sel-char').forEach(el => {
      const i = Number(el.getAttribute('data-char-idx')) || 0
      const active = i >= a && i <= b
      el.classList.toggle('sel-active', active)
      // 选区两端光标提示：起点在左、终点在右；拖动时随焦点实时移动。
      // 每次重绘先清除旧光标类，避免残留；a===b 时同一字符同时带两端光标。
      el.classList.toggle('sel-cursor-start', active && i === a)
      el.classList.toggle('sel-cursor-end', active && i === b)
    })
  }

  function selectedText(): string {
    const p = selPRef.current
    if (!p) return ''
    const a = Math.min(selAnchorRef.current, selFocusRef.current)
    const b = Math.max(selAnchorRef.current, selFocusRef.current)
    let out = ''
    p.querySelectorAll<HTMLElement>('.sel-char').forEach(el => {
      const i = Number(el.getAttribute('data-char-idx')) || 0
      if (i >= a && i <= b) out += el.textContent || ''
    })
    return out.trim()
  }

  // 长按进入自定义选字：命中段落 → 拆字 → 以触点为锚点，随后 touchmove 拖动选择。
  function fireLongPress(x: number, y: number) {
    if (selectionModeRef.current) return
    restoreParagraph()
    selectionActiveRef.current = false
    setPendingText('')
    setNoteDraft('')
    setNoteEditing(false)
    const p = paragraphAt(x, y)
    if (!p) return
    const text = (p.textContent || '').trim()
    if (text.length < 2) return
    selOriginalHtmlRef.current = p.innerHTML
    splitParagraph(p)
    selPRef.current = p
    const idx = charIndexAt(x, y)
    selAnchorRef.current = idx
    selFocusRef.current = idx
    selectionModeRef.current = true
    longPressFired.current = true
    paintSelection()
    try { navigator.vibrate?.(12) } catch { /* ignore */ }
  }

  function clearPendingSelection() {
    restoreParagraph()
    selectionActiveRef.current = false
    longPressFired.current = false
    setPendingText('')
    setNoteDraft('')
    setNoteEditing(false)
  }

  function preventNativeMenu(e: React.MouseEvent) {
    e.preventDefault()
  }

  async function copyPendingText() {
    if (!pendingText) return
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(pendingText)
      } else {
        const ta = document.createElement('textarea')
        ta.value = pendingText
        ta.style.position = 'fixed'
        ta.style.opacity = '0'
        document.body.appendChild(ta)
        ta.select()
        document.execCommand('copy')
        document.body.removeChild(ta)
      }
      showToast('已复制')
    } catch {
      showToast('复制失败，请手动选择文字')
    }
  }

  function saveNote(color: NoteColor, withComment = false) {
    if (!pendingText) return
    setNotes(addNote({
      bookUrl,
      bookName: bookName || '未命名',
      chapterUrl: targetUrl,
      chapterName: current?.chapterName || data?.title || '正文',
      text: pendingText,offset:(isScrollMode?0:starts.current[page]||0)+Math.max(0,(articleRef.current?.textContent||'').indexOf(pendingText)),
      comment: withComment ? noteDraft.trim() : '',
      color
    }))
    clearPendingSelection()
    showToast(withComment ? '笔记已保存' : '划线已保存')
  }

  // 换源：按书名并发搜索全部启用书源，实时收集各源的同名书。
  // 复用搜索页的 searchWithProgress，来源标记与多源搜索一致。
  function openSource() {
    if (isLocal) { showToast('本地书籍不支持换源'); return }
    // 书名兜底：URL 未带 name 时从书架/详情页补取，避免因参数缺失误判为「不支持换源」。
    const fallbackName = bookName
      || loadShelf().find(b => b.url === bookUrl)?.name
      || String(params.get('title') || '')
    const query = fallbackName.trim()
    if (!query) { showToast('未获取到书名，暂不支持换源'); return }
    setPanel('source')
    setSourceBooks([])
    setSourceStates([])
    setSourceLoading(true)
    void searchWithProgress(query, (states, books) => {
      setSourceStates(states)
      setSourceBooks(books)
    }).then(all => {
      setSourceBooks(all)
      setSourceLoading(false)
    }).catch(() => setSourceLoading(false))
  }

  // 章节名归一化：去掉「第X章」前缀与标点，用于跨源模糊匹配当前章节。
  function normChapter(name: string): string {
    return String(name || '')
      .replace(/^第[0-9零一二三四五六七八九十百千万两]+[章节回卷部]/, '')
      .replace(/[\s，。！？、：:；;""''（）()《》\-—…·]/g, '')
      .trim()
  }

  // 提取章节序号（阿拉伯数字优先，其次中文数字），用于跨源按序定位。
  // 不同书源的章节标题措辞各异（如「第123章 陨落的天才」vs「123.陨落的天才」），
  // 但章节序号通常一致，是同章节切换最可靠的锚点。
  function chapterNo(name: string): number {
    const s = String(name || '')
    const arab = s.match(/第?\s*([0-9]+)\s*[章节回卷部.、]/) || s.match(/^\s*([0-9]+)[\s.、]/)
    if (arab) return Number(arab[1])
    const cn = s.match(/第\s*([零一二三四五六七八九十百千万两]+)\s*[章节回卷部]/)
    if (!cn) return 0
    const digits: Record<string, number> = { 零: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 两: 2 }
    const raw = cn[1]
    let count=0,n=0
    const units:Record<string,number>={十:10,百:100,千:1000,万:10000}
    for(const ch of raw){
      if(ch==='万'){count=(count+n||1)*10000;n=0}
      else if(units[ch]){count+=(n||1)*units[ch];n=0}
      else n=n*10+digits[ch]
    }
    return count+n
  }

  // 切换到其他书源：加载新源目录，按「章节序号 + 书名归一化」匹配当前历史章节，
  // 覆盖书架原书并保持进度，做到同章节切换、退出不再提示加入书架。
  async function switchSource(b: SearchBook) {
    if (!b.bookUrl || b.bookUrl === bookUrl) { showToast('已在此书源'); return }
    setSourceLoading(true)
    try {
      const t = await getToc(b.bookUrl, b.sourceId)
      if (!t.chapters.length) throw new Error('该书源暂无目录')
      // 历史章节锚点：优先当前章节名，再取正文标题、书架续读名、URL 传入的页码索引。
      const shelfBook = loadShelf().find(x => x.url === bookUrl || x.url === initialUrl)
      const historyName = current?.chapterName || data?.title || shelfBook?.lastReadName || ''
      const curName = normChapter(historyName)
      const curNo = chapterNo(historyName) || (shelfBook ? chapterNo(shelfBook.lastReadName || '') : 0)
      let target = -1
      // 1) 章节序号匹配（跨源最可靠）：新源中序号等于当前序号的章节。
      if (curNo > 0) target = t.chapters.findIndex(c => chapterNo(c.chapterName) === curNo)
      // 2) 归一化章节名精确匹配。
      if (target < 0 && curName) target = t.chapters.findIndex(c => normChapter(c.chapterName) === curName)
      // 3) 包含匹配（一方含另一方，且长度差不过大，避免误匹配）。
      if (target < 0 && curName) target = t.chapters.findIndex(c => {
        const n = normChapter(c.chapterName)
        return !!n && (n.includes(curName) || curName.includes(n))
      })
      // 4) 最后用当前阅读位置 idx 按比例兜底，但绝不从第 0 章开始（除非本来就在第 0 章）。
      if (target < 0) {
        const ratio = t.chapters.length > 1 && chapters.length > 1 ? idx / (chapters.length - 1) : 0
        target = Math.max(0, Math.min(t.chapters.length - 1, Math.round(ratio * (t.chapters.length - 1))))
      }
      const targetChapter = t.chapters[target]
      const targetUrl = targetChapter?.chapterUrl || b.bookUrl
      const targetName = targetChapter?.chapterName || ''
      const targetProgress = t.chapters.length ? ((target + 1) / t.chapters.length) * 100 : 0
      // 覆盖书架原书：无论原书是否已在书架，换源后都确保新源书在书架且指向当前章节，
      // 这样退出阅读时不会再提示「加入书架」。
      const next = {
        url: b.bookUrl,
        sourceId: b.sourceId,
        name: b.name || bookName || shelfBook?.name || '这本书',
        author: b.author || bookAuthor || shelfBook?.author || '',
        coverUrl: b.coverUrl || coverUrl || shelfBook?.coverUrl || '',
        lastReadUrl: targetUrl,
        lastReadName: targetName,
        progress: targetProgress,
        lastPage: pageRef.current
      }
      if (loadShelf().some(x => x.url === bookUrl)) {
        switchShelfSource(bookUrl, next)
        const remapped = loadNotes().map(n=>{
          if(n.bookUrl!==b.bookUrl)return n
          const match=t.chapters.find(c=>normChapter(n.chapterName)&&normChapter(c.chapterName)===normChapter(n.chapterName)) ||
            t.chapters.find(c=>chapterNo(n.chapterName)>0 && chapterNo(c.chapterName)===chapterNo(n.chapterName))
          return match?{...n,chapterUrl:match.chapterUrl,chapterName:match.chapterName}:n
        })
        saveNotes(remapped)
      } else {
        addToShelf({ ...next, bookUrl: b.bookUrl } as Parameters<typeof addToShelf>[0])
      }
      showToast(`已切换到${b.sourceName}：${targetName || '正文'}`)
      nav('/read?url=' + encodeURIComponent(targetUrl)
        + '&book=' + encodeURIComponent(b.bookUrl)
        + '&sourceId=' + encodeURIComponent(b.sourceId || '')
        + '&idx=' + target + '&page=' + pageRef.current
        + '&name=' + encodeURIComponent(next.name)
        + '&author=' + encodeURIComponent(next.author)
        + '&cover=' + encodeURIComponent(next.coverUrl))
    } catch (e) {
      showToast('换源失败：' + String((e as Error).message || e))
      setSourceLoading(false)
    }
  }

  // 换源候选：与当前书名相关的结果，按来源分组展示；排除当前源。
  const effectiveBookName = bookName
    || loadShelf().find(b => b.url === bookUrl)?.name
    || String(params.get('title') || '')
  const sourceCandidates = useMemo(() => {
    const key = normChapter(effectiveBookName)
    return sourceBooks.filter(b => {
      const n = normChapter(b.name)
      return !!n && !!key && (n === key || n.includes(key) || key.includes(n))
    })
  }, [sourceBooks, effectiveBookName])

  // 横向翻页：右区/左滑进入下一页，左区/右滑返回上一页，越界自动翻章。
  // 每次翻页立即落盘章/页进度，保证下次点开继续到相同位置。
  const turn = useCallback((dir: -1 | 1) => {
    if (!pageCount) return
    const scroll=articleRef.current?.parentElement
    if(isScrollMode && scroll && (dir<0?scroll.scrollTop>1:scroll.scrollTop+scroll.clientHeight<scroll.scrollHeight-1)){
      scroll.scrollBy({top:dir*scroll.clientHeight*.84,behavior:'smooth'})
      return
    }
    const commit = (p: number) => {
      anchor.current=starts.current[p]
      pageRef.current = p
      setPage(p)
      if (bookUrl && chapters[idx]) updateProgress(bookUrl, chapters[idx], chapterPercent(idx), p,anchor.current)
    }
    const animateTo = (p: number) => {
      // 无动画/上下滚动：直接切换。
      if (settings.pageMode === 'none' || isScrollMode) { commit(p); return }
      // 相邻页已挂载，直接提交避免快速连点留下过期回调。
      // dir 一并写入动画状态，保证「回上一页」播放反向动画。
      setAnim({ origin: page, dir, seq: Date.now() })
      if (animTimer.current) window.clearTimeout(animTimer.current)
      animTimer.current = window.setTimeout(() => setAnim(a => ({ ...a, origin: -1 })), settings.flipMs+64)
      commit(p)
    }
    if (dir === 1) {
      if (page < pageCount - 1) animateTo(page + 1)
      else if (partial) showToast('正在补全本章，请稍候')
      else if (idx < chapters.length - 1) go(idx + 1)
      else showToast('已是最后一页')
    } else {
      if (page > 0) animateTo(page - 1)
      else go(idx - 1, true)
    }
  }, [page, pageCount,partial, idx, go, bookUrl, chapters, chapterPercent,settings.flipMs,settings.pageMode, isScrollMode])

  useMedia(bookName,current?.chapterName||'',autoListen.current||tts.speaking||ttsActiveIdx>=0,autoListen.current||tts.speaking,settings.volumeKeyFlip&&panel==='none'&&!tts.speaking,action=>{
    if(action==='volumeup'||action==='volumedown'){turn(action==='volumeup'?1:-1);return}
    if(action==='pause'&&(tts.speaking||autoListen.current))stopTts(true)
    if(action==='stop')stopTts()
    if(action==='play'&&!tts.speaking)void startTts()
    if(action==='nexttrack'||action==='previoustrack')skipAudio(action==='nexttrack'?1:-1)
  })
  // ===== 自动翻页 =====
  useEffect(() => {
    const secs = settings.autoFlipSeconds || 0
    if (secs <= 0 || !pageCount) return
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      if (panel !== 'none') return // 面板打开时暂停，避免误触
      turn(1)
    }, secs * 1000)
    return () => window.clearInterval(timer)
  }, [settings.autoFlipSeconds, pageCount, panel, turn])

  // ===== 音量键翻页 =====
  // Capacitor WebView 中物理音量键通常被系统吞掉不会派发 keydown；
  // 能收到时（部分 Android/WebView 或蓝牙键盘）映射 + 下一页 / - 上一页。
  useEffect(() => {
    if (!settings.volumeKeyFlip) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'AudioVolumeUp' || e.key === 'VolumeUp') { e.preventDefault(); turn(1) }
      else if (e.key === 'AudioVolumeDown' || e.key === 'VolumeDown') { e.preventDefault(); turn(-1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [settings.volumeKeyFlip, turn])

  // 轻提示：读到最后一章最后一页再翻时给出反馈，2 秒后自动消失。
  function showToast(msg: string) {
    setToast(msg)
    if (toastTimer.current) window.clearTimeout(toastTimer.current)
    toastTimer.current = window.setTimeout(() => setToast(''), 2000)
  }

  function patch(p: Partial<Settings>) {
    const next = { ...settings, ...p }
    setSettings(next)
    if(panel!=='layout') saveSettings(next)
  }

  useEffect(()=>{
    if(panel==='layout') layoutStart.current=loadSettings()
    else if(layoutStart.current) {setSettings(loadSettings());layoutStart.current=null}
  },[panel])

  function toggleDayNight() {
    const night = settings.theme !== 'night'
    patch({ theme: night ? 'night' : 'sepia', globalNight: night })
  }

  // 爱阅记 6 套布局预设：一键套用字号/行距/段距/标题/字间距/上边距。
  function applyPreset(p: LayoutPreset) {
    patch({ ...p, padX:({'常规':22,'宽松':24,'大字':20,'紧凑':16} as Record<string,number>)[p.name]||22,padRight:-1,firstLineIndent:2,layoutPreset: p.name } as Partial<Settings>)
  }

  // 退出阅读：若该书尚未加入书架，弹出提示询问是否加入；随后退回上一层级界面。
  function leaveReader() {
    if (current && isScrollMode)updateProgress(bookUrl,current,chapterPercent(idx),0,anchor.current,ratio.current)
    const onShelf = loadShelf().some(b => b.url === bookUrl)
    if (!isLocal && bookUrl && !onShelf) {
      setShelfBook({ url: bookUrl, name: bookName || '这本书', author: bookAuthor, coverUrl })
      setAskShelf(true)
      return
    }
    nav(-1)
  }

  function confirmShelf(add: boolean) {
    if (add && shelfBook) {
      addToShelf({ ...shelfBook, bookUrl: shelfBook.url, sourceId })
      if(current) updateProgress(bookUrl,current,chapterPercent(idx),page,anchor.current,ratio.current)
    }
    setAskShelf(false)
    nav(-1)
  }

  // 横向滑动翻页 + 长按选段：短滑翻页，按住 500ms 不移动则弹笔记浮条。
  // touchstart 必须 preventDefault：iOS WKWebView 的原生长按手势会先于 JS 建立文字选区，
  // 弹出蓝色手柄与「拷贝/查询/翻译」菜单；仅靠 user-select:none 拦不住。
  // preventDefault 会同时阻止 click 合成，因此点击（显示菜单）改由 touchend 直接驱动。
  const [drag,setDrag]=useState(0)
  const vertical=settings.pageMode.endsWith('Vertical')
  function onTouchStart(e: React.TouchEvent) {
    const t = e.touches[0]
    if (!t) return
    // 浮条打开时按住首/尾光标：进入端点拖动，不启动长按或翻页判定。
    if (selectionActiveRef.current) {
      const h = hitHandle(t.clientX, t.clientY)
      if (h) {
        dragHandleRef.current = h
        clearLongPressTimer()
        return
      }
    }
    touchStart.current = { x: t.clientX, y: t.clientY }
    longPressFired.current = false
    clearLongPressTimer()
    const x = t.clientX, y = t.clientY
    longPressTimer.current = window.setTimeout(() => {
      longPressTimer.current = null
      fireLongPress(x, y)
    }, 500)
  }
  function onTouchMove(e: React.TouchEvent) {
    const t = e.touches[0]
    if (!t) return
    // 端点拖动：只修改被抓住的一端，paintSelection 重算高亮与两端光标。
    if (dragHandleRef.current) {
      const idx = charIndexAt(t.clientX, t.clientY)
      if (idx >= 0) {
        if (dragHandleRef.current === 'start') selAnchorRef.current = idx
        else selFocusRef.current = idx
        paintSelection()
      }
      return
    }
    // 选字模式：按住后拖动即移动选区末端，不再按翻页滑动处理。
    if (selectionModeRef.current) {
      const idx = charIndexAt(t.clientX, t.clientY)
      if (idx >= 0) { selFocusRef.current = idx; paintSelection() }
      return
    }
    const s = touchStart.current
    if (!s) return
    const dx=t.clientX-s.x,dy=t.clientY-s.y
    const d=vertical?dy:dx
    if(settings.pageMode!=='none'&&Math.abs(d)>6)setDrag(d)
    else setDrag(0)
    // 手指移动超过 12px 视为翻页滑动，取消长按。
    if (Math.abs(t.clientX - s.x) > 12 || Math.abs(t.clientY - s.y) > 12) clearLongPressTimer()
  }
  function onTouchEnd(e: React.TouchEvent): 'flipped' | 'longpress' | 'tap' {
    if(e.cancelable)e.preventDefault()
    setDrag(0)
    clearLongPressTimer()
    const s = touchStart.current
    touchStart.current = null
    // 端点拖动结束：刷新浮条引文，浮条保持打开以便继续调整。
    if (dragHandleRef.current) {
      dragHandleRef.current = null
      const text = selectedText()
      if (text) setPendingText(text.slice(0, getAppConfig().noteMaxChars))
      return 'longpress'
    }
    // 选字结束：把自定义选区文字交给浮条，保留高亮直至关闭。
    if (selectionModeRef.current) {
      selectionModeRef.current = false
      longPressFired.current = false
      const text = selectedText()
      if (text) {
        setPendingText(text.slice(0, getAppConfig().noteMaxChars))
        setNoteDraft('')
        setNoteEditing(false)
        selectionActiveRef.current = true
      } else {
        clearPendingSelection()
      }
      return 'longpress'
    }
    if (!s) return 'tap'
    // 笔记浮条已打开：点击正文非笔记区域只隐藏浮条，不翻页、不唤控制栏。
    if (selectionActiveRef.current || pendingText) {
      clearPendingSelection()
      return 'longpress'
    }
    if (longPressFired.current) { longPressFired.current = false; return 'longpress' }
    const t = e.changedTouches[0]
    if (!t) return 'tap'
    const dx = t.clientX - s.x
    const dy = t.clientY - s.y
    const direction=gesture(dx,dy,settings.dragThreshold,vertical)
    if(direction){
      turn(direction)
      return 'flipped'
    }
    return Math.hypot(dx,dy)>10?'flipped':'tap'
  }

  function onTapZoneTouchEnd(zone: 'left' | 'center' | 'right', e: React.TouchEvent) {
    if (onTouchEnd(e) === 'tap') handleTap(zone,e.changedTouches[0]?.clientX,e.changedTouches[0]?.clientY)
  }

  const baseTheme = useMemo(() => THEMES.find(t => t.key === settings.theme) || THEMES[0], [settings.theme])
  const theme=settings.globalNight?baseTheme:{...baseTheme,bg:settings.paper||baseTheme.bg,fg:settings.color||baseTheme.fg}
  const fontCss = custom || FONTS.find(f => f.key === settings.fontName)?.css || FONTS[1].css
  const pageClass = 'reader reader-' + settings.pageMode + ' font-' + settings.fontName
  // 爱阅记布局参数以 CSS 变量注入：page-sheet 与 page-measure 同时继承，
  // 保证改字号/段距/字间距/上边距后测量与渲染仍完全同构（正文不越界红线）。
  const readerVars = {
    '--reader-pad-x': settings.padX+'px',
    '--paper':theme.bg,'--ink':theme.fg,'--flip':settings.flipMs+'ms',
    '--title-gap':settings.titleGap+'px',
    '--right':(settings.padRight<0?settings.padX:settings.padRight)+'px',
    '--reader-weight': settings.fontWeight,
    '--reader-pad-top': `calc(${36 + settings.padTop}px + ${settings.showStatusBar ? 'var(--safe-top)' : '0px'})`,
    // 段距按字号折算为 em：设定值以 18px 基准字号定义，字号变化时同比缩放。
    '--reader-para-gap': settings.paraGap + 'px',
    '--reader-indent': (settings.firstLineIndent ?? 2) + 'em',
    '--reader-text-align': settings.textAlign || 'left',
    '--reader-letter': settings.letterSpacing + 'px',
    '--reader-title-size': settings.titleSize + 'px',
    '--reader-title-weight': String(settings.titleBold >= 1.5 ? 700 : settings.titleBold >= 0.5 ? 600 : 400),
    '--reader-sub': theme.sub,
    // 字体族名带空格必须保留引号；Vite CSS 压缩会剥离硬编码字体名的引号，
    // 故经 CSS 变量从 JS 字符串注入，确保 WebView 正确解析。
    '--reader-font': fontCss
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
  const lastTurn=useRef(-500)
  function handleTap(zone: 'left' | 'center' | 'right',x=innerWidth/2,y=innerHeight/2) {
    // 长按触发时 touchend 后紧接着会派发 click；此时浮条刚弹出，不能被立刻关闭。
    if (longPressFired.current) { longPressFired.current = false; return }
    // 笔记浮条打开时，点击正文任意位置只关闭浮条，不触发翻页或控制栏。
    if (selectionActiveRef.current || pendingText) {
      clearPendingSelection()
      return
    }
    if (chrome || panel !== 'none') {
      setChrome(false)
      setSeek(null)
      setPanel('none')
      return
    }
    const action=tapAction(x,y,settings.tapZones)
    if(action==='menu')setChrome(true)
    else if(settings.speakParagraph&&speakFrom(x,y))return
    else if(action==='mark')toggleMark()
    else if(action==='prev'||action==='next'){
      if(settings.protectTap&&performance.now()-lastTurn.current<400)return
      lastTurn.current=performance.now()
      turn(action==='prev'?-1:1)
    }
  }

  return (
    <div
      className={pageClass+(spread?' spread':'')+(settings.showNav?'':' no-nav')}
      ref={viewportRef}
      onPointerDownCapture={e => {
        // 笔记浮条打开时，点击浮条以外的任何区域（正文/工具栏/顶部栏）都隐藏浮条。
        if (!selectionActiveRef.current) return
        if ((e.target as HTMLElement)?.closest?.('.note-pop')) return
        // 按住光标端点是为了拖动微调选区，不能当作"点击非笔记区域"关闭浮条。
        if (hitHandle(e.clientX, e.clientY)) return
        clearPendingSelection()
      }}
      style={{ background: theme.bg, color: theme.fg, filter: `brightness(${settings.brightness})`, ...readerVars }}
    >
      {/* 顶部章节名常显：仅章节名，去掉「读书」前缀与右侧目录按钮 */}
      {(!settings.immersive || chrome || error) && <div className="reader-top reader-top-floating" onClick={e => e.stopPropagation()}>
        <button className="icon-btn reader-top-back" onClick={leaveReader} aria-label="返回"><Icon name="back"/></button>
        <span className="reader-top-title">{(settings.showChapter||chrome)&&(current?.chapterName || data?.title || '正文')}</span><Status s={settings}/>
        <button className="icon-btn" aria-label="书签" onClick={toggleMark} aria-pressed={marks.some(m=>m.chapterUrl===current?.chapterUrl && m.bookmark?.page===page)}><Icon name="mark"/></button>
      </div>}

      {error && <div className="error reader-message">{error}
        <button className="btn" onClick={()=>{setError('');setRetry(n=>n+1)}}>重试</button>
        {!isLocal && <button className="btn" onClick={()=>{setChrome(true);openSource()}}>换源</button>}
      </div>}
      {loading && <div className="loading reader-message">加载正文…</div>}

      <div className={'page-track page-track-' + settings.pageMode}>
        {displayPages.map((html, i) => {
          const v = sheetVisual(i)
          // 只渲染当前页与动画相关页，避免整章几十页同时挂载拖慢渲染。
          // key 必须稳定（仅用 i），否则重新挂载会丢失 CSS transition 的起始状态。
          const keep = Math.abs(i-page)<=1 || (anim.origin >= 0 && i === anim.origin) || (anim.origin >= 0 && i === page - 1) || (anim.origin >= 0 && i === page + 1)
          if (!keep) return null
          const moving=drag!==0&&Math.abs(page-i)<=1
          const shift=drag+(i-page)*(vertical?innerHeight:innerWidth)
          const trans=moving?'translate'+(vertical?'Y':'X')+'('+shift+'px)'+(settings.pageMode==='simulate'&&i===page?' perspective(1200px) rotateY('+Math.max(-50,Math.min(50,drag*55/innerWidth))+'deg)':''):v.transform
          return (
            <div
              key={i}
              className={'pg ' + v.cls+(moving&&i===page?' dragging':'')}
              style={{
                transform:trans,WebkitTransform:trans,zIndex:v.z,transition:moving?'none':undefined,
                transformOrigin: v.origin,
                fontSize: settings.fontSize + 'px', lineHeight: settings.lineHeight, fontFamily: fontCss
              }}
            >
              <div className="page-sheet" onClick={isScrollMode?e=>{if(!settings.speakParagraph||!speakFrom(e.clientX,e.clientY))handleTap('center')}:undefined}>
                <article
                  ref={i === page ? articleRef : undefined}
                  className="article"
                  onContextMenu={preventNativeMenu}
                  dangerouslySetInnerHTML={{ __html: decorateTtsHtml(html, i) }}
                />
              </div>
            </div>
          )
        })}
      </div>

      {/* 隐藏测量容器：与正文同宽同 padding，用于按屏切分段落 */}
      <div className="page-measure" ref={measureRef} style={{ fontSize: settings.fontSize + 'px', lineHeight: settings.lineHeight, fontFamily: fontCss }} />

      {!isScrollMode && <><div className="page-tap page-tap-left" onClick={e=>handleTap('left',e.clientX,e.clientY)} onTouchCancel={()=>{setDrag(0);clearLongPressTimer();touchStart.current=null}} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={e => onTapZoneTouchEnd('left', e)} onContextMenu={preventNativeMenu} aria-label="上一页" />
      <div className="page-tap page-tap-center" onClick={e=>handleTap('center',e.clientX,e.clientY)} onTouchCancel={()=>{setDrag(0);clearLongPressTimer();touchStart.current=null}} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={e => onTapZoneTouchEnd('center', e)} onContextMenu={preventNativeMenu} aria-label="显示或隐藏控制栏" />
      <div className="page-tap page-tap-right" onClick={e=>handleTap('right',e.clientX,e.clientY)} onTouchCancel={()=>{setDrag(0);clearLongPressTimer();touchStart.current=null}} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={e => onTapZoneTouchEnd('right', e)} onContextMenu={preventNativeMenu} aria-label="下一页" /></>}

      {/* 页码栏：仅居中页码，两侧为上一章/下一章；读到末页再翻会提示 */}
      {chapters.length > 0 && !settings.immersive && !chrome && (
        <div className="reader-page-bar" onClick={e => e.stopPropagation()}>
          <button className="reader-chapter-btn reader-chapter-text" disabled={idx <= 0} onClick={() => go(idx - 1, true)}>上一章</button>
          <span className="reader-page-fraction">{page + 1}<em>/</em>{pageCount} {settings.showPercent&&<small> · {chapterPercent(idx).toFixed(1)}%</small>}</span>
          <button className={'reader-chapter-btn reader-chapter-text' + (idx >= chapters.length - 1 ? ' at-end' : '')} onClick={() => {
            if (idx >= chapters.length - 1) showToast('已是最后一页')
            else go(idx + 1)
          }}>下一章</button>
        </div>
      )}

      {!chrome&&(tts.speaking||ttsActiveIdx>=0)&&<div className="mini-player">
        <button onClick={()=>{setChrome(true);setPanel('tts')}}><Icon name="tts"/> {ttsActiveIdx+1} / {ttsQueueRef.current.length}</button>
        <button onClick={()=>tts.speaking?stopTts(true):void startTts()}>{tts.speaking?'暂停':'继续'}</button>
        <button onClick={()=>stopTts()}>结束</button>
      </div>}
      {toast && <div className="reader-toast" role="status">{toast}</div>}

      {pendingText && (
        <div className="note-pop" onClick={e => e.stopPropagation()}>
          <div className="note-pop-quote">{pendingText.slice(0, 60)}{pendingText.length > 60 ? '…' : ''}</div>
          <div className="note-pop-colors">
            {(['yellow', 'green', 'blue', 'pink'] as NoteColor[]).map(c => (
              <button key={c} className={'note-dot note-' + c} aria-label={'划线 ' + c} onClick={() => saveNote(c)} />
            ))}
            <button className="note-pop-comment" onClick={copyPendingText}>复制</button>
            <button className="note-pop-comment" onClick={() => setNoteEditing(true)}>写想法</button>
          </div>
          {noteEditing && (
            <div className="note-pop-editor">
              <input value={noteDraft} onChange={e => setNoteDraft(e.target.value)} placeholder="写下你的想法…" autoFocus />
              <button onClick={() => saveNote(noteColor, true)}>保存</button>
            </div>
          )}
          <button className="note-pop-close" onClick={clearPendingSelection}>取消</button>
        </div>
      )}

      {chrome && (
        <div className="reader-chrome" onClick={e => e.stopPropagation()}>
          {panel==='none' && <>
            <div className="seek-row">
              <button disabled={!idx} onClick={()=>go(idx-1,true)}>上一章</button>
              <input aria-label="章节进度" type="range" min={0} max={Math.max(0,chapters.length-1)} value={seek??idx}
                onChange={e=>setSeek(Number(e.target.value))}/>
              <button disabled={idx>=chapters.length-1} onClick={()=>go(idx+1)}>下一章</button>
            </div>
            <label className="quick-light"><Icon name="sun"/><input type="range" min=".25" max="1.25" step=".05" value={settings.brightness} aria-label="快捷亮度" onChange={e=>patch({brightness:+e.target.value})}/></label>
            {seek!==null && <div className="mini-row"><button onClick={()=>jump(seek)}>跳到 {chapters[seek]?.chapterName}</button><button onClick={()=>setSeek(null)}>取消</button></div>}
            {previous && <button className="link" onClick={()=>{go(previous.idx);anchor.current=previous.offset;ratio.current=previous.ratio;pendingPageRef.current=previous.page;setPrevious(null)}}>返回上次位置</button>}
          </>}
          <div className="chrome-grid reader-five">
            {([['toc','目录'],['tts','听书'],['notes','笔记'],['settings','排版']] as const).map(([key,label])=>
              <button key={key} className={panel===key?'on':''} onClick={()=>setPanel(panel===key?'none':key)}><Icon name={key}/>{label}</button>)}
            <button onClick={()=>{if(panel==='layout')setPanel('none'); const base=loadSettings(); const night=!base.globalNight
              const next={...base,theme:(night?base.nightTheme:'sepia') as ThemeName,globalNight:night,nightMode:'manual' as const};setSettings(next);saveSettings(next)
            }}><Icon name={settings.globalNight?'sun':'night'}/>{settings.globalNight?'白天':'夜间'}</button>
          </div>
          {panel === 'tts' && (
            <div className="reader-panel settings-panel tts-panel">
              <div className="panel-head">听书 <span className="muted">云端神经音色 · 预取后三章，跨章不间断</span></div>
              <div className="set-line">
                <span>播放</span>
                <button className="btn primary" onClick={() => tts.speaking ? stopTts(true) : void startTts()}>{tts.speaking ? '暂停' : '开始朗读'}</button>
              </div>
              {tts.speaking && (
                <div className="set-line">
                  <span>状态</span>
                  <span className="small muted">云端神经语音 · 正在预取后续语音</span>
                </div>
              )}
              <div className="set-line">
                <span>起点</span>
                <div className="preset-row">
                  {([['chapter', '本章开头'], ['page', '本页开头']] as const).map(([scope, label]) => (
                    <button key={scope} className={tts.scope === scope ? 'on' : ''} onClick={() => {
                      stopTts()
                      setTts(t => ({ ...t, scope }))
                      window.setTimeout(() => startTts(scope), 60)
                    }}>{label}</button>
                  ))}
                </div>
              </div>
              <div className="set-line">
                <span>音色</span>
                <div className="preset-row voice-row">
                  {voices.map(v => (
                    <button key={v.sid} className={tts.voice === v.sid ? 'on' : ''} title={v.label} onClick={() => {
                      ttsVoiceRef.current = v.sid
                      setTts(t => ({ ...t, voice: v.sid }))
                      try { localStorage.setItem('zyyue.ttsSid.v1', String(v.sid)) } catch { /* ignore */ }
                      if (tts.speaking) { stopTts(); window.setTimeout(() => void startTts(), 60) }
                      else showToast(`已选音色：${v.label}（点「开始朗读」试听）`)
                    }}>{v.label}</button>
                  ))}
                </div>
              </div>
              <div className="set-line">
                <span>分角色</span>
                <div className="preset-row">
                  {([['on', '开启'], ['off', '关闭']] as const).map(([val, label]) => (
                    <button key={val} className={(tts.roleRead ? 'on' : 'off') === val ? 'on' : ''} onClick={() => {
                      const next = val === 'on'
                      try { localStorage.setItem('zyyue.ttsRoleRead.v1', next ? '1' : '0') } catch { /* ignore */ }
                      if (next !== tts.roleRead) {
                        setTts(t => ({ ...t, roleRead: next }))
                        if (tts.speaking) { stopTts(); window.setTimeout(() => void startTts(), 60) }
                        else showToast(next ? '已开启分角色朗读（对话按角色切换音色）' : '已关闭分角色朗读')
                      }
                    }}>{label}</button>
                  ))}
                </div>
              </div>
              <div className="set-line">
                <span>语速</span>
                <div className="preset-row">
                  {[0.75, 1, 1.25, 1.5, 2].map(r => (
                    <button key={r} className={tts.rate === r ? 'on' : ''} onClick={() => {
                      ttsRateRef.current = r
                      try { localStorage.setItem('zyyue.ttsRate.v1', String(r)) } catch { /* ignore */ }
                      if (tts.speaking) { stopTts(true); setTts(t => ({ ...t, rate: r })); window.setTimeout(() => startTts(), 60) }
                      else setTts(t => ({ ...t, rate: r }))
                    }}>{r}×</button>
                  ))}
                </div>
              </div>
              <div className="set-line">
                <span>定时</span>
                <div className="preset-row">
                  {[0, 15, 30, 60].map(m => (
                    <button key={m} className={tts.minutes === m ? 'on' : ''} onClick={() => {
                      setTts(t => ({ ...t, minutes: m }))
                      if (sleepTimerRef.current) { window.clearTimeout(sleepTimerRef.current); sleepTimerRef.current = null }
                      if (m > 0 && tts.speaking) sleepTimerRef.current = window.setTimeout(() => { stopTts(); showToast(`已朗读 ${m} 分钟，定时关闭`) }, m * 60 * 1000)
                    }}>{m === 0 ? '关闭' : m + '分'}</button>
                  ))}
                </div>
              </div>
              <div className="advanced">
                <label>点段朗读（中间区域保留菜单）<input type="checkbox" checked={settings.speakParagraph} onChange={()=>patch({speakParagraph:!settings.speakParagraph})}/></label>
                <label>按章节停止<select value={chapterTimer} onChange={e=>{remaining.current=+e.target.value;setChapterTimer(+e.target.value)}}>
                {[0,1,2,3,5,10].map(n=><option key={n} value={n}>{n?n+' 章':'连续朗读'}</option>)}</select></label>
                <div className="mini-row"><button onClick={()=>{
                  const ids=favorite.includes(tts.voice)?favorite.filter(x=>x!==tts.voice):[tts.voice,...favorite]
                  localStorage.setItem('zyyue.voices',JSON.stringify(ids));setFavorite(ids)
                }}>{favorite.includes(tts.voice)?'取消收藏':'收藏音色'}</button>
                <button onClick={()=>{stopTts(true);unlockAudioAutoplay();const token=ttsTokenRef.current;syncCloudToken(token)
                  void speakCloud('你好，欢迎听书。今天也读一段喜欢的文字。',tts.voice,rateToPercent(tts.rate),'listen',token).then(r=>{if(!r.ok)showToast('试听未完成')})}}>试听</button></div>
                {[favorite,recent].map((list,i)=><div className="mini-row" key={i}>{i?'最近':'收藏'}{list.map(id=><button key={id} onClick={()=>{stopTts();ttsVoiceRef.current=id;setTts(t=>({...t,voice:id}));localStorage.setItem('zyyue.ttsSid.v1',String(id))}}>{voices.find(v=>v.sid===id)?.label}</button>)}</div>)}
                <label>指定角色<input placeholder="角色名" value={role} onChange={e=>setRole(e.target.value)}/></label>
                <label><select value={roleVoice} onChange={e=>setRoleVoice(+e.target.value)}>{voices.map(v=><option key={v.sid} value={v.sid}>{v.label}</option>)}</select>
                <button disabled={!role.trim()} onClick={()=>{const key=roleMapStorageKey(bookUrl);saveRoleMap(key,loadRoleMap(key).set(role.trim(),roleVoice));stopTts();showToast('已保存，开启分角色后生效')}}>保存角色音色</button></label>
                <textarea placeholder="发音纠正，每行 原词=同音字，例如 重庆=虫庆" value={settings.dictionary} onChange={e=>patch({dictionary:e.target.value})}/>
              </div>
              <div className="font-source-note">云端神经语音在线合成，无需下载模型。开启"分角色"后，"某某说/道/问"引导的对话按角色分配同性别音色、同一角色全书稳定不跳变，旁白用所选音色。逐句高亮跟随，朗读时预合成后三章，网络较慢时可能需要等待。</div>
            </div>
          )}

          {panel === 'notes' && (
            <div className="reader-panel notes-panel">
              <div className="mini-row"><button onClick={toggleMark}>添加 / 取消书签</button><button onClick={()=>nav('/notes')}>全部笔记与书签</button></div>
              <div className="panel-head">本章笔记 <span className="muted">共 {notes.length} 条</span></div>
              {notes.length === 0 ? (
                <div className="empty small"><p>尚无笔记</p><span>长按正文段落即可划线或写想法</span></div>
              ) : notes.map(n => (
                <div className="note-row" key={n.id}>
                  <div className={'note-quote note-' + n.color}>{n.text}</div>
                  {n.comment && <div className="note-comment">{n.comment}</div>}
                  <div className="note-actions">
                    <button onClick={() => {
                      const next = window.prompt('编辑想法', n.comment)
                      if (next !== null) setNotes(updateNote(n.id, { comment: next.trim() }))
                    }}>写想法</button>
                    <button onClick={() => setNotes(removeNote(n.id))}>删除</button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {panel === 'toc' && (
            <div className="reader-panel" ref={tocRef}>
              <div className="panel-head">
                <span>目录 <span className="muted">共 {chapters.length} 章</span></span>
                <button className="toc-order-btn" onClick={() => patch({ invertChapter: !settings.invertChapter })}>
                  {settings.invertChapter ? '倒序' : '正序'}
                </button>
              </div>
              <input className="r-input" placeholder="章节名或序号" value={tocQuery} onChange={e=>setTocQuery(e.target.value)}/>
              <Catalog book={bookUrl} chapters={chapters} idx={idx} query={tocQuery} invert={settings.invertChapter} jump={jump}/>
            </div>
          )}

          {panel === 'settings' && (
            <div className="reader-panel settings-panel">
              <div className="set-line">
                <span>字号</span>
                <button onClick={() => patch({ fontSize: Math.max(14, settings.fontSize - 1) })}>A-</button>
                <b>{settings.fontSize}</b>
                <button onClick={() => patch({ fontSize: Math.min(34, settings.fontSize + 1) })}>A+</button>
              </div>
              <div className="set-line">
                <span>字体</span>
                <div className="font-row">
                  {FONTS.map(f => (
                    <button key={f.key} className={settings.fontName === f.key ? 'on' : ''} style={{ fontFamily: f.css }} onClick={() => patch({ fontName: f.key,customFont:'' })}>{f.test}</button>
                  ))}
                </div>
              </div>
              <div className="set-line">
                <span>版式</span>
                <div className="preset-row">
                  {LAYOUT_PRESETS.map(p => (
                    <button key={p.name} className={settings.layoutPreset === p.name ? 'on' : ''} onClick={() => applyPreset(p)}>{p.name}</button>
                  ))}
                </div>
              </div>
              <div className="mini-row">
                <button onClick={()=>setPanel('layout')}>详细布局</button>
                <button onClick={()=>setPanel('theme')}>主题</button>
                <button onClick={()=>setPanel('flip')}>翻页</button>
                <button onClick={()=>setPanel('brightness')}>亮度</button>
                {!isLocal && <button onClick={openSource}>换源</button>}
              </div>
              <button className="option-row" onClick={()=>patch({immersive:!settings.immersive})}>沉浸阅读 {settings.immersive?<Icon name="check"/>:'关闭'}</button>
            </div>
          )}

          {panel === 'brightness' && (
            <div className="reader-panel settings-panel">
              <div className="panel-head">亮度</div>
              <div className="brightness-panel-row">
                <span><Icon name="night"/></span>
                <input type="range" min="0.45" max="1" step="0.01" value={settings.brightness} onChange={e => patch({ brightness: Number(e.target.value) })} />
                <span><Icon name="sun"/></span>
                <button onClick={() => patch({ brightness: 1 })}>常亮</button>
              </div>
            </div>
          )}

          {panel === 'flip' && (
            <div className="reader-panel settings-panel">
              <Gestures s={settings} patch={patch}/>
              <div className="panel-head">翻页方式</div>
              <div className="mode-grid">
                {PAGE_MODES.map(m => (
                  <button key={m.key} className={settings.pageMode === m.key ? 'on' : ''} onClick={() => patch({ pageMode: m.key })}>{m.label}</button>
                ))}
              </div>
              <div className="panel-head panel-sub">自动翻页</div>
              <div className="seg auto-flip-seg">
                {[0, 10, 20, 30, 60].map(s => (
                  <button key={s} className={settings.autoFlipSeconds === s ? 'on' : ''} onClick={() => patch({ autoFlipSeconds: s })}>{s === 0 ? '关闭' : s + '秒'}</button>
                ))}
              </div>
              <button className={'option-row' + (settings.volumeKeyFlip ? ' on' : '')} onClick={() => patch({ volumeKeyFlip: !settings.volumeKeyFlip })}>
                <span>音量键翻页</span><span className="option-check">{settings.volumeKeyFlip ? <Icon name="check"/> : ''}</span>
              </button>
              <div className="panel-hint">音量键翻页依赖系统把按键事件传给应用，部分机型可能不支持。</div>
            </div>
          )}

          {panel === 'theme' && (
            <div className="reader-panel theme-panel">
              <div className="panel-head">阅读主题</div>
              <div className="theme-grid">
                {THEMES.map(t => (
                  <button key={t.key} className={settings.theme === t.key ? 'on' : ''} onClick={() => {
                    const dark = t.key === 'night' || t.key === 'colorful' || t.key === 'deepcyan'
                    patch({ theme: t.key, globalNight: dark,nightMode:'manual',paper:'',color:'' } as Partial<Settings>)
                  }}>
                    <i style={{ background: t.bg, color: t.fg, borderColor: t.sub }}>Aa</i><small>{t.label}</small>
                  </button>
                ))}
              </div>
              <button className="btn theme-back" onClick={() => {saveSettings(settings);setPanel('none')}}>完成</button>
            </div>
          )}

          {panel === 'source' && (
            <div className="reader-panel source-panel">
              <div className="panel-head">
                <span>换源 <span className="muted">《{bookName || '当前书籍'}》</span></span>
                <button onClick={() => setPanel('none')}>关闭</button>
              </div>
              <div className="source-panel-tip">
                按书名从 {sourceStates.length || '—'} 个书源同步搜索
                {sourceLoading && sourceStates.length > 0
                  ? `（已完成 ${sourceStates.filter(s => s.status !== 'pending').length}/${sourceStates.length}，结果出现后即可切换）`
                  : ''}，选择其他来源后自动定位到当前章节
              </div>
              <div className="source-panel-list">
                {sourceLoading && sourceCandidates.length === 0 && <div className="loading small">正在搜索各书源…</div>}
                {!sourceLoading && sourceCandidates.length === 0 && <div className="empty small"><p>其他书源暂无此书</p><span>可先在书源管理中启用更多书源</span></div>}
                {sourceCandidates.map((b, i) => {
                  const isCurrent = b.bookUrl === bookUrl
                  const st = sourceStates.find(s => s.id === b.sourceId)
                  return (
                    <div className={'source-cand' + (isCurrent ? ' current' : '')} key={b.sourceId + '|' + b.bookUrl + i}>
                      <div className="sc-main">
                        <div className="sc-title">{b.name}<span className="sc-badge">{b.sourceName || '未知来源'}</span></div>
                        <div className="sc-sub">{b.author || '佚名'}{b.lastChapter ? ' · 最新：' + b.lastChapter : ''}</div>
                        <div className="sc-foot">{st ? (st.status === 'ok' ? `${st.ms}ms` : st.status === 'fail' ? '超时' : '搜索中') : ''}</div>
                      </div>
                      <button
                        className={'btn ' + (isCurrent ? '' : 'primary')}
                        disabled={isCurrent}
                        onClick={() => void switchSource(b)}
                      >{isCurrent ? '当前' : '切换'}</button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {panel === 'layout' && (
            <div className="reader-panel layout-panel">
              <div className="panel-head">详细布局 · 实时预览</div>
              <div className="layout-group">常规</div>
              <div className="layout-card">
                <div className="set-line">
                  <span>状态栏常显</span>
                  <button className={'layout-switch' + (settings.showStatusBar ? ' on' : '')} onClick={() => patch({ showStatusBar: !settings.showStatusBar })}><i /></button>
                </div>
                <div className="set-line">
                  <span>两端对齐 <small>默认左对齐，字距更均匀</small></span>
                  <button className={'layout-switch' + ((settings.textAlign || 'left') === 'justify' ? ' on' : '')} onClick={() => patch({ textAlign: (settings.textAlign || 'left') === 'justify' ? 'left' : 'justify' })}><i /></button>
                </div>
                <div className="set-line">
                  <span>首行缩进</span>
                  <div className="indent-seg">
                    {[0, 1, 2].map(n => (
                      <button key={n} className={(settings.firstLineIndent ?? 2) === n ? 'on' : ''} onClick={() => patch({ firstLineIndent: n })}>{n === 0 ? '无' : n + '字'}</button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="layout-group">正文与标题</div>
              <div className="layout-card">
                <div className="set-line">
                  <span>首页显示标题</span>
                  <button className={'layout-switch' + (settings.showTitle ? ' on' : '')} onClick={() => patch({ showTitle: !settings.showTitle })}><i /></button>
                </div>
                {([
                  ['行高','lineHeight',1.3,2.4,0.1],
                  ['左边距','padX',8,44,2],
                  ['正文粗细','fontWeight',400,700,100],
                  ['标题字号', 'titleSize', 16, 36, 1],
                  ['加粗', 'titleBold', 0, 2, 1],
                  ['字间距', 'letterSpacing', -1, 4, 0.5],
                  ['上边距', 'padTop', 0, 40, 2],
                  ['段间距', 'paraGap', 0, 60, 2]
                ] as const).map(([label, key, min, max, step]) => (
                  <div className="set-line layout-slider" key={key}>
                    <span>{label}</span>
                    <input
                      type="range" min={min} max={max} step={step} value={settings[key]}
                      onChange={e => patch({ [key]: Number(e.target.value) } as Partial<Settings>)}
                    />
                    <button onClick={() => patch({ [key]: Math.min(max, Number((Number(settings[key]) + step).toFixed(2))) } as Partial<Settings>)}>+</button>
                    <b>{settings[key]}</b>
                  </div>
                ))}
              </div>
              <LayoutExtras s={settings} patch={patch}/>
              <div className="layout-actions">
                <button className="btn" onClick={() => setPanel('none')}>取消</button>
                <button className="btn" onClick={() => patch({
                  lineHeight:1.7,padRight:-1,titleGap:18, padX:22, fontWeight:400, titleSize: defaultSettings.titleSize, titleBold: defaultSettings.titleBold,
                  letterSpacing: defaultSettings.letterSpacing, padTop: defaultSettings.padTop,
                  paraGap: defaultSettings.paraGap, showTitle: defaultSettings.showTitle,
                  showStatusBar: defaultSettings.showStatusBar,
                  textAlign: defaultSettings.textAlign, firstLineIndent: defaultSettings.firstLineIndent
                })}>还原</button>
                <button className="btn primary" onClick={() => {saveSettings(settings);setPanel('none')}}>完成</button>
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
