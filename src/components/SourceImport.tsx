import { useEffect, useMemo, useRef, useState } from 'react'
import { Capacitor, CapacitorHttp } from '@capacitor/core'
import { ALL_SOURCES, importSources, planSourceImport, type BookSource } from '../booksource/registry'
import BackButton from './BackButton'
import { Icon } from './Icon'
import './SourceImport.css'

const ways = {
  link: { title: '从链接导入', hint: '粘贴书源 JSON 链接', icon: 'chain' },
  file: { title: '从文件导入', hint: '选择手机里的 JSON 文件', icon: 'folder' }
} as const
type Method = keyof typeof ways
const actions = { added: '新增', updated: '更新', skipped: '跳过' }

const PREVIEW_BATCH = 50
const READ_TIMEOUT = 60000
const MAX_BYTES = 32 * 1024 * 1024

function checkSize(size: number) {
  if (size > MAX_BYTES) throw new Error('书源文件超过 32 MB，请分批导入。')
}

function readPack(input: unknown): unknown[] {
  const data = typeof input === 'string' ? JSON.parse(input.trim()) : input
  const rows = Array.isArray(data) ? data : data?.bookSources ?? data?.sources ?? (data ? [data] : [])
  if (!Array.isArray(rows) || !rows.length) throw new Error('没有找到书源，请检查 JSON 内容。')
  if (rows.length > 10000) throw new Error('一次最多导入 10000 个书源，请分批导入。')
  if (!rows.some(row => typeof row?.bookSourceUrl === 'string')) {
    if (rows.some(row => typeof row?.pattern === 'string')) throw new Error('这是净化规则，请选择书源 JSON 文件。')
    if (rows.some(row => typeof row?.url === 'string' && row?.name)) throw new Error('这可能是朗读配置，请选择书源 JSON 文件。')
    throw new Error('没有找到书源，请检查 JSON 内容。')
  }
  return rows
}

async function readFile(file: Blob) {
  checkSize(file.size)
  return file.text()
}

async function readResponse(response: Response) {
  if (!response.ok) throw new Error('无法下载书源，服务器返回 ' + response.status + '。')
  checkSize(Number(response.headers.get('content-length')))
  if (!response.body) return readFile(await response.blob())
  // 逐块检查解压后的体积，避免缺少 Content-Length 的大响应占满内存。
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  const parts: string[] = []
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.byteLength
      checkSize(size)
      parts.push(decoder.decode(value, { stream: true }))
    }
    parts.push(decoder.decode())
    return parts.join('')
  } finally {
    reader.releaseLock()
  }
}

async function readLink(input: string, signal: AbortSignal) {
  let url: URL
  try {
    url = new URL(input.trim())
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error()
  } catch {
    throw new Error('请输入完整的 http 或 https 书源链接。')
  }
  let response: Response
  try {
    response = await fetch(url.href, { signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' })
  } catch (e) {
    // 部分站点未开启跨域读取。仅在原生端改走系统网络，不把书源链接发送到中转。
    if (signal.aborted || !Capacitor.isNativePlatform() || !(e instanceof TypeError)) throw e
    const result = await CapacitorHttp.get({
      url: url.href, responseType: 'text', connectTimeout: 12000, readTimeout: READ_TIMEOUT
    })
    if (signal.aborted) throw new Error('读取已取消。')
    if (result.status < 200 || result.status >= 300) throw new Error('无法下载书源，服务器返回 ' + result.status + '。')
    // Capacitor 对 application/json 会返回解析后的对象，即使 responseType 为 text。
    const data: unknown = result.data
    checkSize(new Blob([typeof data === 'string' ? data : JSON.stringify(data)]).size)
    return data
  }
  return readResponse(response)
}

type Props = {
  sources: BookSource[]
  onClose: () => void
  onImported: (stat: Awaited<ReturnType<typeof importSources>>) => void
}

export default function SourceImport({ sources, onClose, onImported }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const fileField = useRef<HTMLInputElement>(null)
  const request = useRef<AbortController>()
  const [method, setMethod] = useState<Method>()
  const [link, setLink] = useState('')
  const [file, setFile] = useState<File>()
  const [visible, setVisible] = useState(PREVIEW_BATCH)
  const [rows, setRows] = useState<unknown[]>()
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const review = useMemo(() => rows && planSourceImport(rows, sources), [rows, sources])
  const count = review ? review.stat.added + review.stat.updated : 0
  const ready = method === 'link' ? link.trim() : file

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

  // showModal 默认把焦点放在第一个按钮上。聚焦标题便于读屏，键盘仍可 Tab 到关闭按钮。
  useEffect(() => { title.current?.focus({ preventScroll: true }) }, [method, rows])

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
    const timer = window.setTimeout(() => controller.abort(), READ_TIMEOUT)
    try {
      const cancelled = new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(new Error('读取已取消。')), { once: true })
      })
      const input = await Promise.race([method === 'link' ? readLink(link, controller.signal) : readFile(file!), cancelled])
      if (request.current === controller) {
        setVisible(PREVIEW_BATCH)
        setRows(readPack(input))
      }
    } catch (e) {
      if (request.current !== controller) return
      setError(controller.signal.aborted ? '读取超时，请稍后重试。'
        : e instanceof SyntaxError ? 'JSON 格式有误，请检查书源内容。'
        : e instanceof TypeError ? '读取失败，请检查链接、文件或网络。'
        : e instanceof Error ? e.message : '无法读取书源，请重试。')
    } finally {
      window.clearTimeout(timer)
      controller.abort()
      if (request.current === controller) {
        request.current = undefined
        setBusy(false)
      }
    }
  }

  async function confirm() {
    if (!rows || !count || saving) return
    if (sources.length !== ALL_SOURCES.length || sources.some((s, i) => s !== ALL_SOURCES[i])) {
      setError('书源列表刚刚更新，请返回后重新预览。')
      return
    }
    setSaving(true)
    let stat: Awaited<ReturnType<typeof importSources>>
    try { stat = await importSources(rows) }
    catch { setSaving(false); setError('无法保存书源，请检查设备存储空间后重试。'); return }
    onImported(stat)
  }

  return (
    <dialog ref={dialog} className="source-import" aria-labelledby="import-title"
      onCancel={e => { e.preventDefault(); if (!saving) onClose() }}
      onClick={e => { if (!saving && e.target === e.currentTarget) onClose() }}>
      <section className="si-sheet">
        <div className="si-heading">
          {method && !review && <BackButton onBack={back} />}
          <h2 ref={title} tabIndex={-1} id="import-title">{review ? '导入预览' : method ? ways[method].title : '导入书源'}</h2>
          <button className="si-close" aria-label="关闭导入" onClick={onClose} disabled={saving}><Icon name="close" /></button>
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
            {review.entries.slice(0, visible).map((entry, i) => <li key={i}>
              <span>{entry.name}<small>{entry.host}</small></span>
              <em>{actions[entry.action]}{entry.reason && ' · ' + entry.reason}</em>
            </li>)}
            {review.entries.length > visible && <li>
              <button type="button" className="link" onClick={() => setVisible(n => n + PREVIEW_BATCH)}>查看更多（剩余 {review.entries.length - visible} 条）</button>
            </li>}
          </ul>
          <p className="si-tip">{!count ? '没有可导入的书源，请返回检查。' : review.stat.updated ? '更新会覆盖对应的本地书源规则。' : '确认后将书源保存到本机。'}</p>
          {rows && rows.length > 100 && review.stat.added > 0 && <p className="si-tip">一次导入超过 100 条时，新增书源默认关闭，请按需启用。</p>}
          {error && <p className="si-error" role="alert">{error}</p>}
          <div className="si-actions">
            <button className="btn" onClick={back} disabled={saving}>返回</button>
            <button className="btn primary" onClick={confirm} disabled={!count || saving}>{saving ? '保存中…' : '确认导入 ' + count + ' 个书源'}</button>
          </div>
        </> : <form onSubmit={e => { e.preventDefault(); void preview() }} onChange={() => setError('')}>
          {method === 'link' ? <>
            <label className="si-label" htmlFor="si-link">书源链接</label>
            <input id="si-link" value={link} disabled={busy} type="text" inputMode="url" spellCheck={false}
              autoCapitalize="off" autoCorrect="off" autoComplete="off" placeholder="粘贴书源 JSON 链接"
              onChange={e => setLink(e.target.value)} />
          </> : <>
            <input hidden ref={fileField} type="file" accept=".json,application/json" onChange={e => {
              if (e.target.files?.[0]) setFile(e.target.files[0])
              e.target.value = ''
            }} />
            <button className="si-file" type="button" disabled={busy} onClick={() => fileField.current?.click()}>
              <Icon name="folder" />{file?.name || '选择 JSON 文件'}
            </button>
          </>}
          <p className="si-tip">先预览新增和更新的书源，确认后再导入。</p>
          {error && <p className="si-error" role="alert">{error}</p>}
          <button type="submit" className="btn primary" disabled={!ready || busy}>{busy ? '读取中…' : '预览书源'}</button>
        </form>}
      </section>
    </dialog>
  )
}
