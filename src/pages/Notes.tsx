import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { loadNotes, loadShelf, removeNote, updateNote, type Note } from '../store'

function fmtTime(t: number): string {
  const d = new Date(t)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

export default function Notes() {
  const nav = useNavigate()
  const [version, setVersion] = useState(0)
  const notes = useMemo(() => { void version; return loadNotes() }, [version])
  const shelf = useMemo(() => loadShelf(), [])

  // 按书名分组
  const groups = useMemo(() => {
    const map = new Map<string, Note[]>()
    for (const n of notes) {
      const key = n.bookUrl + '|' + n.bookName
      const list = map.get(key) || []
      list.push(n)
      map.set(key, list)
    }
    return Array.from(map.entries())
  }, [notes])

  function goToNote(n: Note) {
    const s = shelf.find(b => b.url === n.bookUrl)
    nav('/read?url=' + encodeURIComponent(n.chapterUrl)
      + '&book=' + encodeURIComponent(n.bookUrl)
      + '&name=' + encodeURIComponent(n.bookName)
      + '&page='+(n.bookmark?.page||0)+'&offset='+(n.bookmark?.offset||0)+'&ratio='+(n.bookmark?.ratio||0)
      + (s ? '&sourceId=' + encodeURIComponent(s.sourceId || '') : ''))
  }

  return (
    <section className="page notes-page">
      <div className="mobile-head">
        <div className="head-left" />
        <div className="head-title">笔记与书签</div>
        <div className="head-right">
          {notes.length > 0 && <button className="link" onClick={() => {
            if (window.confirm('确定清空全部划线、笔记与书签？')) {
              notes.forEach(n => removeNote(n.id))
              setVersion(v => v + 1)
            }
          }}>清空</button>}
        </div>
      </div>

      {notes.length === 0 ? (
        <div className="empty small">
          <div className="empty-icon">✎</div>
          <p>暂无笔记</p>
          <span>阅读时长按正文选中文字，即可划线或写想法</span>
        </div>
      ) : (
        <div className="notes-groups">
          {groups.map(([key, list]) => {
            const [bookUrl, bookName] = key.split('|')
            return (
              <div className="notes-group" key={key}>
                <div className="notes-group-head">
                  <span>{bookName}</span>
                  <span className="muted">{list.length} 条</span>
                </div>
                {list.map(n => (
                  <div className="note-card" key={n.id}>
                    <div className={'note-card-quote note-' + n.color}>{n.text}</div>
                    {n.comment && <div className="note-card-comment">{n.comment}</div>}
                    <div className="note-card-foot">
                      <span>{n.chapterName} · {fmtTime(n.createdAt)}</span>
                      <span className="note-card-actions">
                        <button onClick={() => {
                          const next = window.prompt('编辑想法', n.comment)
                          if (next !== null) { updateNote(n.id, { comment: next.trim() }); setVersion(v => v + 1) }
                        }}>编辑</button>
                        <button onClick={() => goToNote(n)}>跳转</button>
                        <button onClick={() => { removeNote(n.id); setVersion(v => v + 1) }}>删除</button>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
