import { Capacitor } from '@capacitor/core'
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { imageUrl, names, useAppIcon } from '../components/AppIconRow'
import { Icon } from '../components/Icon'
import './AppIcons.css'

export default function AppIcons() {
  const nav = useNavigate()
  const {icon, change, changing, error} = useAppIcon()
  useEffect(() => { window.scrollTo(0, 0) }, [])
  const preview = icon && !icon.supported
  return <section className="page icon-page">
    <div className="mobile-head">
      <button className="icon-btn" aria-label="返回" disabled={changing} onClick={() => nav('/mine', {replace:true})}>
        <Icon name="back"/>
      </button>
      <h1 className="head-title">应用图标</h1>
    </div>
    {error && <p className="icon-error" role="alert">{error}</p>}
    {preview && <p className="icon-tip">{Capacitor.isNativePlatform()
      ? '当前设备仅支持预览' : '网页仅支持预览，请在手机应用中更换'}</p>}
    <div className="icon-list" role="group" aria-label="应用图标" aria-busy={changing}>
      {names.map((name, id) => {
        const selected = icon?.supported && icon.id === id
        return <button key={id} disabled={!icon?.supported || changing}
          aria-pressed={!!selected} onClick={() => void change(id)}>
          <img src={imageUrl(id)} alt="" width="44" height="44"/>
          <span>{name}</span>
          {selected && <Icon name="check"/>}
        </button>
      })}
    </div>
  </section>
}
