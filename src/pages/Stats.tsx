import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { clearReadStats, loadReadStats, loadShelf } from '../store'

function fmtDuration(sec: number): string {
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (h > 0) return `${h}小时${m}分`
  if (m > 0) return `${m}分钟`
  return `${Math.floor(sec)}秒`
}

function dayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export default function Stats() {
  const nav = useNavigate()
  const [version, setVersion] = useState(0)
  const stats = useMemo(() => { void version; return loadReadStats() }, [version])
  const shelf = useMemo(() => loadShelf(), [])

  const today = new Date()
  const todayKey = dayKey(today)
  const todaySec = stats.days[todayKey] || 0
  const dayCount = Object.values(stats.days).filter(s => s > 0).length

  // 连续阅读天数：从今天（若今天未读则从昨天）向前逐日累加。
  let streak = 0
  const cursor = new Date(today)
  if (!(stats.days[dayKey(cursor)] > 0)) cursor.setDate(cursor.getDate() - 1)
  while (stats.days[dayKey(cursor)] > 0) {
    streak++
    cursor.setDate(cursor.getDate() - 1)
  }

  // 最近 14 天柱状图
  const bars = Array.from({ length: 14 }, (_, i) => {
    const d = new Date(today)
    d.setDate(d.getDate() - (13 - i))
    const key = dayKey(d)
    return { key, label: String(d.getDate()), sec: stats.days[key] || 0 }
  })
  const maxBar = Math.max(1, ...bars.map(b => b.sec))

  // 年度账单：当年总量 + 月度分布 + 按书排行
  const year = today.getFullYear()
  const monthSec = Array.from({ length: 12 }, (_, i) => {
    const prefix = `${year}-${String(i + 1).padStart(2, '0')}`
    return Object.entries(stats.days).reduce((sum, [k, v]) => k.startsWith(prefix) ? sum + v : sum, 0)
  })
  const yearSec = monthSec.reduce((a, b) => a + b, 0)
  const yearDays = Object.keys(stats.days).filter(k => k.startsWith(`${year}-`) && stats.days[k] > 0).length
  const maxMonth = Math.max(1, ...monthSec)
  const bookRank = Object.entries(stats.books)
    .map(([url, sec]) => ({ url, sec, name: stats.bookNames[url] || shelf.find(b => b.url === url)?.name || '未知书籍' }))
    .sort((a, b) => b.sec - a.sec)
    .slice(0, 10)

  return (
    <section className="page stats-page">
      <div className="mobile-head">
        <div className="head-left" />
        <div className="head-title">阅读统计</div>
        <div className="head-right">
          {stats.totalSeconds > 0 && <button className="link" onClick={() => {
            if (window.confirm('确定清空所有阅读统计数据？')) { clearReadStats(); setVersion(v => v + 1) }
          }}>清空</button>}
        </div>
      </div>

      {stats.totalSeconds === 0 ? (
        <div className="empty small">
          <div className="empty-icon">◷</div>
          <p>暂无阅读数据</p>
          <span>进入任意书籍阅读后自动累计</span>
        </div>
      ) : (
        <>
          <div className="stats-hero">
            <div className="stats-hero-label">累计阅读</div>
            <div className="stats-hero-value">{fmtDuration(stats.totalSeconds)}</div>
            <div className="stats-hero-sub">共 {dayCount} 天 · 连续 {streak} 天 · 今日 {fmtDuration(todaySec)}</div>
          </div>

          <div className="stats-group">
            <div className="group-title">最近 14 天</div>
            <div className="stats-bars">
              {bars.map(b => (
                <div className="stats-bar-col" key={b.key} title={`${b.key} · ${fmtDuration(b.sec)}`}>
                  <div className="stats-bar-track">
                    <div className={'stats-bar-fill' + (b.sec > 0 ? ' active' : '')} style={{ height: b.sec > 0 ? `${Math.max(6, (b.sec / maxBar) * 100)}%` : '3px' }} />
                  </div>
                  <span className="stats-bar-label">{b.label}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="stats-group">
            <div className="group-title">{year} 年度账单</div>
            <div className="stats-year-summary">
              <div><b>{fmtDuration(yearSec)}</b><span>本年阅读</span></div>
              <div><b>{yearDays}</b><span>阅读天数</span></div>
              <div><b>{bookRank.length}</b><span>读过的书</span></div>
            </div>
            <div className="stats-months">
              {monthSec.map((sec, i) => (
                <div className="stats-month" key={i} title={`${i + 1}月 · ${fmtDuration(sec)}`}>
                  <div className="stats-month-track"><div className="stats-month-fill" style={{ height: sec > 0 ? `${Math.max(4, (sec / maxMonth) * 100)}%` : '0' }} /></div>
                  <span>{i + 1}</span>
                </div>
              ))}
            </div>
          </div>

          {bookRank.length > 0 && (
            <div className="stats-group">
              <div className="group-title">书籍排行</div>
              {bookRank.map((b, i) => (
                <button className="stats-book-row" key={b.url} onClick={() => {
                  const s = loadShelf().find(x => x.url === b.url)
                  if (s) nav('/book?url=' + encodeURIComponent(b.url) + '&sourceId=' + encodeURIComponent(s.sourceId || ''))
                }}>
                  <span className="stats-rank">{i + 1}</span>
                  <span className="stats-book-name">{b.name}</span>
                  <span className="stats-book-time">{fmtDuration(b.sec)}</span>
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  )
}
