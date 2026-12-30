import { Capacitor, registerPlugin } from '@capacitor/core'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Icon } from './Icon'

// 0 is the original app icon. IDs are shared with both native plugins.
export const names = [
  '原版', '经典蓝', '现代蓝', '晴空蓝', '湖水青', '樱花粉', '多彩',
  '暖橘 · 黑', '鸢紫 · 黑', '碧青 · 黑', '多彩 · 黑', '朱砂书签', '月下读书'
]
export const imageUrl = (id: number) => './assets/reader-icon-' + id + '.png'
type IconState = {id: number; supported: boolean}
const icons = registerPlugin<{
  current(): Promise<IconState>
  change(options: {id: number}): Promise<IconState>
}>('ReaderIcon')

export function useAppIcon() {
  const [icon, setIcon] = useState<IconState>()
  const [error, setError] = useState('')
  const [changing, setChanging] = useState(false)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) {
      setIcon({id: 0, supported: false})
      return
    }
    let active = true
    icons.current().then(state => {
      if (active) setIcon(state)
    }).catch(() => {
      if (active) setError('无法读取当前图标，请重新打开此页。')
    })
    return () => { active = false }
  }, [])

  async function change(id: number) {
    if (!icon?.supported || changing || icon.id === id) return
    setChanging(true)
    setError('')
    try {
      const result = await icons.change({id}).catch(() => undefined)
      let state = result
      // An immediate launcher query can still show the old alias. Recheck
      // without resubmitting the request or triggering a second system dialog.
      for (const delay of [0, 150, 350, 650]) {
        if (state?.id === id) break
        if (delay) await new Promise(resolve => setTimeout(resolve, delay))
        state = await icons.current().catch(() => state)
      }
      if (state) setIcon(state)
      if (state?.id !== id) {
        setError(result ? '未能确认当前图标，请重新打开此页查看。' : '无法更换图标，请稍后重试。')
      }
    } finally { setChanging(false) }
  }
  return {icon, change, changing, error}
}

export function AppIconRow() {
  const nav = useNavigate()
  const {icon} = useAppIcon()
  return <button className="mine-row" onClick={() => nav('/mine/icons')}>
    <span className="row-ico"><img width="22" height="22" style={{borderRadius:5}} src={imageUrl(icon?.id ?? 0)} alt="" /></span>
    <span>应用图标</span>
    <span className="row-count">{icon?.supported ? names[icon.id] : '查看图标'}</span>
    <span className="row-arrow"><Icon name="right"/></span>
  </button>
}
