import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import builtin from '../booksource/suduguu.json'
import {
  clearCache, clearReadHistory, loadReadHistory, loadSettings, saveSettings,
  type ReadRecord
} from '../store'

export default function Mine() {
  const [records, setRecords] = useState<ReadRecord[]>([])
  const [night, setNight] = useState(() => loadSettings().globalNight)
  const [sourceOpen, setSourceOpen] = useState(false)
  const [cacheMsg, setCacheMsg] = useState('')
  const nav = useNavigate()

  useEffect(() => { setRecords(loadReadHistory()) }, [])

  function toggleNight() {
    const s = loadSettings()
    const next = { ...s, globalNight: !s.globalNight, theme: (!s.globalNight ? 'night' : 'sepia') as typeof s.theme }
    saveSettings(next)
    setNight(next.globalNight)
    window.dispatchEvent(new Event('zyyue-settings'))
  }

  function doClear() {
    clearCache()
    clearReadHistory()
    setRecords([])
    setCacheMsg('缓存已清理')
    window.setTimeout(() => setCacheMsg(''), 2000)
  }

  return (
    <section className="page mine-page">
      <div className="mobile-head">
        <div className="head-left" />
        <div className="head-title">我的</div>
        <div className="head-right" />
      </div>

      <div className="mine-profile">
        <div className="avatar">阅</div>
        <div>
          <div className="mine-name">在线阅读</div>
          <div className="mine-sub">内置速读谷书源 · Android / iOS</div>
        </div>
      </div>

      <div className="mine-group">
        <div className="group-title">阅读</div>
        <button className="mine-row" onClick={() => document.getElementById('read-history')?.scrollIntoView({ behavior: 'smooth' })}>
          <span className="row-ico">◷</span><span>阅读记录</span><span className="row-count">{records.length}</span><span className="row-arrow">›</span>
        </button>
        <div className="history-block" id="read-history">
          {records.length === 0 ? (
            <div className="history-empty">暂无阅读记录</div>
          ) : records.slice(0, 8).map((r, i) => (
            <button className="history-row" key={i} onClick={() => nav('/read?url=' + encodeURIComponent(r.chapterUrl) + '&book=' + encodeURIComponent(r.bookUrl))}>
              <span>{r.bookName}</span>
              <small>{r.chapterName}</small>
            </button>
          ))}
        </div>
      </div>

      <div className="mine-group">
        <div className="group-title">设置</div>
        <button className="mine-row" onClick={toggleNight}>
          <span className="row-ico">◐</span><span>昼夜模式</span><span className="row-count">{night ? '夜间' : '日间'}</span><span className="row-switch">{night ? '●' : '○'}</span>
        </button>
        <button className="mine-row" onClick={() => setSourceOpen(!sourceOpen)}>
          <span className="row-ico">⛁</span><span>书源管理</span><span className="row-count">{builtin.length} 个</span><span className="row-arrow">›</span>
        </button>
        {sourceOpen && (
          <div className="source-list">
            {builtin.map((s, i) => (
              <div className="source-item" key={i}>
                <div className="source-name">{s.bookSourceName}</div>
                <div className="source-url">{s.bookSourceUrl}</div>
                <div className="source-tag">内置 · 已启用</div>
              </div>
            ))}
          </div>
        )}
        <button className="mine-row" onClick={doClear}>
          <span className="row-ico">♲</span><span>清理缓存</span><span className="row-count">{cacheMsg || '搜索与阅读记录'}</span><span className="row-arrow">›</span>
        </button>
        <div className="mine-row static">
          <span className="row-ico">ⓘ</span><span>软件版本</span><span className="row-count">v1.2.0</span>
        </div>
      </div>
    </section>
  )
}
