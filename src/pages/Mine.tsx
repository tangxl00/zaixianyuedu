import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ALL_SOURCES } from '../booksource/registry'
import { getEnabledSources } from '../api'
import {
  APP_VERSION, autoCheckUpdate, openGitHubDownload, openPlatformDownload, pickPlatformAsset,
  useUpdateState, type ReleaseInfo
} from '../update'
import { syncAppConfig, useAppConfig } from '../app-config'
import {
  clearCache, clearReadHistory, loadNotes, loadReadHistory, loadReadStats,
  loadSettings, saveSettings, type ReadRecord
} from '../store'

export default function Mine() {
  const [records, setRecords] = useState<ReadRecord[]>([])
  const [night, setNight] = useState(() => loadSettings().globalNight)
  const [cacheMsg, setCacheMsg] = useState('')
  const [checking, setChecking] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<{ hasUpdate: boolean; release: ReleaseInfo } | null>(null)
  const [updateMsg, setUpdateMsg] = useState('')
  const [dismissedVersion, setDismissedVersion] = useState('')
  const autoUpdate = useUpdateState()
  const appConfig = useAppConfig()
  const nav = useNavigate()

  useEffect(() => { setRecords(loadReadHistory()) }, [])

  // 启动自动检测的结果直接展开更新面板；用户手动关闭后再检测到同一版本不重复弹出。
  useEffect(() => {
    if (autoUpdate?.hasUpdate && autoUpdate.release.version !== dismissedVersion) {
      setUpdateInfo(autoUpdate)
    }
  }, [autoUpdate, dismissedVersion])

  async function onCheckUpdate() {
    setChecking(true)
    setUpdateMsg('')
    setDismissedVersion('')
    try {
      // 只展示版本信息，是否更新由用户选择；同时刷新云端配置。
      const [result] = await Promise.all([autoCheckUpdate(true), syncAppConfig(true)])
      if (result) setUpdateInfo(result)
      else setUpdateMsg('检查更新失败，请稍后重试')
    } finally {
      setChecking(false)
    }
  }

  function doUpdate() {
    if (!updateInfo) return
    const ok = openPlatformDownload(updateInfo.release)
    setUpdateMsg(ok ? '已打开当前系统安装包下载链接' : '当前系统暂无可用安装包')
  }

  function doGitHubDownload() {
    if (!updateInfo) return
    const ok = openGitHubDownload(updateInfo.release)
    setUpdateMsg(ok ? '已打开 GitHub 备用直链' : '当前版本未提供 GitHub 备用直链')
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

      {appConfig.announcement && <div className="mine-announcement">{appConfig.announcement}</div>}

      <div className="mine-group">
        <div className="group-title">阅读</div>
        <button className="mine-row" onClick={() => nav('/history')}>
          <span className="row-ico">◷</span><span>阅读记录</span><span className="row-count">{records.length}</span><span className="row-arrow">›</span>
        </button>
        {appConfig.features.stats && <button className="mine-row" onClick={() => nav('/stats')}>
          <span className="row-ico">▥</span><span>阅读统计</span><span className="row-count">{loadReadStats().totalSeconds > 0 ? Math.floor(loadReadStats().totalSeconds / 3600) + '小时' : '暂无数据'}</span><span className="row-arrow">›</span>
        </button>}
        <button className="mine-row" onClick={() => nav('/notes')}>
          <span className="row-ico">✎</span><span>我的笔记</span><span className="row-count">{loadNotes().length} 条</span><span className="row-arrow">›</span>
        </button>
      </div>

      {appConfig.features.sync && <div className="mine-group">
        <div className="group-title">数据</div>
        <button className="mine-row" onClick={() => nav('/sync')}>
          <span className="row-ico">☁</span><span>云端同步</span><span className="row-count">{loadSettings().syncCode ? '已设置同步码' : '未启用'}</span><span className="row-arrow">›</span>
        </button>
      </div>}

      <div className="mine-group">
        <div className="group-title">设置</div>
        <button className="mine-row" onClick={toggleNight}>
          <span className="row-ico">◐</span><span>昼夜模式</span><span className="row-count">{night ? '夜间' : '日间'}</span><span className="row-switch">{night ? '●' : '○'}</span>
        </button>
        <button className="mine-row" onClick={() => nav('/sources')}>
          <span className="row-ico">⛁</span><span>书源管理</span><span className="row-count">{getEnabledSources().length}/{ALL_SOURCES.length} 启用</span><span className="row-arrow">›</span>
        </button>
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
            <span className="update-secondary">当前 v{APP_VERSION} · 中转加速，GitHub 归档</span>
          </span>
          {updateInfo?.hasUpdate && <span className="update-badge">有更新</span>}
          <span className="row-arrow">›</span>
        </button>
        {updateInfo && (
          <div className="update-panel">
            {updateInfo.hasUpdate ? (
              <>
                <div className="update-panel-title">发现新版本 v{updateInfo.release.version}</div>
                <div className="update-versions">
                  <span>当前版本 v{APP_VERSION}</span>
                  <span className="update-arrow">→</span>
                  <span className="update-new">最新版本 v{updateInfo.release.version}</span>
                </div>
                <div className="update-panel-body">{updateInfo.release.body}</div>
                <div className="update-actions">
                  <button className="update-btn" onClick={doUpdate}>
                    立即更新 · {pickPlatformAsset(updateInfo.release)?.name || '当前系统安装包'}
                  </button>
                  <button className="update-btn ghost" onClick={doGitHubDownload}>GitHub 备用直链</button>
                  <button className="update-btn ghost" onClick={() => { setDismissedVersion(updateInfo.release.version); setUpdateInfo(null) }}>暂不更新</button>
                </div>
              </>
            ) : (
              <div className="update-ok">已是最新版本 v{APP_VERSION}</div>
            )}
          </div>
        )}
        {updateMsg && <div className="update-msg">{updateMsg}</div>}
      </div>

      <div className="disclaimer-group">
        <div className="disclaimer-title">免责声明</div>
        <p className="disclaimer-text">
          本应用为阅读辅助工具，仅聚合展示第三方书源站点的公开内容，不上传、不存储任何作品数据，
          内容版权归原作者及版权方所有。请在所在法律法规允许范围内使用，并支持正版阅读。
          因使用本应用产生的任何后果由使用者自行承担。
        </p>
      </div>
    </section>
  )
}
