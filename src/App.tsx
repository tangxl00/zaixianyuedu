import { Icon } from './components/Icon'
import { migrateBooks } from './library'
import { checkReadingCache } from './api'
import { lazy, Suspense, useEffect, useState } from 'react'
import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { loadSettings,saveSettings } from './store'
import { syncCloudSources } from './booksource/cloud-sync'
import { syncAppConfig } from './app-config'
import { autoCheckUpdate, useUpdateState } from './update'
import Shelf from './pages/Shelf'
const Discover = lazy(()=>import('./pages/Discover'))
const Mine = lazy(()=>import('./pages/Mine'))
const Search = lazy(()=>import('./pages/Search'))
const Detail = lazy(()=>import('./pages/Detail'))
const Library = lazy(()=>import('./pages/Library'))
const Reader = lazy(() => import('./pages/Reader'))
const ReadingHistory = lazy(() => import('./pages/ReadingHistory'))
const SourceManage = lazy(() => import('./pages/SourceManage'))
const Stats = lazy(() => import('./pages/Stats'))
const Notes = lazy(() => import('./pages/Notes'))
const Sync = lazy(() => import('./pages/Sync'))
import Splash from './components/Splash'

function TabBar({ hasUpdate }: { hasUpdate: boolean }) {
  return (
    <nav className="tabbar">
      <NavLink to="/" end className={({ isActive }) => 'tab' + (isActive ? ' active' : '')}>
        <Icon name="shelf"/>
        <span>书架</span>
      </NavLink>
      <NavLink to="/discover" className={({ isActive }) => 'tab' + (isActive ? ' active' : '')}>
        <Icon name="discover"/>
        <span>发现</span>
      </NavLink>
      <NavLink to="/mine" className={({ isActive }) => 'tab' + (isActive ? ' active' : '')}>
        <Icon name="mine"/>
        <span>我的</span>
        {hasUpdate && <span className="tab-update-dot" />}
      </NavLink>
    </nav>
  )
}

export default function App() {
  const location = useLocation()
  const [night, setNight] = useState(() => loadSettings().globalNight)
  const [showSplash, setShowSplash] = useState(true)
  const [warning,setWarning] = useState("")
  const updateState = useUpdateState()
  useEffect(()=>{
    const media=matchMedia('(prefers-color-scheme: dark)')
    function refresh(){
      const s=loadSettings()
      if(s.nightMode!=='system')return
      const dark=media.matches
      if(s.globalNight!==dark||dark&&s.theme!==s.nightTheme){
        saveSettings({...s,globalNight:dark,theme:dark?s.nightTheme:'sepia'})
        setNight(dark)
        window.dispatchEvent(new Event('reader-appearance'))
        return
      }
    }
    window.addEventListener('zyyue-settings',refresh)
    document.addEventListener('visibilitychange',refresh)
    media.addEventListener('change',refresh)
    refresh()
    return ()=>{
      window.removeEventListener('zyyue-settings',refresh)
      document.removeEventListener('visibilitychange',refresh)
      media.removeEventListener('change',refresh)
    }
  },[])

  useEffect(() => {
    const onStorage = () => setNight(loadSettings().globalNight)
    void checkReadingCache().catch(() => {})
    window.addEventListener('storage', onStorage)
    window.addEventListener('zyyue-settings', onStorage)
    const storageError = () => setWarning('存储空间不足，部分数据未保存。请备份并释放空间。')
    window.addEventListener('storage-full', storageError)
    void migrateBooks().catch(() => setWarning('原书迁移未完成，原有数据已保留。请检查存储空间。'))
    return () => {
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('zyyue-settings', onStorage)
      window.removeEventListener('storage-full', storageError)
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
  // 保留原有配置服务，失败时使用上次的缓存。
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
      {warning && <button className="app-notice" onClick={()=>setWarning('')}>{warning}<Icon name="close"/></button>}
      <main className={'main' + (fullscreen ? ' main-full' : '')}>
        <Suspense fallback={<div className="loading">正在打开…</div>}><Routes>
          <Route path="/" element={<Shelf />} />
          <Route path="/discover" element={<Discover />} />
          <Route path="/library" element={<Library />} />
          <Route path="/mine" element={<Mine />} />
          <Route path="/search" element={<Search />} />
          <Route path="/book" element={<Detail />} />
          <Route path="/read" element={<Reader key={location.search} />} />
          <Route path="/history" element={<ReadingHistory />} />
          <Route path="/stats" element={<Stats />} />
          <Route path="/notes" element={<Notes />} />
          <Route path="/sync" element={<Sync />} />
          <Route path="/sources" element={<SourceManage />} />
        </Routes></Suspense>
      </main>
      {!fullscreen && <TabBar hasUpdate={!!updateState?.hasUpdate} />}
    </div>
  )
}
