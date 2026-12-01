import { useEffect, useState } from 'react'
import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { loadSettings } from './store'
import Shelf from './pages/Shelf'
import Discover from './pages/Discover'
import Mine from './pages/Mine'
import Search from './pages/Search'
import Detail from './pages/Detail'
import Reader from './pages/Reader'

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

export default function App() {
  const location = useLocation()
  const [night, setNight] = useState(() => loadSettings().globalNight)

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
        </Routes>
      </main>
      {!fullscreen && <TabBar />}
    </div>
  )
}
