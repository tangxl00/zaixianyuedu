import { Capacitor, CapacitorHttp } from '@capacitor/core'

export const roleNames = { owner:'超级管理员', admin:'管理员', user:'普通用户' }
export const modes = { invite:'邀请注册', open:'开放注册', closed:'关闭注册' }
export type Mode = keyof typeof modes
export type User = { id:string; name:string; role:keyof typeof roleNames; until:number|null; disabled:boolean }
export type Session = { user:User|null; mode:Mode; setup:boolean }
export const sessionSignal = 'reader.session.changed'
export let current: User
export function activate(user: User) { current = user }

export function restart(notify = false) {
  if (notify) {
    try { localStorage.setItem(sessionSignal, String(Date.now())) } catch {}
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
  const remote = (import.meta as ImportMeta & {env:{VITE_READER_ACCOUNT_URL?:string}}).env.VITE_READER_ACCOUNT_URL
  let status: number, result
  try {
    if (Capacitor.isNativePlatform() && remote) {
      const base = new URL(remote)
      if (base.protocol !== 'https:' || base.origin !== remote) throw Error()
      const res = await CapacitorHttp.request({url:remote+path, headers, method, data,
        connectTimeout:8000,readTimeout:12000,disableRedirects:true,responseType:'json'})
      status = res.status
      result = res.data
    } else {
      const ctl = new AbortController()
      const timer = setTimeout(() => ctl.abort(), 12000)
      try {
        const res = await fetch(path, {method, headers, body:JSON.stringify(data), signal:ctl.signal,
          credentials:'same-origin',cache:'no-store',redirect:'error'})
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
