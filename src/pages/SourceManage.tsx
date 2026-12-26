import BackButton from '../components/BackButton'
import { useEffect, useRef, useState, type TouchEvent } from 'react'
import {
  ALL_SOURCES, removeSource, updateSource,
  type BookSource
} from '../booksource/registry'
import {limited as schedule} from '../health'
import SourceImport from '../components/SourceImport'
import { clearSourceCache, probeSource, type SourceProbe } from '../api'
import { loadSourceEnabled, saveSourceEnabled } from '../store'
import {
  getCloudSyncState, syncCloudSources, markSourceEdited, markSourceRemoved,
  type CloudSyncState
} from '../booksource/cloud-sync'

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
  const [syncing, setSyncing] = useState(false)
  const [cloudState, setCloudState] = useState<CloudSyncState>(() => getCloudSyncState())
  const [openId, setOpenId] = useState<string | null>(null)
  const [editId, setEditId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState({ name: '', url: '', searchUrl: '', group: '', rules: '' })
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const touchX = useRef<number | null>(null)

  useEffect(() => {
    // 首次启动时，书源请求可能在进入管理页之后才完成。
    const readSources = () => {
      setSources([...ALL_SOURCES])
      setCloudState(getCloudSyncState())
    }
    window.addEventListener('zyyue-sources', readSources)
    readSources()
    return () => window.removeEventListener('zyyue-sources', readSources)
  }, [])

  function refresh() {
    clearSourceCache()
    window.dispatchEvent(new Event('zyyue-sources'))
  }

  async function syncFromCloud(force = false) {
    setSyncing(true)
    setMsg('')
    const result = await syncCloudSources(force ? 'restore' : 'manual')
    setMsg(result.message)
    setSyncing(false)
  }

  const isOn = (s: BookSource) => {
    if (s.id === 'suduguu') return true
    const saved = sourceState[s.id]
    return saved === undefined ? !!s.enabledDefault : saved
  }

  function toggleSource(s: BookSource) {
    // 红线：速读谷是兜底源，UI 与持久化都不允许关闭。
    if (s.id === 'suduguu') return
    const next = { ...sourceState, [s.id]: !isOn(s) }
    setSourceState(next)
    saveSourceEnabled(next)
    refresh()
  }

  async function testSources() {
    setTesting(true)
    setMsg('')
    setTestSummary(null)
    setTestProgress({ done: 0, total: sources.length })
    const results: Record<string, SourceProbe> = {}
    let done = 0
    await Promise.all(sources.map(async s => {
      results[s.id] = await schedule(()=>probeSource(s))
      done++
      setTestProgress({ done, total: sources.length })
    }))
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
      else if (state === 'limited') { limited++; if (!s.builtin) deletableIds.push(s.id) }
      else if (state === 'down') { down++; if (!s.builtin) deletableIds.push(s.id) }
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

  function deleteUnavailableSources() {
    if (!testSummary) return
    let removed = 0
    for (const id of testSummary.deletableIds) {
      if (removeSource(id)) { markSourceRemoved(id); removed++ }
    }
    const ids = new Set(testSummary.deletableIds)
    setLatency(prev => Object.fromEntries(Object.entries(prev).filter(([id]) => !ids.has(id))))
    setTestSummary(null)
    refresh()
    setMsg(`已删除 ${removed} 个不可用书源，内置锁定源保留`)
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
    markSourceEdited(editId)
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
    markSourceRemoved(deleteId)
    refresh()
    setMsg('书源已删除')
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
        <button className="btn primary" disabled={syncing} onClick={() => void syncFromCloud()}>{syncing ? '同步中…' : '同步云端书源'}</button>
        <button className="btn" onClick={() => { setMsg(''); setImporting(true) }}>导入书源</button>
        <button className="btn" onClick={testSources} disabled={testing}>{testing ? '检测中…' : '检测书源延迟'}</button>
      </div>
      {msg && <div className="sm-msg">{msg}</div>}

      <div className="sm-summary">
        共 {sources.length} 个书源 · 启用 {sources.filter(isOn).length} 个 · 速读谷为默认内置源
      </div>
      <div className="sm-cloud">
        <span>云端规则：{cloudState.syncedAt ? new Date(cloudState.syncedAt).toLocaleString('zh-CN', { hour12: false }) : '尚未同步'}{cloudState.hash ? ` · ${cloudState.hash}` : ''}</span>
        {cloudState.removed.length + cloudState.edited.length > 0 && (
          <button className="btn ghost sm-cloud-reset" disabled={syncing} onClick={() => void syncFromCloud(true)}>
            强制恢复官方规则（{cloudState.removed.length + cloudState.edited.length} 项本地改动）
          </button>
        )}
      </div>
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
        {[...sources].sort((a,b)=>{
          const score=(id:string)=>(latency[id]?.state==='ok'?100000:0)-Math.min(99999,latency[id]?.ms||99999)
          return score(b.id)-score(a.id)
        }).map(s => {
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
                    {s.id === 'suduguu' ? (
                      <span className="source-switch locked on">内置锁定</span>
                    ) : (
                      <button
                        className={'source-switch' + (on ? ' on' : '')}
                        onClick={e => { e.stopPropagation(); toggleSource(s) }}
                      >{on ? '启用' : '停用'}</button>
                    )}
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

      {importing && <SourceImport sources={sources} onClose={() => setImporting(false)} onImported={stat => {
        refresh()
        setMsg(`导入完成，新增 ${stat.added}，更新 ${stat.updated}，跳过 ${stat.skipped}`)
        setImporting(false)
      }} />}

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

      {testSummary && (
        <div className="shelf-dialog-mask" onClick={() => setTestSummary(null)}>
          <div className="sm-dialog">
            <div className="shelf-dialog-title">书源检测完成</div>
            <div className="sm-dialog-body">
              <p>共检测 {testSummary.total} 个书源：可用 {testSummary.available} 个，不可用 {testSummary.unavailable} 个。</p>
              <p>不可用明细：站点限制 {testSummary.limited} 个，不可达 {testSummary.down} 个。</p>
              {testSummary.unknown > 0 && <p>另有 {testSummary.unknown} 个网络受限，暂不计入删除。</p>}
              <p className="warn-text">是否删除 {testSummary.deletableIds.length} 个不可用书源？内置锁定源不会被删除。</p>
            </div>
            <div className="shelf-dialog-actions">
              <button className="btn ghost" onClick={() => setTestSummary(null)}>保留</button>
              <button
                className="btn danger"
                disabled={testSummary.deletableIds.length === 0}
                onClick={deleteUnavailableSources}
              >删除不可用书源</button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
