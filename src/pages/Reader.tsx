import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { getContentChain, getToc, type Chapter, type ContentResult } from '../api'
import { loadSettings, loadShelf, saveSettings, updateProgress, type PageMode, type Settings, type ThemeName } from '../store'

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

function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim()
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
  const [speaking, setSpeaking] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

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
    if (isLocal) {
      const local = current as LocalChapter | undefined
      const html = (local?.content || '').split('\n').filter(Boolean).map(l => '<p>' + l + '</p>').join('')
      setData({ title: local?.chapterName || '正文', content: html, nextUrl: '' })
      setLoading(false)
      return
    }
    void getContentChain(targetUrl)
      .then(d => {
        if (!alive) return
        setData(d)
        if (bookUrl && current) updateProgress(bookUrl, current, chapters.length ? ((idx + 1) / chapters.length) * 100 : 0)
      })
      .catch(e => { if (alive) setError(String((e as Error).message || e)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [targetUrl, bookUrl, current, chapters.length, idx, isLocal])

  const go = useCallback((next: number) => {
    if (next < 0 || next >= chapters.length) return
    setIdx(next)
    setData(null)
    setPanel('none')
    window.scrollTo({ top: 0 })
  }, [chapters.length])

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

  function toggleSpeak() {
    if (!('speechSynthesis' in window)) return
    if (speaking) {
      window.speechSynthesis.cancel()
      setSpeaking(false)
      return
    }
    const text = data ? htmlToText(data.content) : ''
    if (!text) return
    const utter = new SpeechSynthesisUtterance(text.slice(0, 6000))
    utter.lang = 'zh-CN'
    utter.rate = 1
    utter.onend = () => setSpeaking(false)
    utter.onerror = () => setSpeaking(false)
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(utter)
    setSpeaking(true)
  }

  useEffect(() => () => { if ('speechSynthesis' in window) window.speechSynthesis.cancel() }, [])

  const theme = useMemo(() => THEMES.find(t => t.key === settings.theme) || THEMES[0], [settings.theme])
  const pageClass = 'reader reader-' + settings.pageMode

  return (
    <div className={pageClass} ref={rootRef} style={{ background: theme.bg, color: theme.fg, filter: `brightness(${settings.brightness})` }}>
      <div className="reader-top">
        <button className="icon-btn" onClick={() => nav(bookUrl ? '/book?url=' + encodeURIComponent(bookUrl) : '/')}>‹</button>
        <div className=" reader-top-title">{current?.chapterName || data?.title || '正文'}</div>
        <button className="icon-btn" onClick={() => setChrome(!chrome)}>⋯</button>
      </div>

      {error && <div className="error">{error}</div>}
      {loading && <div className="loading">加载正文…</div>}
      <div
        className="article-area"
        onClick={() => { setChrome(!chrome); if (panel !== 'none') setPanel('none') }}
      >
        <article
          className="article"
          style={{ fontSize: settings.fontSize + 'px', lineHeight: settings.lineHeight }}
          dangerouslySetInnerHTML={{ __html: data?.content || '' }}
        />
      </div>

      <div className="reader-progress">
        <button disabled={idx <= 0} onClick={() => go(idx - 1)}>上一章</button>
        <span>{chapters.length ? (idx + 1) + ' / ' + chapters.length : '—'}</span>
        <button disabled={idx >= chapters.length - 1} onClick={() => go(idx + 1)}>下一章</button>
      </div>

      {chrome && (
        <div className="reader-chrome" onClick={e => e.stopPropagation()}>
          <div className="chrome-bar">
            <button className={panel === 'toc' ? 'on' : ''} onClick={() => setPanel(panel === 'toc' ? 'none' : 'toc')}>
              <span>☰</span><small>目录</small>
            </button>
            <button onClick={toggleDayNight}>
              <span>{settings.theme === 'night' ? '☾' : '☀'}</span><small>{settings.theme === 'night' ? '黑夜' : '白天'}</small>
            </button>
            <button className={speaking ? 'on' : ''} onClick={toggleSpeak}>
              <span>♪</span><small>{speaking ? '停止' : '听书'}</small>
            </button>
            <button className={panel === 'settings' ? 'on' : ''} onClick={() => setPanel(panel === 'settings' ? 'none' : 'settings')}>
              <span>⚙</span><small>设置</small>
            </button>
          </div>

          {panel === 'toc' && (
            <div className="reader-panel">
              <div className="panel-head">目录 <span className="muted">共 {chapters.length} 章</span></div>
              <div className="panel-toc">
                {(settings.invertChapter ? [...chapters].reverse() : chapters).map((c, i) => (
                  <button
                    key={c.chapterUrl + i}
                    className={c.chapterUrl === targetUrl ? 'on' : ''}
                    onClick={() => go(settings.invertChapter ? chapters.length - 1 - i : i)}
                  >{c.chapterName}</button>
                ))}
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
    </div>
  )
}
