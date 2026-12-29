import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { Login, LegacyPrompt, Notice } from './account/Login'
import { activate, getSession, restart, sessionSignal, type User } from './account/client'
import { hasLegacyData, selectStorage } from './account/storage'
import './styles.css'
import './experience.css'
import './revision.css'
import './account/account.css'
import { Capacitor } from '@capacitor/core'
import { autoCheckUpdate, requiredUpdate, restoreRequiredUpdate, subscribeUpdate } from './update'
import UpdatePanel from './components/UpdatePanel'

const root = ReactDOM.createRoot(document.getElementById('root')!)
const key = /^#setup=([a-zA-Z0-9_-]+)$/.exec(location.hash)?.[1]
if (key) history.replaceState(null, '', location.pathname)
// An already open tab can receive the local shortcut as a hash-only navigation.
window.addEventListener('hashchange', () => {
  if (/^#setup=[a-zA-Z0-9_-]+$/.test(location.hash)) location.reload()
})

function render(view: React.ReactNode) {
  const update = requiredUpdate()
  if (!update) return root.render(view)
  root.render(<main className="reader-upgrade">
    <section>
      <h1>请更新读书</h1>
      <p>当前版本已停止支持。请安装 v{update.release.minimumReaderVersion} 或更高版本后继续使用。</p>
      <p>请保留原应用，覆盖安装以保留本机书架和阅读记录。{Capacitor.getPlatform() === 'ios' && 'iOS 需自行签名安装。'}</p>
      <UpdatePanel mandatory />
    </section>
  </main>)
}

function fail(e: unknown) {
  render(<Notice message={e instanceof Error ? e.message : '暂时无法打开读书，请重试'} />)
}

// Never reuse a shelf, source registry, router history or playback queue between accounts.
window.addEventListener('storage', event => {
  if (event.key === sessionSignal || event.key === null) restart()
})
window.addEventListener('pageshow', e => { if (e.persisted) restart() })

function watch(user: User) {
  let checking = false
  const check = async () => {
    if (checking || document.hidden || requiredUpdate()) return
    checking = true
    try {
      const { user: next } = await getSession()
      if (next?.id !== user.id || next.role !== user.role || next.until !== user.until) restart()
    } catch (e) {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
      fail(e)
    } finally { checking = false }
  }
  const timer = setInterval(check, 30000)
  document.addEventListener('visibilitychange', check)
}

async function enter(user: User, legacy?: boolean) {
  try {
    await selectStorage(user.id, legacy)
    const { initializeSources } = await import('./booksource/registry')
    await initializeSources()
    const { default: App } = await import('./App')
    render(<React.StrictMode><HashRouter><App /></HashRouter></React.StrictMode>)
    watch(user)
  } catch { fail(Error('无法读取本机书库或书源，请检查设备存储后重试。')) }
}

async function start() {
  render(<Notice message="正在验证账号…" loading />)
  if (Capacitor.isNativePlatform()) {
    // 即使账号服务不可用，也要能从登录页进入升级流程。
    subscribeUpdate(() => { if (requiredUpdate()) render(null) })
    await restoreRequiredUpdate()
    const check = () => { if (!document.hidden) void autoCheckUpdate() }
    document.addEventListener('visibilitychange', check)
    setInterval(check, 15 * 60_000)
    const first = autoCheckUpdate()
    if (requiredUpdate()) return
    await Promise.race([first, new Promise(resolve => setTimeout(resolve, 4000))])
    if (requiredUpdate()) return
  }
  const state = await getSession()
  if (requiredUpdate()) return
  const user = state.user
  if (!user) {
    if (location.hash) history.replaceState(null, '', location.pathname)
    render(<Login state={state} setupKey={key}/>)
    return
  }
  activate(user)
  if (await hasLegacyData()) {
    render(<LegacyPrompt user={user} onSelect={async legacy => {
      try {
        if ((await getSession()).user?.id !== user.id) return restart()
        await enter(user, legacy)
      } catch(e) { fail(e) }
    }}/>)
  } else await enter(user)
}
void start().catch(fail)
