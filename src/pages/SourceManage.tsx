import { useEffect, useRef, useState, type ChangeEvent, type TouchEvent } from 'react'
import {
  ALL_SOURCES, exportSources, importSources, removeSource, updateSource,
  type BookSource
} from '../booksource/registry'
import { clearSourceCache, probeSource, type SourceProbe } from '../api'
import { loadSourceEnabled, saveSourceEnabled } from '../store'

const PACK_URL = 'https://suduguu-relay.app.workbuddy.host/novel-sources.json?sharecode=4IPYOT3MKX'
const RULE_KEYS = ['ruleSearch', 'ruleExplore', 'ruleBookInfo', 'ruleToc', 'ruleContent'] as const

type Modal = 'import' | 'export' | null

function latencyText(p?: SourceProbe): string {
  if (!p) return '未检测'
  if (p.state === 'down') return '不可达'
  if (p.state === 'unknown') return '网络受限'
  if (p.state === 'limited') return `${p.ms} ms · 站点限制 ${p.status}`
  return `${p.ms} ms`
}

function latencyClass(p?: SourceProbe): string {
  if (!p) return ''
  return p.state === 'down' ? 'bad' : p.state === 'ok' ? '' : 'warn'
}

function toArray(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw
  if (raw && typeof raw === 'object') {
    const o = raw as Record<string, unknown>
    if (Array.isArray(o.bookSources)) return o.bookSources
    if (Array.isArray(o.sources)) return o.sources
    return [raw]
  }
  return []
}

export default function SourceManage() {
  const [sources, setSources] = useState<BookSource[]>(() => [...ALL_SOURCES])
  const [sourceState, setSourceState] = useState<Record<string, boolean>>(() => loadSourceEnabled())
  const [latency, setLatency] = useState<Record<string, SourceProbe>>({})
  const [testing, setTesting] = useState(false)
  const [modal, setModal] = useState<Modal>(null)
  const [importUrl, setImportUrl] = useState(PACK_URL)
  const [importText, setImportText] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState({ name: '', url: '', searchUrl: '', group: '', rules: '' })
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const touchX = useRef<number | null>(null)

  useEffect(() => { setSources([...ALL_SOURCES]) }, [])

  function refresh() {
    clearSourceCache()
    setSources([...ALL_SOURCES])
    window.dispatchEvent(new Event('zyyue-sources'))
  }

  const isOn = (s: BookSource) => {
    const saved = sourceState[s.id]
    return saved === undefined ? !!s.enabledDefault : saved
  }

  function toggleSource(s: BookSource) {
    const next = { ...sourceState, [s.id]: !isOn(s) }
    setSourceState(next)
    saveSourceEnabled(next)
    clearSourceCache()
    window.dispatchEvent(new Event('zyyue-sources'))
  }

  async function testSources() {
    setTesting(true)
    setMsg('')
    const results: Record<string, SourceProbe> = {}
    await Promise.all(sources.map(async s => { results[s.id] = await probeSource(s) }))
    setLatency(results)
    setTesting(false)
  }

  function applyImport(raw: unknown, label: string) {
    const list = toArray(raw)
    if (!list.length) { setMsg(`${label}：没有找到书源数据`); return }
    const stat = importSources(list)
    refresh()
    setMsg(`${label}：新增 ${stat.added}，更新 ${stat.updated}，跳过 ${stat.skipped}`)
    setModal(null)
    setImportText('')
  }

  async function importFromUrl() {
    setBusy(true)
    setMsg('')
    try {
      const url = importUrl.trim() || PACK_URL
      const resp = await fetch(url, { cache: 'no-store' })
      if (!resp.ok) throw new Error('HTTP ' + resp.status)
      const text = await resp.text()
      let json: unknown
      try { json = JSON.parse(text) } catch { throw new Error('链接内容不是 JSON') }
      applyImport(json, '链接导入')
    } catch (e) {
      setMsg('导入失败：' + String((e as Error).message || e))
    } finally {
      setBusy(false)
    }
  }

  function importFromFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      try { applyImport(JSON.parse(String(reader.result || '')), '文件导入') }
      catch (err) { setMsg('文件解析失败：' + String((err as Error).message || err)) }
    }
    reader.onerror = () => setMsg('文件读取失败')
    reader.readAsText(file, 'utf-8')
    e.target.value = ''
  }

  function importFromText() {
    try { applyImport(JSON.parse(importText), '粘贴导入') }
    catch (e) { setMsg('JSON 解析失败：' + String((e as Error).message || e)) }
  }

  const exportText = JSON.stringify(exportSources(), null, 2)

  function downloadExport() {
    try {
      const blob = new Blob([exportText], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'zaixianyuedu-sources.json'
      document.body.appendChild(a)
      a.click()
      a.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 2000)
      setMsg(`已导出 ${sources.length} 个书源`)
    } catch (e) {
      setMsg('下载失败：' + String((e as Error).message || e))
    }
  }

  async function copyExport() {
    try {
      if (!navigator.clipboard) throw new Error('当前环境不支持剪贴板')
      await navigator.clipboard.writeText(exportText)
      setMsg('书源 JSON 已复制')
    } catch (e) {
      setMsg('复制失败：' + String((e as Error).message || e))
    }
  }

  function onTouchStart(e: TouchEvent<HTMLDivElement>, id: string) {
    touchX.current = e.touches[0]?.clientX ?? null
    if (openId && openId !== id) setOpenId(null)
  }

  function onTouchEnd(e: TouchEvent<HTMLDivElement>, id: string) {
    if (touchX.current === null) return
    const dx = (e.changedTouches[0]?.clientX ?? touchX.current) - touchX.current
    touchX.current = null
    if (dx < -45) setOpenId(id)
    else if (dx > 45) setOpenId(null)
  }

  function startEdit(s: BookSource) {
    if (s.builtin) return
    setEditId(s.id)
    setEditForm({
      name: s.bookSourceName,
      url: s.bookSourceUrl,
      searchUrl: s.searchUrl || '',
      group: s.bookSourceGroup || '小说',
      rules: JSON.stringify({
        ruleSearch: s.ruleSearch || {}, ruleExplore: s.ruleExplore || {},
        ruleBookInfo: s.ruleBookInfo || {}, ruleToc: s.ruleToc || {},
        ruleContent: s.ruleContent || {}
      }, null, 2)
    })
    setOpenId(null)
  }

  function saveEdit() {
    if (!editId) return
    let rules: Record<string, unknown> = {}
    try { rules = JSON.parse(editForm.rules || '{}') }
    catch { setMsg('规则 JSON 解析失败，未保存'); return }
    const patch: Record<string, unknown> = {
      bookSourceName: editForm.name.trim() || '未命名书源',
      bookSourceUrl: editForm.url.trim(),
      searchUrl: editForm.searchUrl.trim(),
      bookSourceGroup: editForm.group.trim() || '小说'
    }
    for (const k of RULE_KEYS) {
      if (rules[k] && typeof rules[k] === 'object') patch[k] = rules[k]
    }
    const ok = updateSource(editId, patch as Partial<BookSource>)
    if (!ok) { setMsg('更新失败：内置源不可编辑或域名冲突'); return }
    refresh()
    setEditId(null)
    setMsg('书源已更新')
  }

  function doDelete() {
    if (!deleteId) return
    const ok = removeSource(deleteId)
    setDeleteId(null)
    setOpenId(null)
    if (!ok) { setMsg('删除失败：内置源不可删除'); return }
    refresh()
    setMsg('书源已删除')
  }

  const editSource = editId ? sources.find(s => s.id === editId) : undefined
  const deleteSource = deleteId ? sources.find(s => s.id === deleteId) : undefined

  return (
    <section className="page source-manage-page">
      <div className="mobile-head">
        <div className="head-left" />
        <div className="head-title">书源管理</div>
        <div className="head-right" />
      </div>

      <div className="sm-toolbar">
        <button className="btn primary" onClick={() => setModal('import')}>导入书源</button>
        <button className="btn" onClick={testSources} disabled={testing}>{testing ? '检测中…' : '检测书源延迟'}</button>
        <button className="btn" onClick={() => setModal('export')}>导出书源</button>
      </div>
      {msg && <div className="sm-msg">{msg}</div>}

      <div className="sm-summary">
        共 {sources.length} 个书源 · 启用 {sources.filter(isOn).length} 个 · 速读谷为默认内置源
      </div>

      <div className="sm-list">
        {sources.map(s => {
          const locked = !!s.builtin
          const on = isOn(s)
          const p = latency[s.id]
          const opened = openId === s.id && !locked
          return (
            <div className={'sm-item' + (opened ? ' sm-open' : '') + (on ? '' : ' sm-off')} key={s.id}>
              {!locked && (
                <div className="sm-ops">
                  <button onClick={() => startEdit(s)}>编辑</button>
                  <button className="danger" onClick={() => setDeleteId(s.id)}>删除</button>
                </div>
              )}
              <div
                className="sm-row"
                onTouchStart={e => onTouchStart(e, s.id)}
                onTouchEnd={e => onTouchEnd(e, s.id)}
                onClick={() => { if (opened) setOpenId(null) }}
              >
                <div className="sm-head">
                  <div className="sm-name">
                    {s.bookSourceName}
                    {locked && <span className="sm-builtin">内置</span>}
                  </div>
                  <div className="sm-head-actions">
                    {!locked && (
                      <button className="sm-hint" onClick={e => { e.stopPropagation(); setOpenId(opened ? null : s.id) }}>⋯</button>
                    )}
                    <button
                      className={'source-switch' + (on ? ' on' : '')}
                      onClick={e => { e.stopPropagation(); toggleSource(s) }}
                    >{on ? '启用' : '停用'}</button>
                  </div>
                </div>
                <div className="source-url">{s.bookSourceUrl}</div>
                <div className="source-foot">
                  <span className="source-tag">{s.bookSourceGroup || '小说'}</span>
                  <span className={'source-latency ' + latencyClass(p)}>{latencyText(p)}</span>
                </div>
              </div>
            </div>
          )
        })}
      </div>

      <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={importFromFile} />

      {modal === 'import' && (
        <div className="shelf-dialog-mask" onClick={() => setModal(null)}>
          <div className="sm-dialog" onClick={e => e.stopPropagation()}>
            <div className="shelf-dialog-title">导入书源</div>
            <div className="sm-field">
              <label>书源 JSON 链接</label>
              <input value={importUrl} onChange={e => setImportUrl(e.target.value)} placeholder="https://…/novel-sources.json" />
            </div>
            <div className="sm-dialog-actions">
              <button className="btn primary" disabled={busy} onClick={importFromUrl}>{busy ? '导入中…' : '从链接导入'}</button>
              <button className="btn" onClick={() => fileRef.current?.click()}>从文件导入</button>
            </div>
            <div className="sm-field">
              <label>或直接粘贴 JSON</label>
              <textarea rows={5} value={importText} onChange={e => setImportText(e.target.value)} placeholder='[{"bookSourceName":"...","bookSourceUrl":"https://..."}]' />
            </div>
            <div className="sm-dialog-actions">
              <button className="btn" onClick={importFromText}>导入粘贴内容</button>
              <button className="btn ghost" onClick={() => setModal(null)}>取消</button>
            </div>
            <div className="sm-tip">支持 Legado JSON 数组或单条书源；内置速读谷不会被覆盖。</div>
          </div>
        </div>
      )}

      {modal === 'export' && (
        <div className="shelf-dialog-mask" onClick={() => setModal(null)}>
          <div className="sm-dialog" onClick={e => e.stopPropagation()}>
            <div className="shelf-dialog-title">导出书源 · JSON</div>
            <div className="sm-field">
              <label>当前 {sources.length} 个书源</label>
              <textarea rows={9} readOnly value={exportText} />
            </div>
            <div className="sm-dialog-actions">
              <button className="btn primary" onClick={downloadExport}>下载 JSON</button>
              <button className="btn" onClick={copyExport}>复制</button>
              <button className="btn ghost" onClick={() => setModal(null)}>关闭</button>
            </div>
            <div className="sm-tip">导出的 JSON 可在本应用或其他 Legado 兼容阅读器中重新导入。</div>
          </div>
        </div>
      )}

      {editSource && (
        <div className="shelf-dialog-mask" onClick={() => setEditId(null)}>
          <div className="sm-dialog" onClick={e => e.stopPropagation()}>
            <div className="shelf-dialog-title">编辑书源</div>
            <div className="sm-field"><label>名称</label><input value={editForm.name} onChange={e => setEditForm({ ...editForm, name: e.target.value })} /></div>
            <div className="sm-field"><label>书源地址</label><input value={editForm.url} onChange={e => setEditForm({ ...editForm, url: e.target.value })} /></div>
            <div className="sm-field"><label>搜索地址</label><input value={editForm.searchUrl} onChange={e => setEditForm({ ...editForm, searchUrl: e.target.value })} /></div>
            <div className="sm-field"><label>分组</label><input value={editForm.group} onChange={e => setEditForm({ ...editForm, group: e.target.value })} /></div>
            <div className="sm-field"><label>规则 JSON（高级）</label><textarea rows={6} value={editForm.rules} onChange={e => setEditForm({ ...editForm, rules: e.target.value })} /></div>
            <div className="sm-dialog-actions">
              <button className="btn primary" onClick={saveEdit}>保存</button>
              <button className="btn ghost" onClick={() => setEditId(null)}>取消</button>
            </div>
          </div>
        </div>
      )}

      {deleteSource && (
        <div className="shelf-dialog-mask" onClick={() => setDeleteId(null)}>
          <div className="shelf-dialog">
            <div className="shelf-dialog-title">删除书源</div>
            <div className="shelf-dialog-body">确定删除「{deleteSource.bookSourceName}」？此操作不可恢复。</div>
            <div className="shelf-dialog-actions">
              <button className="btn ghost" onClick={() => setDeleteId(null)}>取消</button>
              <button className="btn danger" onClick={doDelete}>删除</button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
