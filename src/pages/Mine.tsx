import { Icon } from '../components/Icon'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ALL_SOURCES } from '../booksource/registry'
import { checkReadingCache, getEnabledSources, type ReadingCache } from '../api'
import {
  APP_VERSION, manualCheckUpdate, openGitHubDownload, openPlatformDownload,
  pickPlatformAsset, preResolvePlatformUrl, useUpdateState, type ReleaseInfo
} from '../update'
import { syncAppConfig, useAppConfig } from '../app-config'
import { FEEDBACK_URL } from '../config'
import { CACHE_LIMIT_MB } from '../content-idb'
import {
  loadNotes, loadReadHistory, loadReadStats,
  loadSettings, saveSettings, type ReadRecord
} from '../store'

export default function Mine() {
  const [appearance,setAppearance]=useState(loadSettings)
  useEffect(()=>{
    const refresh=()=>{const s=loadSettings();setAppearance(s);setNight(s.globalNight)}
    window.addEventListener('zyyue-settings',refresh)
    if(location.hash.includes('feedback=source'))requestAnimationFrame(()=>document.querySelector('.feedback-panel')?.scrollIntoView())
    return()=>window.removeEventListener('zyyue-settings',refresh)
  },[])
  function adjust(change:Partial<typeof appearance>){saveSettings({...loadSettings(),...change})}
  const [records, setRecords] = useState<ReadRecord[]>([])
  const [night, setNight] = useState(() => loadSettings().globalNight)
  const [cacheMsg, setCacheMsg] = useState('')
  const [cacheBytes, setCacheBytes] = useState<number | null>(null)
  const [clearing, setClearing] = useState(false)
  const [checking, setChecking] = useState(false)
  const [updateInfo, setUpdateInfo] = useState<{ hasUpdate: boolean; release: ReleaseInfo } | null>(null)
  const [updateMsg, setUpdateMsg] = useState('')
  const [dismissedVersion, setDismissedVersion] = useState('')
  const [feedbackOpen, setFeedbackOpen] = useState(location.hash.includes('feedback=source'))
  const [feedbackText, setFeedbackText] = useState('')
  const [feedbackKind, setFeedbackKind] = useState('建议')
  const [feedbackSending, setFeedbackSending] = useState(false)
  const [feedbackMsg, setFeedbackMsg] = useState('')
  const autoUpdate = useUpdateState()
  const appConfig = useAppConfig()
  const nav = useNavigate()

  useEffect(() => { setRecords(loadReadHistory()) }, [])
  useEffect(() => {
    const update = (event: Event) => {
      const {bytes, cleared} = (event as CustomEvent<ReadingCache>).detail
      setCacheBytes(bytes)
      if (cleared === 'auto') setCacheMsg('已自动清理')
    }
    window.addEventListener('reading-cache-change', update)
    void checkReadingCache().catch(() => setCacheMsg('读取失败'))
    return () => window.removeEventListener('reading-cache-change', update)
  }, [])
  useEffect(() => {
    if (!cacheMsg) return
    const timer = window.setTimeout(() => setCacheMsg(''), 2600)
    return () => window.clearTimeout(timer)
  }, [cacheMsg])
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
      setUpdateInfo(previous => previous?.hasUpdate ? previous : null)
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
            text, kind: feedbackKind, version: APP_VERSION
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

  const daylight = appearance.nightMode === 'system' ? 'system' : night ? 'night' : 'day'
  function pickMode(mode: 'day' | 'night' | 'system') {
    const dark = mode === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : mode === 'night'
    adjust({nightMode: mode === 'system' ? 'system' : 'manual', globalNight: dark, theme: dark ? appearance.nightTheme : 'sepia'})
  }

  async function doClear() {
    if (clearing) return
    setClearing(true)
    try {
      const {removed} = await checkReadingCache(true)
      setCacheMsg(removed ? '已清理' : '暂无缓存')
    } catch {
      setCacheMsg('清理失败，请重试')
    } finally {
      setClearing(false)
    }
  }

  const cacheSize = cacheBytes === null ? '—' : cacheBytes === 0 ? '0 MB'
    : cacheBytes < 1024 ? cacheBytes + ' B'
    : cacheBytes < 1024 * 1024 ? Math.ceil(cacheBytes / 1024) + ' KB'
    : Number((cacheBytes / 1024 / 1024).toFixed(1)) + ' MB'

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
          <span className="row-ico"><Icon name="clock"/></span><span>阅读记录</span><span className="row-count">{records.length}</span><span className="row-arrow"><Icon name="right"/></span>
        </button>
        {appConfig.features.stats && <button className="mine-row" onClick={() => nav('/stats')}>
          <span className="row-ico"><Icon name="chart"/></span><span>阅读统计</span><span className="row-count">{loadReadStats().totalSeconds > 0 ? Math.floor(loadReadStats().totalSeconds / 3600) + '小时' : '暂无数据'}</span><span className="row-arrow"><Icon name="right"/></span>
        </button>}
        <button className="mine-row" onClick={() => nav('/notes')}>
          <span className="row-ico"><Icon name="notes"/></span><span>笔记与书签</span><span className="row-count">{loadNotes().length} 条</span><span className="row-arrow"><Icon name="right"/></span>
        </button>
      </div>

      {appConfig.features.sync && <div className="mine-group">
        <div className="group-title">数据</div>
        <button className="mine-row" onClick={() => nav('/sync')}>
          <span className="row-ico"><Icon name="cloud"/></span><span>云端同步</span><span className="row-count">{loadSettings().syncCode ? '已设置同步码' : '未启用'}</span><span className="row-arrow"><Icon name="right"/></span>
        </button>
      </div>}

      <div className="mine-group">
        <div className="group-title">设置</div>
        <div className="mine-row appearance-row">
          <span className="row-ico"><Icon name="night"/></span><span>昼夜模式</span>
          <div className="day-choices" role="group" aria-label="昼夜模式">
            {([['day','日间'],['night','夜间'],['system','跟随系统']] as const).map(([mode,name]) =>
              <button key={mode} aria-pressed={daylight===mode} onClick={()=>pickMode(mode)}>{name}</button>)}
          </div>
        </div>
        <button className="mine-row" onClick={() => nav('/sources')}>
          <span className="row-ico"><Icon name="shelf"/></span><span>书源管理</span><span className="row-count">{getEnabledSources().length}/{ALL_SOURCES.length} 启用</span><span className="row-arrow"><Icon name="right"/></span>
        </button>
        <button type="button" className="mine-row cache-row" onClick={doClear} disabled={clearing}>
          <span className="row-ico"><Icon name="delete"/></span>
          <span className="cache-label">清理缓存<span>超过 {CACHE_LIMIT_MB} MB 自动清理</span></span>
          <span className="cache-value" aria-live="polite">
            {clearing ? '清理中…' : cacheMsg || cacheSize}
          </span>
          <span className="row-arrow"><Icon name={cacheMsg==='已清理'||cacheMsg==='已自动清理'?'check':'right'}/></span>
        </button>
      </div>

      <div className="mine-group">
        <div className="group-title">帮助</div>
        <button className="mine-row" onClick={() => { setFeedbackOpen(v => !v); setFeedbackMsg('') }}>
          <span className="row-ico"><Icon name="mail"/></span><span>建议反馈</span><span className="row-count">{feedbackOpen ? '收起' : '想法和问题直达开发者'}</span><span className="row-arrow"><Icon name="right"/></span>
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
          <span className="row-ico update-ico"><Icon name="download"/></span>
          <span className="update-labels">
            <span className="update-primary">{checking ? '正在检查…' : '检查更新'}</span>
            <span className="update-secondary">当前 v{APP_VERSION} · 中转加速，GitHub 归档</span>
          </span>
          {updateInfo?.hasUpdate && <span className="update-badge">有更新</span>}
          <span className="row-arrow"><Icon name="right"/></span>
        </button>
        {updateInfo && (
          <div className="update-panel">
            {updateInfo.hasUpdate ? (
              <>
                <div className="update-panel-title">发现新版本 v{updateInfo.release.version}</div>
                <div className="update-versions">
                  <span>当前版本 v{APP_VERSION}</span>
                  <span className="update-arrow"><Icon name="right"/></span>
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
