import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App'
import './styles.css'
import './experience.css'
import './revision.css'

import { initializeSources } from './booksource/registry'

const root = ReactDOM.createRoot(document.getElementById('root')!)
async function start() {
  try {
    await initializeSources()
  } catch {
    root.render(<main className="page">
      <p role="alert">暂时无法读取本机书源。请检查设备存储后重试。</p>
      <button className="btn primary" onClick={() => location.reload()}>重新加载</button>
    </main>)
    return
  }
  root.render(
    <React.StrictMode>
      <HashRouter>
        <App />
      </HashRouter>
    </React.StrictMode>
  )
}
void start()
