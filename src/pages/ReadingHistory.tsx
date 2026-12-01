import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { clearReadHistory, loadReadHistory, type ReadRecord } from '../store'

function fmtTime(t: number): string {
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export default function ReadingHistory() {
  const [records, setRecords] = useState<ReadRecord[]>([])
  const nav = useNavigate()

  useEffect(() => { setRecords(loadReadHistory()) }, [])

  function clear() {
    clearReadHistory()
    setRecords([])
  }

  return (
    <section className="page history-page">
      <div className="mobile-head">
        <div className="head-left">
          <button className="icon-btn" onClick={() => nav(-1)}>‹</button>
        </div>
        <div className="head-title">阅读记录</div>
        <div className="head-right">
          {records.length > 0 && <button className="link" onClick={clear}>清空</button>}
        </div>
      </div>

      {records.length === 0 ? (
        <div className="empty small">
          <div className="empty-icon">◷</div>
          <p>暂无阅读记录</p>
          <span>开始阅读后会自动记录</span>
        </div>
      ) : (
        <div className="history-list-full">
          {records.map((r, i) => (
            <button
              className="history-full-row"
              key={r.bookUrl + r.chapterUrl + i}
              onClick={() => nav('/read?url=' + encodeURIComponent(r.chapterUrl) + '&book=' + encodeURIComponent(r.bookUrl))}
            >
              <div className="hfr-main">
                <div className="hfr-book">{r.bookName}</div>
                <div className="hfr-chapter">{r.chapterName}</div>
              </div>
              <div className="hfr-side">
                <div className="hfr-time">{fmtTime(r.time)}</div>
                <div className="hfr-progress">{Math.round(r.progress || 0)}%</div>
              </div>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
