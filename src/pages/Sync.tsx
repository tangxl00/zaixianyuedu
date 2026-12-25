import { Icon } from '../components/Icon'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { generateSyncCode, loadSettings, saveSettings } from '../store'
import { pullSync, pushSync } from '../sync'

export default function Sync() {
  const [prefer,setPrefer]=useState<'local'|'remote'|'newest'>('newest')
  const nav = useNavigate()
  const [code, setCode] = useState(() => loadSettings().syncCode || '')
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [lastAt, setLast] = useState(()=>localStorage.getItem('zyyue.sync.time')||'')
  function setLastAt(val:string) {setLast(val);localStorage.setItem('zyyue.sync.time',val)}

  function flash(text: string) {
    setMsg(text)
    window.setTimeout(() => setMsg(''), 4000)
  }

  function genCode() {
    const next = generateSyncCode()
    setCode(next)
    const s = loadSettings()
    saveSettings({ ...s, syncCode: next })
    flash('已生成本设备同步码，请在另一台设备输入此码拉取')
  }

  function saveCode() {
    const v = input.trim().toUpperCase()
    if (!/^[A-Z0-9]{6,16}$/.test(v)) return flash('同步码为 6-16 位大写字母或数字')
    setCode(v)
    const s = loadSettings()
    saveSettings({ ...s, syncCode: v })
    flash('同步码已保存')
  }

  async function doPush() {
    if (!code) return flash('请先生成或输入同步码')
    setBusy(true)
    const r = await pushSync(code)
    setBusy(false)
    if (r.ok) {
      setLastAt(new Date().toLocaleString('zh-CN'))
      flash('已上传：书架、进度、笔记、统计已保存到云端')
    } else flash('上传失败：' + (r.error || '未知错误'))
  }

  async function doPull(useCode?: string) {
    const target = (useCode || code).trim().toUpperCase()
    if (!target) return flash('请先输入同步码')
    setBusy(true)
    const r = await pullSync(target, true,prefer)
    setBusy(false)
    if (r.ok) {
      setLastAt(new Date(r.updatedAt || Date.now()).toLocaleString('zh-CN'))
      flash('已恢复并合并云端数据，返回书架查看')
    } else flash('拉取失败：' + (r.error || '未知错误'))
  }

  return (
    <section className="page sync-page">
      <div className="mobile-head">
        <button className="head-left head-back" onClick={() => nav(-1)}><Icon name="back"/></button>
        <div className="head-title">云端同步</div>
        <div className="head-right" />
      </div>

      <div className="sync-hero">
        <div className="sync-hero-ico"><Icon name="cloud"/></div>
        <div className="sync-hero-text">
          <div className="sync-hero-title">同步书架和进度，本地原文请用备份迁移</div>
          <div className="sync-hero-sub">书架 · 阅读进度 · 划线笔记 · 阅读统计，一键跨设备迁移</div>
        </div>
      </div>

      <div className="mine-group">
        <div className="group-title">我的同步码</div>
        <div className="sync-code-box">
          <div className="sync-code-value">{code || '尚未设置'}</div>
          <button className="btn" onClick={genCode}>生成新码</button>
        </div>
        <div className="sync-hint">在新设备输入同一个同步码，即可拉取你的全部数据。同步码丢失无法找回，请妥善保存。</div>
        <button className="btn primary sync-action" disabled={busy} onClick={() => void doPush()}>
          {busy ? '处理中…' : '上传本机数据到云端'}
        </button>
        {lastAt && <div className="sync-last">最近同步：{lastAt}</div>}
      </div>

      <div className="mine-group">
        <div className="group-title">恢复云端数据</div>
        <input
          className="sync-input"
          value={input}
          onChange={e => setInput(e.target.value.toUpperCase())}
          placeholder="输入 6-16 位同步码"
          maxLength={16}
        />
        <label>进度或笔记冲突时 <select value={prefer} onChange={e=>setPrefer(e.target.value as typeof prefer)}>
          <option value="newest">按时间合并</option><option value="local">保留本机</option><option value="remote">保留云端</option></select></label>
        <div className="sync-btn-row">
          <button className="btn" disabled={busy} onClick={saveCode}>仅保存</button>
          <button className="btn primary" disabled={busy} onClick={() => {
            const v = input.trim().toUpperCase()
            if (!/^[A-Z0-9]{6,16}$/.test(v)) return flash('同步码为 6-16 位大写字母或数字')
            saveCode()
            void doPull(v)
          }}>拉取并合并</button>
        </div>
        <div className="sync-hint">独有条目会保留，统计按较大值合并。同步前备份可在「离线与备份」导出。</div>
      </div>

      {msg && <div className="sync-msg" role="status">{msg}</div>}
    </section>
  )
}
