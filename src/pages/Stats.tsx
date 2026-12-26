import BackButton from '../components/BackButton'
import { Icon } from '../components/Icon'
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { loadSettings,saveSettings,clearReadStats, loadReadStats, loadShelf } from '../store'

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

  const [period,setPeriod]=useState(7)
  const [goal,setGoal]=useState(()=>loadSettings().dailyGoal)
  const [month,setMonth]=useState(()=>dayKey(new Date()).slice(0,7))
  const first=new Date(month+'-01T12:00:00')
  const listen=Object.values(stats.listening||{}).reduce((n,x)=>n+x,0)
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
  const bars = Array.from({ length: period }, (_, i) => {
    const d = new Date(today)
    d.setDate(d.getDate() - (period-1-i))
    const key = dayKey(d)
    return { key, label: String(d.getDate()), sec: stats.days[key] || 0 }
  })
  const maxBar = Math.max(1, ...bars.map(b => b.sec))

  // 年度阅读报告：当年总量 + 月度分布 + 按书排行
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
        <div className="head-left"><BackButton /></div>
        <div className="head-title">阅读统计</div>
        <div className="head-right">
          {stats.totalSeconds > 0 && <button className="link" onClick={() => {
            if (window.confirm('确定清空所有阅读统计数据？')) { clearReadStats(); setVersion(v => v + 1) }
          }}>清空</button>}
        </div>
      </div>

      <div className="storage-card">
        <label>每日目标 <input type="number" min="1" max="720" value={goal} onChange={e=>{const dailyGoal=Math.min(720,Math.max(1,+e.target.value));setGoal(dailyGoal);saveSettings({...loadSettings(),dailyGoal})}}/> 分钟</label>
        <progress value={todaySec} max={goal*60}/>
        <p>今日 {fmtDuration(todaySec)} · {todaySec>=goal*60?'已达标':'还差 '+fmtDuration(goal*60-todaySec)}</p>
        <p>累计阅读 {fmtDuration(Math.max(0,stats.totalSeconds-listen))} · 听书 {fmtDuration(listen)}</p>
        <label>阅读日历 <input type="month" value={month} onChange={e=>{if(e.target.value)setMonth(e.target.value)}}/></label>
        <div className="calendar">{Array.from('日一二三四五六').map(v=><span key={v}>{v}</span>)}
        {Array.from({length:new Date(first.getFullYear(),first.getMonth()+1,0).getDate()},(_,i)=>{
          const secs=stats.days[month+'-'+String(i+1).padStart(2,'0')]||0
          return <span key={i} title={fmtDuration(secs)} style={{gridColumnStart:i===0?first.getDay()+1:undefined}} className={secs>=goal*60?'met':secs?'read':''}>{i+1}</span>
        })}</div>
      </div>
      {stats.totalSeconds === 0 ? (
        <div className="empty small">
          <div className="empty-icon"><Icon name="clock"/></div>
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
            <div className="group-title">阅读趋势 <button onClick={()=>setPeriod(7)}>周</button> / <button onClick={()=>setPeriod(30)}>月</button> · 最近 {period} 天</div>
            <div className="stats-bars">
              {bars.map(b => (
                <div className="stats-bar-col" key={b.key} title={`${b.key} · ${fmtDuration(b.sec)}`}>
                  <div className="stats-bar-track">
                    <div className={'stats-bar-fill' + (b.sec > 0 ? ' active' : '')} style={{ height: b.sec > 0 ? `${Math.max(6, (b.sec / maxBar) * 100)}%` : '3px' }} />
                  </div>
                  <span className="stats-bar-label">{period===7||Number(b.label)%5===0?b.label:''}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="stats-group">
            <div className="group-title">{year} 年度阅读报告</div>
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
