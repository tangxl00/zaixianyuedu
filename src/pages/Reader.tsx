import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { getContentChain, getToc, type Chapter, type ContentResult } from '../api'
import { loadSettings, saveSettings, updateProgress, type Settings } from '../store'

export default function Reader() {
  const [params] = useSearchParams()
  const nav = useNavigate()
  const initialUrl = params.get('url') || ''
  const bookUrl = params.get('book') || ''
  const initialIdx = Number(params.get('idx') || 0)

  const [chapters, setChapters] = useState<Chapter[]>([])
  const [idx, setIdx] = useState(initialIdx)
  const [data, setData] = useState<ContentResult | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [settings, setSettings] = useState<Settings>(() => loadSettings())
  const [showSettings, setShowSettings] = useState(false)
  const topRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!bookUrl) return
    void getToc(bookUrl).then(t => setChapters(t.chapters)).catch(() => {})
  }, [bookUrl])

  const current = chapters[idx]
  const targetUrl = current?.chapterUrl || initialUrl

  useEffect(() => {
    if (!targetUrl) return
    let alive = true
    setLoading(true)
    setError('')
    void getContentChain(targetUrl)
      .then(d => {
        if (!alive) return
        setData(d)
        if (bookUrl && current) updateProgress(bookUrl, current, chapters.length ? ((idx + 1) / chapters.length) * 100 : 0)
        topRef.current?.scrollIntoView({ behavior: 'auto' })
      })
      .catch(e => { if (alive) setError(String((e as Error).message || e)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [targetUrl, bookUrl, current, chapters.length, idx])

  const go = useCallback((next: number) => {
    if (next < 0 || next >= chapters.length) return
    setIdx(next)
    window.scrollTo({ top: 0 })
  }, [chapters.length])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'ArrowLeft') go(idx - 1)
      if (e.key === 'ArrowRight') go(idx + 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go, idx])

  const themeClass = useMemo(() => 'reader theme-' + settings.theme, [settings.theme])

  function patch(p: Partial<Settings>) {
    const next = { ...settings, ...p }
    setSettings(next)
    saveSettings(next)
  }

  return (
    <div className={themeClass} ref={topRef}>
      <div className="reader-bar">
        <button className="btn ghost" onClick={() => nav(bookUrl ? '/book?url=' + encodeURIComponent(bookUrl) : '/')}>← 返回</button>
        <div className="reader-title">{current?.chapterName || data?.title || '正文'}</div>
        <button className="btn ghost" onClick={() => setShowSettings(!showSettings)}>设置</button>
      </div>
      {showSettings && (
        <div className="reader-settings">
          <label>字号 <input type="range" min="14" max="30" value={settings.fontSize} onChange={e => patch({ fontSize: Number(e.target.value) })} /> {settings.fontSize}px</label>
          <label>行距 <input type="range" min="1.3" max="2.4" step="0.1" value={settings.lineHeight} onChange={e => patch({ lineHeight: Number(e.target.value) })} /> {settings.lineHeight.toFixed(1)}</label>
          <label>主题
            <select value={settings.theme} onChange={e => patch({ theme: e.target.value as Settings['theme'] })}>
              <option value="paper">纸张</option>
              <option value="sepia">米黄</option>
              <option value="night">夜间</option>
            </select>
          </label>
          <label className="check"><input type="checkbox" checked={settings.invertChapter} onChange={e => patch({ invertChapter: e.target.checked })} /> 目录倒序</label>
        </div>
      )}
      {error && <div className="error">{error}</div>}
      {loading && <div className="loading">加载正文…</div>}
      {data && !loading && (
        <article
          className="article"
          style={{ fontSize: settings.fontSize + 'px', lineHeight: settings.lineHeight }}
          dangerouslySetInnerHTML={{ __html: data.content }}
        />
      )}
      <div className="reader-nav">
        <button className="btn" disabled={!chapters.length || idx <= 0} onClick={() => go(idx - 1)}>上一章</button>
        <span className="muted">{chapters.length ? idx + 1 + ' / ' + chapters.length : '—'}</span>
        <button className="btn" disabled={!chapters.length || idx >= chapters.length - 1} onClick={() => go(idx + 1)}>下一章</button>
      </div>
      <div className="toc-inline">
        <div className="toc-inline-head">章节目录</div>
        <div className="toc-inline-grid">
          {(settings.invertChapter ? [...chapters].reverse() : chapters).map((c, i) => (
            <button
              key={c.chapterUrl + i}
              className={'toc-chip ' + (c.chapterUrl === targetUrl ? 'active' : '')}
              onClick={() => go(settings.invertChapter ? chapters.length - 1 - i : i)}
            >
              {c.chapterName}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
