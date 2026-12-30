import { Capacitor, CapacitorHttp } from '@capacitor/core'

export const roleNames = { owner:'超级管理员', admin:'管理员', user:'普通用户' }
export const modes = { invite:'邀请注册', open:'开放注册', closed:'关闭注册' }
export type Mode = keyof typeof modes
export type User = { id:string; name:string; role:keyof typeof roleNames; until:number|null; disabled:boolean }
export type Session = { user:User|null; mode:Mode; setup:boolean }
export const sessionSignal = 'reader.session.changed'
export let current: User
export function activate(user: User) { current = user }

// Presentation hint only. Never load an account or its storage without a live session.
const remembered = 'reader.remembered'
export function mayResume() {
  try { return localStorage.getItem(remembered) === '1' } catch { return false }
}
export function rememberLogin(value?: boolean) {
  try {
    // Upgrades can already have a valid session but no presentation hint.
    if (value === undefined && localStorage.getItem(remembered) !== null) return
    localStorage.setItem(remembered, value === false ? '0' : '1')
  } catch {}
}
export function notifySessionChange() {
  try { localStorage.setItem(sessionSignal, String(Date.now())) } catch {}
}

export function restart(signedOut = false) {
  if (signedOut) {
    rememberLogin(false)
    notifySessionChange()
  }
  history.replaceState(null, '', location.pathname)
  location.reload()
}

export async function api<T = unknown>(action: string, data?: object): Promise<T> {
  const headers: Record<string,string> = { 'X-Reader':'1' }
  if (current) headers['X-Reader-Account'] = current.id
  if (data) headers['Content-Type'] = 'application/json'
  const method = data ? 'POST' : 'GET'
  const path = '/api/accounts/' + action
  const configured = (import.meta as ImportMeta & {env:{VITE_READER_ACCOUNT_URL?:string}}).env.VITE_READER_ACCOUNT_URL
  // Loopback preview and CI use the local service even when testing a mobile build.
  const remote = Capacitor.isNativePlatform() || location.protocol === 'https:' ? configured : undefined
  let status: number, result
  try {
    if (remote) {
      const base = new URL(remote)
      if (base.protocol !== 'https:' || base.origin !== remote) throw Error()
    }
    if (Capacitor.isNativePlatform() && remote) {
      const res = await CapacitorHttp.request({url:remote+path, headers, method, data,
        connectTimeout:8000,readTimeout:12000,disableRedirects:true,responseType:'json'})
      status = res.status
      result = res.data
    } else {
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), 12000)
      try {
        const send = () => fetch((remote || '') + path, {method, headers, body:JSON.stringify(data), signal:ctl.signal,
          credentials:remote?'include':'same-origin',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer'})
        const res = await send().catch(async error => {
          if (action !== 'session' || !remote || ctl.signal.aborted) throw error
          await new Promise(resolve => setTimeout(resolve, 1100))
          return send()
        })
        status = res.status
        result = await res.json()
      } finally { clearTimeout(timer) }
    }
    if (!result || typeof result !== 'object' || !status) throw Error()
  } catch {
    throw Error(Capacitor.isNativePlatform() && !remote ? '此版本尚未配置读书账号服务' : '无法连接读书账号服务，请检查网络后重试')
  }
  if (status < 200 || status >= 300) {
    if (current && (status===401 || status===409)) restart()
    throw Error(result.error || '操作失败，请重试')
  }
  return result as T
}
export async function getSession() {
  const data = await api<Session>('session')
  if (!Object.hasOwnProperty.call(modes,data.mode) || (data.user &&
      (!data.user.id || !Object.hasOwnProperty.call(roleNames,data.user.role)))) throw Error('无法确认账号状态')
  return data
}
