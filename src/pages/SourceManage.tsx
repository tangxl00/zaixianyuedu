import BackButton from '../components/BackButton'
import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react'
import {
  ALL_SOURCES, removeSource, removeSources, updateSource,
  type BookSource
} from '../booksource/registry'
import {limited as schedule} from '../health'
import SourceImport from '../components/SourceImport'
import { clearSourceCache, probeSource, type SourceProbe } from '../api'
import { loadSourceEnabled, saveSourceEnabled } from '../store'

const LIST_BATCH = 100
const RULE_KEYS = ['ruleSearch', 'ruleExplore', 'ruleBookInfo', 'ruleToc', 'ruleContent'] as const

type TestSummary = {
  total: number
  available: number
  unavailable: number
  limited: number
  down: number
  unknown: number
  deletableIds: string[]
}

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

export default function SourceManage() {
  const [sources, setSources] = useState<BookSource[]>(() => [...ALL_SOURCES])
  const [sourceState, setSourceState] = useState<Record<string, boolean>>(() => loadSourceEnabled())
  const [latency, setLatency] = useState<Record<string, SourceProbe>>({})
  const [testing, setTesting] = useState(false)
  const [testProgress, setTestProgress] = useState({ done: 0, total: 0 })
  const [testSummary, setTestSummary] = useState<TestSummary | null>(null)
  const [importing, setImporting] = useState(false)
  const [msg, setMsg] = useState('')
  const [saving, setSaving] = useState(false)
  const [visible, setVisible] = useState(LIST_BATCH)
  const [openId, setOpenId] = useState<string | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState({ name: '', url: '', searchUrl: '', group: '', rules: '' })
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const touchX = useRef<number | null>(null)
  const probeRun = useRef(0)

  const ordered = useMemo(() => {
    const score = (id: string) => (latency[id]?.state === 'ok' ? 100000 : 0) - Math.min(99999, latency[id]?.ms ?? 99999)
    return [...sources].sort((a, b) => score(b.id) - score(a.id))
  }, [latency, sources])

  useEffect(() => () => { probeRun.current++ }, [])

  function notifyChange() {
    clearSourceCache()
    window.dispatchEvent(new Event('zyyue-sources'))
  }

  function refresh() {
    // 旧站点的延迟结果不可用于删除刚替换过的规则。
    probeRun.current++
    setTesting(false)
    setTestSummary(null)
    const previous = new Map(sources.map(s => [s.id, s]))
    const retained = new Set(ALL_SOURCES.filter(s => previous.has(s.id)).map(s => s.id))
    const nextState = Object.fromEntries(Object.entries(sourceState).filter(([id]) => retained.has(id)))
    if (Object.keys(nextState).length !== Object.keys(sourceState).length) {
      try {
        saveSourceEnabled(nextState)
        setSourceState(nextState)
      } catch { window.dispatchEvent(new Event('storage-full')) }
    }
    const unchanged = new Set(ALL_SOURCES.filter(s => previous.get(s.id) === s).map(s => s.id))
    setLatency(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => unchanged.has(id))))
    setSources([...ALL_SOURCES])
    notifyChange()
  }

  const isOn = (s: BookSource) => {
    const saved = sourceState[s.id]
    return saved === undefined ? !!s.enabledDefault : saved
  }

  function toggleSource(s: BookSource) {
    const next = { ...sourceState, [s.id]: !isOn(s) }
    try { saveSourceEnabled(next) }
    catch { setMsg('无法保存启用状态，请检查设备存储空间。'); return }
    setSourceState(next)
    notifyChange()
  }

  async function testSources() {
    const run = ++probeRun.current
    setTesting(true)
    setMsg('')
    setTestSummary(null)
    setTestProgress({ done: 0, total: sources.length })
    const results: Record<string, SourceProbe> = {}
    let done = 0
    await Promise.all(sources.map(async s => {
      const result = await schedule(async () => run === probeRun.current ? probeSource(s) : null)
      if (!result || run !== probeRun.current) return
      results[s.id] = result
      done++
      setTestProgress({ done, total: sources.length })
    }))
    if (run !== probeRun.current) return
    setLatency(results)
    setTesting(false)

    let available = 0
    let limited = 0
    let down = 0
    let unknown = 0
    const deletableIds: string[] = []
    for (const s of sources) {
      const state = results[s.id]?.state
      if (state === 'ok') available++
      else if (state === 'limited') { limited++; deletableIds.push(s.id) }
      else if (state === 'down') { down++; deletableIds.push(s.id) }
      else unknown++
    }
    setTestSummary({
      total: sources.length,
      available,
      unavailable: limited + down,
      limited,
      down,
      unknown,
      deletableIds
    })
  }

  async function deleteUnavailableSources() {
    if (!testSummary || saving) return
    setSaving(true)
    try {
      const removed = await removeSources(testSummary.deletableIds)
      refresh()
      setMsg('已删除 ' + removed + ' 个书源')
    } catch {
      setMsg('删除失败，请检查本机存储后重试。')
    } finally {
      setTestSummary(null)
      setSaving(false)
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
    setMsg('')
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

  async function saveEdit() {
    if (!editId || saving) return
    let rules: Record<string, unknown> = {}
    try { rules = JSON.parse(editForm.rules || '{}') }
    catch { setMsg('规则 JSON 解析失败，未保存'); return }
    if (!rules || Array.isArray(rules) || typeof rules !== 'object') {
      setMsg('规则应为 JSON 对象，未保存')
      return
    }
    const patch: Record<string, unknown> = {
      bookSourceName: editForm.name.trim() || '未命名书源',
      bookSourceUrl: editForm.url.trim(),
      searchUrl: editForm.searchUrl.trim(),
      bookSourceGroup: editForm.group.trim() || '小说'
    }
    for (const k of RULE_KEYS) {
      if (rules[k] && typeof rules[k] === 'object') patch[k] = rules[k]
    }
    setSaving(true)
    try {
      if (!await updateSource(editId, patch as Partial<BookSource>)) {
        setMsg('更新失败，请检查书源地址或域名是否重复。')
        return
      }
      refresh()
      setEditId(null)
      setMsg('书源已更新')
    } catch {
      setMsg('保存失败，请检查本机存储后重试。')
    } finally {
      setSaving(false)
    }
  }

  async function doDelete() {
    if (!deleteId || saving) return
    setSaving(true)
    try {
      const ok = await removeSource(deleteId)
      refresh()
      setMsg(ok ? '书源已删除' : '此书源已不存在。')
    } catch {
      setMsg('删除失败，请检查本机存储后重试。')
    } finally {
      setDeleteId(null)
      setOpenId(null)
      setSaving(false)
    }
  }

  const editSource = editId ? sources.find(s => s.id === editId) : undefined
  const deleteSource = deleteId ? sources.find(s => s.id === deleteId) : undefined

  return (
    <section className="page source-manage-page">
      <div className="mobile-head">
        <div className="head-left"><BackButton /></div>
        <div className="head-title">书源管理</div>
        <div className="head-right" />
      </div>

      <div className="sm-toolbar">
        <button className="btn primary" onClick={() => { setMsg(''); setImporting(true) }}>导入书源</button>
        <button className="btn" onClick={testSources} disabled={testing || !sources.length}>{testing ? '检测中…' : '检测书源延迟'}</button>
      </div>
      {msg && !editSource && <div className="sm-msg" role="status">{msg}</div>}

      <div className="sm-summary">
        共 {sources.length} 个书源 · 启用 {sources.filter(isOn).length} 个
      </div>
      {!sources.length && <div className="empty small"><p>暂无书源</p><p>点击「导入书源」，选择本地 JSON 文件或输入书源链接。</p></div>}
      {testing && (
        <div className="sm-progress">
          <div className="sm-progress-track">
            <div
              className="sm-progress-fill"
              style={{ width: testProgress.total ? `${(testProgress.done / testProgress.total) * 100}%` : '0%' }}
            />
          </div>
          <span>{testProgress.done}/{testProgress.total}</span>
        </div>
      )}

      <div className="sm-list">
        {ordered.slice(0, visible).map(s => {
          const on = isOn(s)
          const p = latency[s.id]
          const opened = openId === s.id
          return (
            <div className={'sm-item' + (opened ? ' sm-open' : '') + (on ? '' : ' sm-off')} key={s.id}>
              <div className="sm-ops" aria-hidden={!opened}>
                <button tabIndex={opened ? 0 : -1} onClick={() => startEdit(s)}>编辑</button>
                <button tabIndex={opened ? 0 : -1} className="danger" onClick={() => setDeleteId(s.id)}>删除</button>
              </div>
              <div
                className="sm-row"
                onTouchStart={e => onTouchStart(e, s.id)}
                onTouchEnd={e => onTouchEnd(e, s.id)}
                onClick={() => { if (opened) setOpenId(null) }}
              >
                <div className="sm-head">
                  <div className="sm-name">{s.bookSourceName}</div>
                  <div className="sm-head-actions">
                    <button className="sm-hint" aria-label={s.bookSourceName + '的更多操作'} aria-expanded={opened}
                      onClick={e => { e.stopPropagation(); setOpenId(opened ? null : s.id) }}>⋯</button>
                    <button
                      className={'source-switch' + (on ? ' on' : '')}
                      aria-pressed={on}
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
        {visible < sources.length && <button className="btn ghost sm-more" onClick={() => setVisible(n => n + LIST_BATCH)}>
          加载更多（剩余 {sources.length - visible} 个）
        </button>}
      </div>

      {importing && <SourceImport sources={sources} onClose={() => setImporting(false)} onImported={stat => {
        refresh()
        setMsg(`导入完成，新增 ${stat.added}，更新 ${stat.updated}，跳过 ${stat.skipped}`)
        setImporting(false)
      }} />}

      {editSource && (
        <div className="shelf-dialog-mask" onClick={() => { if (!saving) setEditId(null) }}>
          <div className="sm-dialog" onClick={e => e.stopPropagation()}>
            <div className="shelf-dialog-title">编辑书源</div>
            <div className="sm-field"><label>名称</label><input value={editForm.name} onChange={e => setEditForm({ ...editForm, name: e.target.value })} /></div>
            <div className="sm-field"><label>书源地址</label><input value={editForm.url} onChange={e => setEditForm({ ...editForm, url: e.target.value })} /></div>
            <div className="sm-field"><label>搜索地址</label><input value={editForm.searchUrl} onChange={e => setEditForm({ ...editForm, searchUrl: e.target.value })} /></div>
            <div className="sm-field"><label>分组</label><input value={editForm.group} onChange={e => setEditForm({ ...editForm, group: e.target.value })} /></div>
            <div className="sm-field"><label>规则 JSON（高级）</label><textarea rows={6} value={editForm.rules} onChange={e => setEditForm({ ...editForm, rules: e.target.value })} /></div>
            {msg && <p role="alert" className="sm-msg">{msg}</p>}
            <div className="sm-dialog-actions">
              <button className="btn primary" disabled={saving} onClick={saveEdit}>保存</button>
              <button className="btn ghost" disabled={saving} onClick={() => setEditId(null)}>取消</button>
            </div>
          </div>
        </div>
      )}

      {deleteSource && (
        <div className="shelf-dialog-mask" onClick={() => { if (!saving) setDeleteId(null) }}>
          <div className="shelf-dialog">
            <div className="shelf-dialog-title">删除书源</div>
            <div className="shelf-dialog-body">确定删除「{deleteSource.bookSourceName}」？此操作不可恢复。</div>
            <div className="shelf-dialog-actions">
              <button className="btn ghost" disabled={saving} onClick={() => setDeleteId(null)}>取消</button>
              <button className="btn danger" disabled={saving} onClick={doDelete}>删除</button>
            </div>
          </div>
        </div>
      )}

      {testSummary && (
        <div className="shelf-dialog-mask" onClick={() => { if (!saving) setTestSummary(null) }}>
          <div className="sm-dialog" onClick={e => e.stopPropagation()}>
            <div className="shelf-dialog-title">书源检测完成</div>
            <div className="sm-dialog-body">
              <p>共检测 {testSummary.total} 个书源：可用 {testSummary.available} 个，不可用 {testSummary.unavailable} 个。</p>
              <p>不可用明细：站点限制 {testSummary.limited} 个，不可达 {testSummary.down} 个。</p>
              {testSummary.unknown > 0 && <p>另有 {testSummary.unknown} 个网络受限，暂不计入删除。</p>}
              {testSummary.deletableIds.length > 0 && <p className="warn-text">本次仅检测站点响应。是否删除这 {testSummary.deletableIds.length} 个书源？</p>}
            </div>
            <div className="shelf-dialog-actions">
              <button className="btn ghost" disabled={saving} onClick={() => setTestSummary(null)}>保留</button>
              <button
                className="btn danger"
                disabled={saving || testSummary.deletableIds.length === 0}
                onClick={deleteUnavailableSources}
              >删除不可用书源</button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
