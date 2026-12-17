import { useEffect, useState } from 'react'
import { NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { loadSettings } from './store'
import { syncCloudSources } from './booksource/cloud-sync'
import { syncAppConfig } from './app-config'
import { autoCheckUpdate, useUpdateState } from './update'
import Shelf from './pages/Shelf'
import Discover from './pages/Discover'
import Mine from './pages/Mine'
import Search from './pages/Search'
import Detail from './pages/Detail'
import Reader from './pages/Reader'
import ReadingHistory from './pages/ReadingHistory'
import SourceManage from './pages/SourceManage'
import Stats from './pages/Stats'
import Notes from './pages/Notes'
import Sync from './pages/Sync'
import Splash from './components/Splash'

function TabBar({ hasUpdate }: { hasUpdate: boolean }) {
  return (
    <nav className="tabbar">
      <NavLink to="/" end className={({ isActive }) => 'tab' + (isActive ? ' active' : '')}>
        <span className="tab-icon">▤</span>
        <span>书架</span>
      </NavLink>
      <NavLink to="/discover" className={({ isActive }) => 'tab' + (isActive ? ' active' : '')}>
        <span className="tab-icon">◎</span>
        <span>发现</span>
      </NavLink>
      <NavLink to="/mine" className={({ isActive }) => 'tab' + (isActive ? ' active' : '')}>
        <span className="tab-icon">♙</span>
        <span>我的</span>
        {hasUpdate && <span className="tab-update-dot" />}
      </NavLink>
    </nav>
  )
}

// 二级页面左上角返回箭头：阅读页走加入书架提示，其余页面返回上一级
function BackArrow() {
  const nav = useNavigate()
  const location = useLocation()
  const p = location.pathname
  // 阅读页返回箭头内置于顶部菜单，随菜单显隐，这里不再渲染。
  const show = p.startsWith('/book') || p.startsWith('/search') || p.startsWith('/history') || p.startsWith('/sources') || p.startsWith('/stats') || p.startsWith('/notes') || p.startsWith('/sync')
  if (!show) return null
  const onBack = () => nav(-1)
  return (
    <button className="back-arrow" onClick={onBack} aria-label="返回">‹</button>
  )
}

export default function App() {
  const location = useLocation()
  const [night, setNight] = useState(() => loadSettings().globalNight)
  const [showSplash, setShowSplash] = useState(true)
  const updateState = useUpdateState()

  useEffect(() => {
    const onStorage = () => setNight(loadSettings().globalNight)
    window.addEventListener('storage', onStorage)
    window.addEventListener('zyyue-settings', onStorage)
    const timer = window.setInterval(onStorage, 1000)
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('zyyue-settings', onStorage)
      window.clearInterval(timer)
    }
  }, [])

  // 启动与每次回到前台自动检查版本；结果写入共享状态，TabBar 与「我的」页同步提示。
  useEffect(() => {
    void autoCheckUpdate()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void autoCheckUpdate()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  // 书源规则走云端：启动与每次回到前台静默检查，指纹变化才覆盖本地规则。
  // 网络异常时静默保留本地书源，速读谷内置源不受影响。
  useEffect(() => {
    void syncCloudSources()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void syncCloudSources()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  // 应用配置走云端：发现分类/情绪标签/公告/功能开关等数据层参数热更新，
  // 与书源同一中转链路；失败静默保留上次缓存，不影响任何界面可用性。
  useEffect(() => {
    void syncAppConfig()
    const onVisible = () => {
      if (document.visibilityState === 'visible') void syncAppConfig()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  const fullscreen = location.pathname.startsWith('/read') || location.pathname.startsWith('/book') || location.pathname.startsWith('/sources')
  const shellClass = 'app-shell' + (night ? ' app-night' : '')

  return (
    <div className={shellClass}>
      {showSplash && <Splash onDone={() => setShowSplash(false)} />}
      <BackArrow />
      <main className={'main' + (fullscreen ? ' main-full' : '')}>
        <Routes>
          <Route path="/" element={<Shelf />} />
          <Route path="/discover" element={<Discover />} />
          <Route path="/mine" element={<Mine />} />
          <Route path="/search" element={<Search />} />
          <Route path="/book" element={<Detail />} />
          <Route path="/read" element={<Reader />} />
          <Route path="/history" element={<ReadingHistory />} />
          <Route path="/stats" element={<Stats />} />
          <Route path="/notes" element={<Notes />} />
          <Route path="/sync" element={<Sync />} />
          <Route path="/sources" element={<SourceManage />} />
        </Routes>
      </main>
      {!fullscreen && <TabBar hasUpdate={!!updateState?.hasUpdate} />}
    </div>
  )
}
