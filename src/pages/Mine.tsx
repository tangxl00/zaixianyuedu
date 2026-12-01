import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import builtin from '../booksource/suduguu.json'
import {
  APP_VERSION, checkUpdate, openPlatformDownload, pickPlatformAsset,
  type ReleaseInfo
} from '../update'
import {
  clearCache, clearReadHistory, loadReadHistory, loadSettings, saveSettings,
  type ReadRecord
} from '../store'

export default function Mine() {
  const [records, setRecords] = useState<ReadRecord[]>([])
  const [night, setNight] = useState(() => loadSettings().globalNight)
  const [sourceOpen, setSourceOpen] = useState(false)
  const [cacheMsg, setCacheMsg] = useState('')
  const [checking, setChecking] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<{ hasUpdate: boolean; release: ReleaseInfo } | null>(null)
  const [updateMsg, setUpdateMsg] = useState('')
  const nav = useNavigate()

  useEffect(() => { setRecords(loadReadHistory()) }, [])

  async function onCheckUpdate() {
    setChecking(true)
    setUpdateMsg('')
    setUpdateInfo(null)
    try {
      // 只展示版本信息，是否更新由用户选择
      setUpdateInfo(await checkUpdate())
    } catch (e) {
      setUpdateMsg(String((e as Error).message || e))
    } finally {
      setChecking(false)
    }
  }

  function doUpdate() {
    if (!updateInfo) return
    const ok = openPlatformDownload(updateInfo.release)
    setUpdateMsg(ok ? '已打开当前系统安装包下载链接' : '当前系统暂无可用安装包')
  }

  function toggleNight() {
    const s = loadSettings()
    const next = { ...s, globalNight: !s.globalNight, theme: (!s.globalNight ? 'night' : 'sepia') as typeof s.theme }
    saveSettings(next)
    setNight(next.globalNight)
    window.dispatchEvent(new Event('zyyue-settings'))
  }

  function doClear() {
    clearCache()
    clearReadHistory()
    setRecords([])
    setCacheMsg('缓存已清理')
    window.setTimeout(() => setCacheMsg(''), 2000)
  }

  return (
    <section className="page mine-page">
      <div className="mobile-head">
        <div className="head-left" />
        <div className="head-title">我的</div>
        <div className="head-right" />
      </div>

      <div className="mine-profile">
        <div className="avatar">阅</div>
        <div>
          <div className="mine-name">读书</div>
        </div>
      </div>

      <div className="mine-group">
        <div className="group-title">阅读</div>
        <button className="mine-row" onClick={() => nav('/history')}>
          <span className="row-ico">◷</span><span>阅读记录</span><span className="row-count">{records.length}</span><span className="row-arrow">›</span>
        </button>
      </div>

      <div className="mine-group">
        <div className="group-title">设置</div>
        <button className="mine-row" onClick={toggleNight}>
          <span className="row-ico">◐</span><span>昼夜模式</span><span className="row-count">{night ? '夜间' : '日间'}</span><span className="row-switch">{night ? '●' : '○'}</span>
        </button>
        <button className="mine-row" onClick={() => setSourceOpen(!sourceOpen)}>
          <span className="row-ico">⛁</span><span>书源管理</span><span className="row-count">{builtin.length} 个</span><span className="row-arrow">›</span>
        </button>
        {sourceOpen && (
          <div className="source-list">
            {builtin.map((s, i) => (
              <div className="source-item" key={i}>
                <div className="source-name">{s.bookSourceName}</div>
                <div className="source-url">{s.bookSourceUrl}</div>
                <div className="source-tag">内置 · 已启用</div>
              </div>
            ))}
          </div>
        )}
        <button className="mine-row" onClick={doClear}>
          <span className="row-ico">♲</span><span>清理缓存</span><span className="row-count">{cacheMsg || '搜索与阅读记录'}</span><span className="row-arrow">›</span>
        </button>
      </div>

      <div className="mine-group version-group">
        <div className="group-title">版本</div>
        <button className="mine-row update-row" onClick={onCheckUpdate} disabled={checking}>
          <span className="row-ico update-ico">⤓</span>
          <span className="update-labels">
            <span className="update-primary">{checking ? '正在检查…' : '检查更新'}</span>
            <span className="update-secondary">当前 v{APP_VERSION} · 对比 GitHub Release</span>
          </span>
          <span className="row-arrow">›</span>
        </button>
        {updateInfo && (
          <div className="update-panel">
            {updateInfo.hasUpdate ? (
              <>
                <div className="update-panel-title">发现新版本 v{updateInfo.release.version}（当前 v{APP_VERSION}）</div>
                <div className="update-panel-body">{updateInfo.release.body}</div>
                <div className="update-actions">
                  <button className="update-btn" onClick={doUpdate}>
                    立即更新 · {pickPlatformAsset(updateInfo.release)?.name || '当前系统安装包'}
                  </button>
                  <button className="update-btn ghost" onClick={() => setUpdateInfo(null)}>暂不更新</button>
                </div>
              </>
            ) : (
              <div className="update-ok">已是最新版本</div>
            )}
          </div>
        )}
        {updateMsg && <div className="update-msg">{updateMsg}</div>}
      </div>
    </section>
  )
}
