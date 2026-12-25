import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ALL_SOURCES } from '../booksource/registry'
import { clearMetadata, contentCache, getEnabledSources } from '../api'
import {
  APP_VERSION, manualCheckUpdate, openGitHubDownload, openPlatformDownload,
  pickPlatformAsset, preResolvePlatformUrl, useUpdateState, type ReleaseInfo
} from '../update'
import { syncAppConfig, useAppConfig } from '../app-config'
import { FEEDBACK_URL } from '../config'
import { idbClearContent, idbContentStats } from '../content-idb'
import { diagEnabled, loadPageDiag, pageDiagText, setDiagEnabled } from '../pagination-log'
import {
  clearCache, clearReadHistory, loadNotes, loadReadHistory, loadReadStats,
  loadSettings, saveSettings, type ReadRecord
} from '../store'

export default function Mine() {
  const [records, setRecords] = useState<ReadRecord[]>([])
  const [night, setNight] = useState(() => loadSettings().globalNight)
  const [cacheMsg, setCacheMsg] = useState('')
  const [contentCacheCount, setContentCacheCount] = useState(0)
  const [checking, setChecking] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<{ hasUpdate: boolean; release: ReleaseInfo } | null>(null)
  const [updateMsg, setUpdateMsg] = useState('')
  const [dismissedVersion, setDismissedVersion] = useState('')
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [feedbackText, setFeedbackText] = useState('')
  const [feedbackKind, setFeedbackKind] = useState('建议')
  const [feedbackSending, setFeedbackSending] = useState(false)
  const [feedbackMsg, setFeedbackMsg] = useState('')
  const [diagOn, setDiagOn] = useState(false)
  const [diagCount, setDiagCount] = useState(0)
  const autoUpdate = useUpdateState()
  const appConfig = useAppConfig()
  const nav = useNavigate()

  useEffect(() => { setRecords(loadReadHistory()) }, [])
  useEffect(() => { void idbContentStats().then(s => setContentCacheCount(s.count)) }, [])
  useEffect(() => {
    const on = diagEnabled()
    setDiagOn(on)
    if (on) setDiagCount(loadPageDiag().length)
  }, [])

  // 启动自动检测的结果直接展开更新面板；用户手动关闭后再检测到同一版本不重复弹出。
  useEffect(() => {
    if (autoUpdate?.hasUpdate && autoUpdate.release.version !== dismissedVersion) {
      setUpdateInfo(autoUpdate)
    }
  }, [autoUpdate, dismissedVersion])

  // 有更新时预解析下载地址（中转可用走中转，否则回退 GitHub 直链），
  // 保证点击「立即更新」时能同步 window.open，不被 WebView 弹窗拦截。
  useEffect(() => {
    if (updateInfo?.hasUpdate) void preResolvePlatformUrl(updateInfo.release)
  }, [updateInfo])

  async function onCheckUpdate() {
    if (checking) return
    setChecking(true)
    setUpdateMsg('')
    setDismissedVersion('')
    try {
      // 手动检查必须把失败原因显示出来；云端配置刷新与之解耦，任何一方失败都不影响另一方。
      // 成功时由下方更新面板展示结果（新版本详情或「已是最新」），不再重复写 updateMsg。
      const result = await manualCheckUpdate()
      setUpdateInfo(result)
      void syncAppConfig(true).catch(() => {})
    } catch (e) {
      setUpdateMsg('检查更新失败：' + (e instanceof Error ? e.message : String(e)))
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

  async function sendFeedback() {
    const text = feedbackText.trim()
    if (!text) { setFeedbackMsg('请先填写反馈内容'); return }
    if (text.length > 1000) { setFeedbackMsg('反馈内容请控制在 1000 字以内'); return }
    try {
      const last = Number(localStorage.getItem('zyyue.feedback.last') || 0)
      if (Date.now() - last < 60_000) { setFeedbackMsg('提交太频繁，请 1 分钟后再试'); return }
    } catch { /* ignore */ }
    setFeedbackSending(true)
    setFeedbackMsg('')
    try {
      const controller = new AbortController()
      const timer = window.setTimeout(() => controller.abort(), 15000)
      let resp: Response
      try {
        resp = await fetch(FEEDBACK_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text, kind: feedbackKind, version: APP_VERSION,
            diag: diagOn ? pageDiagText() : ''
          }),
          signal: controller.signal
        })
      } finally {
        window.clearTimeout(timer)
      }
      if (!resp.ok) throw new Error('HTTP ' + resp.status)
      const result = await resp.json() as { ok?: boolean }
      if (!result.ok) throw new Error('服务端未确认')
      try { localStorage.setItem('zyyue.feedback.last', String(Date.now())) } catch { /* ignore */ }
      setFeedbackText('')
      setFeedbackMsg('已收到，感谢你的反馈')
      window.setTimeout(() => { setFeedbackOpen(false); setFeedbackMsg('') }, 1500)
    } catch (e) {
      setFeedbackMsg('提交失败，请检查网络后重试：' + String(e).slice(0, 40))
    } finally {
      setFeedbackSending(false)
    }
  }

  function toggleNight() {
    const s = loadSettings()
    const next = { ...s, globalNight: !s.globalNight, theme: (!s.globalNight ? 'night' : 'sepia') as typeof s.theme }
    saveSettings(next)
    setNight(next.globalNight)
    window.dispatchEvent(new Event('zyyue-settings'))
  }

  function doClear() {
    clearMetadata()
    setCacheMsg('缓存已清理')
    window.setTimeout(() => setCacheMsg(''), 2000)
  }

  async function doClearContent() {
    contentCache.clear()
    const n = await idbClearContent()
    setContentCacheCount(0)
    setCacheMsg('已清理 ' + n + ' 章正文')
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
          <span className="row-ico">✎</span><span>笔记与书签</span><span className="row-count">{loadNotes().length} 条</span><span className="row-arrow">›</span>
        </button>
      </div>

      <div className="mine-group">
        <button className="mine-row" onClick={()=>nav('/library')}><span className="row-ico">↓</span><span>离线与备份</span><span className="row-count">下载 · 导出 · 恢复</span><span className="row-arrow">›</span></button>
        <button className="mine-row" onClick={()=>{const s=loadSettings();saveSettings({...s,autoResume:!s.autoResume});setRecords(loadReadHistory())}}>
          <span className="row-ico">↗</span><span>启动后直接续读</span><span className="row-count">{loadSettings().autoResume?'已开启':'已关闭'}</span>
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
          <span className="row-ico">♲</span><span>清理目录缓存</span><span className="row-count">{cacheMsg || '保留书籍与记录'}</span><span className="row-arrow">›</span>
        </button>
        <button className="mine-row" onClick={() => void doClearContent()}>
          <span className="row-ico">▤</span><span>清理正文缓存</span><span className="row-count">{contentCacheCount + ' 章 · ≤50MB'}</span><span className="row-arrow">›</span>
        </button>
      </div>

      <div className="mine-group">
        <div className="group-title">帮助</div>
        <button className="mine-row" onClick={() => { setFeedbackOpen(v => !v); setFeedbackMsg('') }}>
          <span className="row-ico">✉</span><span>建议反馈</span><span className="row-count">{feedbackOpen ? '收起' : '想法和问题直达开发者'}</span><span className="row-arrow">›</span>
        </button>
        <button className="mine-row" onClick={() => {
          const next = !diagOn
          setDiagEnabled(next)
          setDiagOn(next)
          setDiagCount(next ? loadPageDiag().length : 0)
        }}>
          <span className="row-ico">⚙</span><span>分页诊断日志</span>
          <span className="row-count">{diagOn ? (diagCount ? `已开启 · ${diagCount} 条` : '已开启 · 阅读后记录') : '已关闭'}</span>
          <span className="row-arrow">›</span>
        </button>
        {feedbackOpen && (
          <div className="feedback-panel">
            <div className="feedback-kinds">
              {['建议', '问题', '书源', '其他'].map(k => (
                <button key={k} className={feedbackKind === k ? 'on' : ''} onClick={() => setFeedbackKind(k)}>{k}</button>
              ))}
            </div>
            <textarea
              className="feedback-input"
              placeholder="写下你的建议或遇到的问题…（最多 1000 字）"
              value={feedbackText}
              maxLength={1000}
              onChange={e => setFeedbackText(e.target.value)}
            />
            <div className="feedback-actions">
              <span className="feedback-count">{feedbackText.length}/1000</span>
              <button className="feedback-submit" disabled={feedbackSending || !feedbackText.trim()} onClick={() => void sendFeedback()}>
                {feedbackSending ? '提交中…' : '提交反馈'}
              </button>
            </div>
            {feedbackMsg && <div className="feedback-msg">{feedbackMsg}</div>}
          </div>
        )}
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
