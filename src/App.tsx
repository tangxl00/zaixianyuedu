import { NavLink, Route, Routes } from 'react-router-dom'
import Shelf from './pages/Shelf'
import Search from './pages/Search'
import Detail from './pages/Detail'
import Reader from './pages/Reader'

export default function App() {
  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">阅</span>
          <div>
            <div className="brand-name">在线阅读</div>
            <div className="brand-sub">内置速读谷书源 · 桌面/网页双端</div>
          </div>
        </div>
        <nav className="nav">
          <NavLink to="/" end>书架</NavLink>
          <NavLink to="/search">搜索</NavLink>
        </nav>
      </header>
      <main className="main">
        <Routes>
          <Route path="/" element={<Shelf />} />
          <Route path="/search" element={<Search />} />
          <Route path="/book" element={<Detail />} />
          <Route path="/read" element={<Reader />} />
        </Routes>
      </main>
    </div>
  )
}
