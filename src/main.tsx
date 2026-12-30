import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import { Login, LegacyPrompt, Notice } from './account/Login'
import { activate, getSession, mayResume, rememberLogin, restart, sessionSignal, type Session, type User } from './account/client'
import { hasLegacyData, selectStorage } from './account/storage'
import './styles.css'
import './experience.css'
import './revision.css'
import './account/account.css'
import { Capacitor } from '@capacitor/core'
import { autoCheckUpdate, requiredUpdate, restoreRequiredUpdate, subscribeUpdate } from './update'
import UpdatePanel from './components/UpdatePanel'
import { nextOpening } from './components/opening/scenes'
import Splash, { type SplashProgress } from './components/Splash'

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

const native = Capacitor.isNativePlatform()
const check = () => { if (!document.hidden) void autoCheckUpdate() }
if (native) {
  subscribeUpdate(() => { if (requiredUpdate()) render(null) })
  setInterval(check, 15 * 60_000)
}
document.addEventListener('visibilitychange', check)
const policy = native ? restoreRequiredUpdate() : Promise.resolve()

function showLogin(state?: Session, initialError?: string) {
  if (state && !state.user) {
    rememberLogin(false)
    if (location.hash) history.replaceState(null, '', location.pathname)
  }
  render(<Login state={state} setupKey={key} initialError={initialError}
    onUnavailable={() => { if (native) check() }}
    onResume={session => launch({session})}
    onLogin={(id, remember) => {
      history.replaceState(null, '', location.pathname)
      launch({id, remember})
    }}/>)
}

interface Start {
  session?: Session
  id?: string
  remember?: boolean
  legacy?: boolean
}

function launch(options: Start = {}) {
  render(<Splash mode={nextOpening()} prepare={progress => prepare(options, progress)} onError={fail}/>)
}

async function prepare({session, id, remember, legacy}: Start, progress: SplashProgress) {
  // The login form never waits for the network. Run the online check alongside
  // session verification, retaining the existing time limit for a slow mirror.
  const started = performance.now()
  const updates = autoCheckUpdate()
  const within = (job: Promise<unknown>, ms: number) => Promise.race([
    job, new Promise(resolve => setTimeout(resolve, Math.max(0, ms - (performance.now() - started))))
  ])
  let state: Session
  try {
    state = session ?? await getSession()
  } catch (e) {
    if (legacy !== undefined) throw e
    showLogin(undefined, e instanceof Error ? e.message : '无法连接账号服务，请重试')
    return null
  }
  await policy
  if (requiredUpdate()) return null
  const user = state.user
  if (!user || (id && user.id !== id)) {
    if (legacy !== undefined || user) { restart(); return null }
    showLogin(state, id ? '登录状态已失效，请重新登录' : undefined)
    return null
  }
  rememberLogin(remember)
  activate(user)
  if (legacy === undefined && await hasLegacyData()) {
    render(<LegacyPrompt user={user} onSelect={async choice => launch({id:user.id, legacy:choice})}/>)
    return null
  }
  try {
    await selectStorage(user.id, legacy)
    const { initializeSources } = await import('./booksource/registry')
    await initializeSources()
    if (requiredUpdate()) return null
    const [{ default: App }, { warmRecent }, { loadSettings }] = await Promise.all([
      import('./App'), import('./warmRecent'), import('./store')
    ])
    if (requiredUpdate()) return null
    const settings = loadSettings()
    const night = settings.nightMode === 'system' ? matchMedia('(prefers-color-scheme: dark)').matches : settings.globalNight
    progress('正在整理书架', 1, night)
    const warm = warmRecent(progress).catch(() => {})
    await Promise.all([within(updates, 4000), within(warm, 3200)])
    if (requiredUpdate()) return null
    watch(user)
    return <React.StrictMode><HashRouter><App /></HashRouter></React.StrictMode>
  } catch { throw Error('无法读取本机书库或书源，请检查设备存储后重试。') }
}

if (!key && mayResume()) launch()
else showLogin()
