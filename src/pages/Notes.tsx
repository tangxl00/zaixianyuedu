import BackButton from '../components/BackButton'
import { Icon } from '../components/Icon'
import {exportFile} from '../backup'
import {quote} from '../reader/Quote'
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
  const [book,setBook]=useState('')
  const [color,setColor]=useState('')
  const [days,setDays]=useState(0)
  const all = useMemo(() => { void version; return loadNotes() }, [version])
  const notes=useMemo(()=>all.filter(n=>(!book||n.bookUrl===book)&&(!color||(color==='mark'?!!n.bookmark:color===n.color))&&(!days||Date.now()-n.createdAt<=days*86400000)),[all,book,color,days])
  async function download(md:boolean){
    const text=notes.map(n=>(md?'## ':'')+n.bookName+' · '+n.chapterName+'\n'+(md?'> ':'')+n.text+'\n'+n.comment).join('\n\n')
    await exportFile(new File([text],md?'笔记.md':'笔记.txt',{type:md?'text/markdown':'text/plain'}))
  }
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
      + '&page='+(n.bookmark?.page||0)+'&offset='+(n.bookmark?.offset??n.offset??0)+'&ratio='+(n.bookmark?.ratio||0)
      + (s ? '&sourceId=' + encodeURIComponent(s.sourceId || '') : ''))
  }

  return (
    <section className="page notes-page">
      <div className="mobile-head">
        <div className="head-left"><BackButton /></div>
        <div className="head-title">笔记与书签</div>
        <div className="head-right">
          {notes.length > 0 && <button className="link" onClick={() => {
            if (window.confirm('确定清空当前筛选范围内的笔记与书签？')) {
              notes.forEach(n => removeNote(n.id))
              setVersion(v => v + 1)
            }
          }}>清空</button>}
        </div>
      </div>

      <div className="storage-card">
        <div className="mini-row results-controls"><select aria-label="书籍" value={book} onChange={e=>setBook(e.target.value)}><option value="">全部书籍</option>
        {[...new Map(all.map(n=>[n.bookUrl,n.bookName]))].map(([id,name])=><option key={id} value={id}>{name}</option>)}</select>
        <select aria-label="颜色" value={color} onChange={e=>setColor(e.target.value)}><option value="">全部颜色</option>
        {Object.entries({yellow:'黄',blue:'蓝',green:'绿',pink:'粉',mark:'书签'}).map(([v,k])=><option value={v} key={v}>{k}</option>)}</select>
        <select value={days} onChange={e=>setDays(+e.target.value)}><option value={0}>全部时间</option><option value={7}>近七天</option><option value={30}>近一月</option></select></div>
        <button disabled={!notes.length} className="btn" onClick={()=>download(false)}>导出 TXT</button>
        <button disabled={!notes.length} className="btn" onClick={()=>download(true)}>导出 Markdown</button>
      </div>
      {notes.length === 0 ? (
        <div className="empty small">
          <div className="empty-icon"><Icon name="notes"/></div>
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
                    <div onClick={()=>goToNote(n)} className={'note-card-quote note-' + n.color}>{n.text}</div>
                    {n.comment && <div className="note-card-comment">{n.comment}</div>}
                    <div className="note-card-foot">
                      <span>{n.chapterName} · {fmtTime(n.createdAt)}</span>
                      <span className="note-card-actions">
                        <button onClick={() => {
                          const next = window.prompt('编辑想法', n.comment)
                          if (next !== null) { updateNote(n.id, { comment: next.trim() }); setVersion(v => v + 1) }
                        }}>编辑</button>
                        <button onClick={() => goToNote(n)}>跳转</button><button onClick={()=>quote(n).catch(e=>alert(String(e)))}>摘抄卡</button>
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
