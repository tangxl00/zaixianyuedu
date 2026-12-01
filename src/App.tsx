import { useEffect, useRef, useState } from 'react'
import { NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { loadSettings } from './store'
import Shelf from './pages/Shelf'
import Discover from './pages/Discover'
import Mine from './pages/Mine'
import Search from './pages/Search'
import Detail from './pages/Detail'
import Reader from './pages/Reader'
import ReadingHistory from './pages/ReadingHistory'

function TabBar() {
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
      </NavLink>
    </nav>
  )
}

// 屏幕左边缘右滑返回上一界面
function useEdgeSwipeBack() {
  const nav = useNavigate()
  const location = useLocation()
  const start = useRef<{ x: number; y: number; t: number } | null>(null)

  useEffect(() => {
    const onStart = (e: TouchEvent) => {
      const t = e.touches[0]
      if (!t) return
      // 仅响应从屏幕左侧 28px 内开始的滑动
      if (t.clientX > 28) return
      start.current = { x: t.clientX, y: t.clientY, t: Date.now() }
    }
    const onEnd = (e: TouchEvent) => {
      const s = start.current
      start.current = null
      if (!s) return
      const t = e.changedTouches[0]
      if (!t) return
      const dx = t.clientX - s.x
      const dy = t.clientY - s.y
      const dt = Date.now() - s.t
      // 向右滑动超过 70px、以水平方向为主、时长小于 800ms 视为返回手势
      if (dx > 70 && Math.abs(dy) < dx * 0.6 && dt < 800) {
        // 阅读页交由 Reader 处理，以便弹出「加入书架」提示
        if (location.pathname.startsWith('/read')) {
          window.dispatchEvent(new Event('zyyue-reader-back'))
        } else {
          nav(-1)
        }
      }
    }
    window.addEventListener('touchstart', onStart, { passive: true })
    window.addEventListener('touchend', onEnd, { passive: true })
    return () => {
      window.removeEventListener('touchstart', onStart)
      window.removeEventListener('touchend', onEnd)
    }
  }, [nav, location.pathname])
}

export default function App() {
  const location = useLocation()
  const [night, setNight] = useState(() => loadSettings().globalNight)
  useEdgeSwipeBack()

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

  const fullscreen = location.pathname.startsWith('/read') || location.pathname.startsWith('/book')
  const shellClass = 'app-shell' + (night ? ' app-night' : '')

  return (
    <div className={shellClass}>
      <main className={'main' + (fullscreen ? ' main-full' : '')}>
        <Routes>
          <Route path="/" element={<Shelf />} />
          <Route path="/discover" element={<Discover />} />
          <Route path="/mine" element={<Mine />} />
          <Route path="/search" element={<Search />} />
          <Route path="/book" element={<Detail />} />
          <Route path="/read" element={<Reader />} />
          <Route path="/history" element={<ReadingHistory />} />
        </Routes>
      </main>
      {!fullscreen && <TabBar />}
    </div>
  )
}
