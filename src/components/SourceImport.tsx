import { useEffect, useMemo, useRef, useState } from 'react'
import { ALL_SOURCES, importSources, planSourceImport, type BookSource } from '../booksource/registry'
import { SOURCE_PACK_URL } from '../booksource/cloud-sync'
import BackButton from './BackButton'
import { Icon } from './Icon'
import './SourceImport.css'

const ways = {
  link: { title: '从链接导入', hint: '输入书源网址或使用云端链接', icon: 'chain' },
  file: { title: '从文件导入', hint: '选择手机里的 JSON 文件', icon: 'folder' },
  paste: { title: '粘贴导入', hint: '粘贴单条书源或书源列表', icon: 'clipboard' }
} as const
type Method = keyof typeof ways
const actions = { added: '新增', updated: '更新', skipped: '跳过' }

function readPack(text: string): unknown[] {
  const data = JSON.parse(text.trim())
  const rows = Array.isArray(data) ? data : data?.bookSources ?? data?.sources ?? (data?.bookSourceUrl ? [data] : [])
  if (!Array.isArray(rows) || !rows.length) throw new Error('没有找到书源，请检查 JSON 内容。')
  return rows
}

async function readLink(input: string, signal: AbortSignal) {
  let url: URL
  try {
    url = new URL(input.trim())
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error()
  } catch {
    throw new Error('请输入完整的 http 或 https 书源链接。')
  }
  const response = await fetch(url.href, { signal, cache: 'no-store', credentials: 'omit' })
  if (!response.ok) throw new Error('无法下载书源，服务器返回 ' + response.status + '。')
  return response.text()
}

type Props = {
  sources: BookSource[]
  onClose: () => void
  onImported: (stat: ReturnType<typeof importSources>) => void
}

export default function SourceImport({ sources, onClose, onImported }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const fileField = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController>()
  const [method, setMethod] = useState<Method>()
  const [link, setLink] = useState('')
  const [file, setFile] = useState<File>()
  const [paste, setPaste] = useState('')
  const [rows, setRows] = useState<unknown[]>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const review = useMemo(() => rows && planSourceImport(rows, sources), [rows, sources])
  const count = review ? review.stat.added + review.stat.updated : 0
  const ready = method === 'link' ? link.trim() : method === 'file' ? file : paste.trim()

  useEffect(() => {
    const box = dialog.current!
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    if (box.showModal) box.showModal()
    else box.setAttribute('open', '')
    return () => {
      request.current?.abort()
      request.current = undefined
      document.body.style.overflow = previous
      box.close?.()
    }
  }, [])

  function back() {
    request.current?.abort()
    request.current = undefined
    setBusy(false)
    setError('')
    if (rows) setRows(undefined)
    else setMethod(undefined)
  }

  async function preview() {
    if (!ready || request.current) return
    setError('')
    setBusy(true)
    const controller = request.current = new AbortController()
    const timer = window.setTimeout(() => controller.abort(), 12000)
    try {
      const text = method === 'link' ? await readLink(link, controller.signal)
        : method === 'file' ? await file!.text() : paste
      if (request.current === controller) setRows(readPack(text))
    } catch (e) {
      if (request.current !== controller) return
      setError(controller.signal.aborted ? '读取超时，请稍后重试。'
        : e instanceof SyntaxError ? 'JSON 格式有误，请检查书源内容。'
        : e instanceof TypeError ? '读取失败，请检查链接、文件或网络。'
        : e instanceof Error ? e.message : '无法读取书源，请重试。')
    } finally {
      window.clearTimeout(timer)
      if (request.current === controller) {
        request.current = undefined
        setBusy(false)
      }
    }
  }

  function confirm() {
    if (!rows || !count) return
    if (sources.length !== ALL_SOURCES.length || sources.some((s, i) => s !== ALL_SOURCES[i])) {
      setError('书源列表刚刚更新，请返回后重新预览。')
      return
    }
    let stat: ReturnType<typeof importSources>
    try { stat = importSources(rows) }
    catch { setError('无法保存书源，请检查设备存储空间后重试。'); return }
    onImported(stat)
  }

  return (
    <dialog ref={dialog} className="source-import" aria-labelledby="import-title"
      onCancel={e => { e.preventDefault(); onClose() }}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <section className="si-sheet">
        <div className="si-heading">
          {method && !review && <BackButton onBack={back} />}
          <h2 id="import-title">{review ? '导入预览' : method ? ways[method].title : '导入书源'}</h2>
          <button className="si-close" aria-label="关闭导入" onClick={onClose}><Icon name="close" /></button>
        </div>
        {!method ? <>
          {(Object.keys(ways) as Method[]).map(key => <button className="si-choice" key={key} onClick={() => setMethod(key)}>
            <span><Icon name={ways[key].icon} /></span>
            <span>{ways[key].title}<small>{ways[key].hint}</small></span>
            <Icon name="right" />
          </button>)}
          <button className="btn ghost" onClick={onClose}>取消</button>
        </> : review ? <>
          <ul className="si-review">
            {(Object.keys(actions) as (keyof typeof actions)[]).map(k => <li key={k}><b>{review.stat[k]}</b>{actions[k]}</li>)}
          </ul>
          <ul className="si-names">
            {review.entries.map((entry, i) => <li key={i}>
              <span>{entry.name}<small>{entry.host}</small></span>
              <em>{actions[entry.action]}{entry.reason && ' · ' + entry.reason}</em>
            </li>)}
          </ul>
          <p className="si-tip">{count ? '更新会覆盖同一书源的规则，内置书源不受影响。' : '没有可导入的书源，请返回检查。'}</p>
          {error && <p className="si-error" role="alert">{error}</p>}
          <div className="si-actions">
            <button className="btn" onClick={back}>返回</button>
            <button className="btn primary" onClick={confirm} disabled={!count}>确认导入 {count} 个书源</button>
          </div>
        </> : <form onSubmit={e => { e.preventDefault(); void preview() }} onChange={() => setError('')}>
          {method === 'link' ? <>
            <div className="si-label">
              <label htmlFor="si-link">书源链接</label>
              <button type="button" disabled={busy} onClick={() => { setLink(SOURCE_PACK_URL); setError('') }}><Icon name="cloud" />填入云端链接</button>
            </div>
            <input id="si-link" value={link} disabled={busy} type="text" inputMode="url" spellCheck={false}
              autoCapitalize="off" autoCorrect="off" autoComplete="off" placeholder="粘贴书源 JSON 链接"
              onChange={e => setLink(e.target.value)} />
          </> : method === 'file' ? <>
            <input hidden ref={fileField} type="file" accept=".json,application/json" onChange={e => {
              if (e.target.files?.[0]) setFile(e.target.files[0])
              e.target.value = ''
            }} />
            <button className="si-file" type="button" disabled={busy} onClick={() => fileField.current?.click()}>
              <Icon name="folder" />{file?.name || '选择 JSON 文件'}
            </button>
          </> : <>
            <label className="si-label" htmlFor="si-paste">书源内容</label>
            <textarea id="si-paste" value={paste} disabled={busy} rows={5} spellCheck={false}
              placeholder="粘贴单条书源或书源列表的 JSON" onChange={e => setPaste(e.target.value)} />
          </>}
          <p className="si-tip">先预览新增和更新的书源，确认后再导入。</p>
          {error && <p className="si-error" role="alert">{error}</p>}
          <button type="submit" className="btn primary" disabled={!ready || busy}>{busy ? '读取中…' : '预览书源'}</button>
        </form>}
      </section>
    </dialog>
  )
}
