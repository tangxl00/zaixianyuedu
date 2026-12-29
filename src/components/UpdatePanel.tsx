import { useState } from 'react'
import { Capacitor } from '@capacitor/core'
import { APP_VERSION, formatSize, manualCheckUpdate, pickPlatformAsset, RELEASES_URL, useUpdateState } from '../update'
import { download, lines, useDownload } from '../update-download'
import { Icon } from './Icon'
import './UpdatePanel.css'

function open(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer')
}

export default function UpdatePanel({ mandatory = false }: { mandatory?: boolean }) {
  const info = useUpdateState()
  const task = useDownload()
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState('')
  const [current, setCurrent] = useState(false)
  const [dismissed, setDismissed] = useState('')
  const [expanded, expand] = useState(false)
  const [choice, choose] = useState('auto')
  const active = !!task.asset && task.phase !== 'idle'
  const release = info?.hasUpdate && info.release.version !== dismissed ? info.release : null
  const asset = active ? task.asset : release && pickPlatformAsset(release)
  const version = active ? asset?.name.split('-v')[1].slice(0, -4) : release?.version
  const page = version ? RELEASES_URL + '/tag/v' + version : RELEASES_URL + '/latest'
  const selected = active ? task.preference : choice
  const name = lines.find(l => l.id === (task.line || selected))?.label
  const { phase, bytes, speed, message } = task
  const downloading = phase === 'downloading' || phase === 'probing'
  const ready = phase === 'ready' || phase === 'saving'
  const locked = ready || phase === 'verifying'
  const total = task.total || asset?.size || 0
  const progress = total ? 100 * bytes / total : 0
  const percent = progress < 1 ? Math.floor(progress * 10) / 10 : Math.floor(progress)
  const ios = asset?.name.endsWith('.ipa')
  const status = {
    idle: '', probing: selected === 'auto' ? '正在测速选线…' : '正在连接…', downloading: '正在下载',
    paused: '已暂停', failed: '下载中断', verifying: '正在校验安装包…', ready: '校验通过', saving: '正在处理安装包…'
  }[phase]

  async function check() {
    if (checking || active) return
    setChecking(true)
    setError('')
    setCurrent(false)
    try {
      const result = await manualCheckUpdate()
      setDismissed('')
      setCurrent(!result.hasUpdate)
    } catch (e) {
      setError(e instanceof Error ? e.message : '暂时无法确认最新版本，请稍后重试')
    } finally {
      setChecking(false)
    }
  }

  function selectLine(id: string) {
    expand(false)
    choose(id)
    if (active) download.switchLine(id)
  }

  return <div className="mine-group version-group">
    <div className="group-title">版本</div>
    <button className="mine-row update-row" onClick={check} disabled={checking || active}>
      <span className="row-ico update-ico"><Icon name="download"/></span>
      <span className="update-labels">
        <span className="update-primary">{checking ? '正在检查…' : '检查更新'}</span>
        <span className="update-secondary">当前 v{APP_VERSION} · GitHub 与镜像</span>
      </span>
      {asset && <span className="update-badge">有更新</span>}
      {!active && <span className="row-arrow"><Icon name="right"/></span>}
    </button>
    {mandatory && error && <div className="update-msg" role="alert">{error}</div>}
    {asset ? <div className="update-panel">
      <div className="up-line">
        <div className="update-panel-title">发现新版本 v{version}</div>
        <span>{ios ? 'IPA' : 'APK'}{total ? ' · ' + formatSize(total) : ''}</span>
      </div>
      {asset.sha256 ? <>
        {active && <div className="up-progress">
          <div className="up-line"><b role="status">{status}</b><strong>{bytes && !percent ? '<1' : percent}%</strong></div>
          <div className="up-track" role="progressbar" aria-label="下载进度" aria-valuenow={percent}>
            <div style={{width: percent + '%'}}/>
          </div>
          <div className="up-line">
            <span>{formatSize(bytes) || '0 KB'}{total ? ' / ' + formatSize(total) : ''}</span>
            {speed > 0 && <span>{formatSize(speed)}/s</span>}
          </div>
          {message && <div className="up-note" role="alert">{message}</div>}
        </div>}
        {!locked && <div className="up-choice">
          <button className="up-line" aria-expanded={expanded} onClick={() => expand(!expanded)}>
            <b>{selected === 'auto' ? (name ? '自动 · ' + name : '自动选择最快线路') : name}</b>
            <span>{expanded ? '收起' : '切换线路'}</span>
          </button>
          {expanded && <div className="up-options" role="group" aria-label="下载线路">
            {[{id: 'auto', label: '自动测速选线'}, ...lines].map(line =>
              <button key={line.id} className="up-line" aria-pressed={selected === line.id}
                onClick={() => selectLine(line.id)}>
                {line.label}{selected === line.id && <Icon name="check"/>}
              </button>
            )}
          </div>}
        </div>}
        {phase === 'idle' && <div className="up-note">
          {selected === 'auto' ? '自动测速选择 GitHub 或三条镜像，连接不稳时缩小分片并换线续传。' :
            selected === 'github' ? '仅从 GitHub 官方发布页下载。' : '使用第三方镜像，下载后校验安装包。'}
        </div>}
        {phase === 'paused' && <div className="up-note">已保留进度，切换线路后可继续下载。</div>}
        {ready && ios && <div className="up-note">将 IPA 存储到「文件」后，需自行签名安装。</div>}
        <div className="update-actions">
          {!active && <button className="update-btn" onClick={() => { expand(false); download.start(asset, choice) }}>开始下载</button>}
          {downloading && <button className="update-btn" onClick={download.pause}>暂停下载</button>}
          {(phase === 'paused' || phase === 'failed') && <button className="update-btn" onClick={download.resume}>
            {bytes ? '继续下载' : '重新下载'}
          </button>}
          {ready && <button className="update-btn" onClick={download.save} disabled={phase === 'saving'}>
            {Capacitor.getPlatform() === 'android' ? '安装更新' : ios ? '保存 IPA' : '保存安装包'}
          </button>}
          {active && phase !== 'saving' && <button className="update-btn ghost" onClick={() => { expand(false); download.cancel() }}>
            {ready ? '完成' : '取消下载'}
          </button>}
        </div>
      </> : <>
        <div className="up-note">暂无可信校验信息，请从 GitHub 下载并自行核对安装包。</div>
        <div className="update-actions"><button className="update-btn" onClick={() => open(asset.downloadUrl)}>从 GitHub 下载</button></div>
      </>}
      <div className="up-links">
        <button onClick={() => open(page)}>查看 GitHub 发布页</button>
        {!mandatory && !active && <button onClick={() => setDismissed(version!)}>暂不更新</button>}
      </div>
      {release?.version === version && release?.body && <details>
        <summary>更新说明</summary><div className="update-panel-body">{release.body}</div>
      </details>}
    </div> : error ? <div className="update-msg" role="alert">
      检查更新失败，{error}
      <div className="up-links"><button onClick={() => open(page)}>查看 GitHub 发布页</button></div>
    </div> : current && info && <div className="update-panel"><div className="update-ok">已是最新版本 v{APP_VERSION}</div></div>}
  </div>
}
