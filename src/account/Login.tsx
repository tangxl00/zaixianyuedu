import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Icon } from '../components/Icon'
import { api, getSession, restart, notifySessionChange, type Session, type User } from './client'

export function PasswordField({ label, name, fresh = false }: {label:string; name:string; fresh?:boolean}) {
  const [show,setShow] = useState(false)
  return <div className="ac-field">
    <label htmlFor={'ac-'+name}>{label}</label>
    <div className="ac-box">
      <Icon name="lock"/>
      <input id={'ac-'+name} name={name} required minLength={8} maxLength={128} type={show?'text':'password'}
        autoComplete={fresh?'new-password':'current-password'} placeholder={!fresh?'请输入密码':name==='confirm'?'再次输入密码':'至少 8 个字符'}/>
      <button type="button" aria-label={show?'隐藏'+label:'显示'+label} aria-pressed={show} onClick={()=>setShow(!show)}>
        <Icon name={show?'eye':'hidden'}/>
      </button>
    </div>
  </div>
}

export function Notice({message}:{message:string}) {
  return <section className="ac ac-login"><div className="ac-body">
    <Brand/><div className="ac-form">
      <p role="alert">{message}</p>
      <button className="ac-primary" onClick={()=>location.reload()}>重新加载</button>
    </div>
  </div></section>
}

function Brand() {
  return <div className="ac-hero"><div>读书<i>阅</i></div></div>
}

export function LegacyPrompt({ user, onSelect }:{user:User;onSelect:(bind:boolean)=>Promise<void>}) {
  const [busy,setBusy] = useState(false)
  function choose(bind:boolean) { setBusy(true); void onSelect(bind) }
  return <section className="ac ac-login"><div className="ac-body">
    <Brand/>
    <div className="ac-form">
      <h1>保留旧版阅读数据</h1>
      <p>检测到本机可能有旧版书库。要把原有书架、阅读记录、笔记和书源关联到「{user.name}」吗？</p>
      <p>只可关联一次。选择新书架会保留旧数据，但其他账号也无法再认领。请先确认账号。</p>
      <button className="ac-primary" disabled={busy} onClick={()=>choose(true)}>关联到当前账号</button>
      <button className="ac-link" disabled={busy} onClick={()=>choose(false)}>使用新书架，封存旧数据</button>
      <button className="ac-link" disabled={busy} onClick={async()=>{
        try { await api('logout',{}); restart(true) } catch { restart() }
      }}>换个账号</button>
    </div>
  </div></section>
}

interface LoginProps {
  state?: Session
  setupKey?: string
  initialError?: string
  onResume: (session: Session) => void
  onLogin: (id: string, remember: boolean) => void
  onUnavailable: () => void
}

export function Login({state, setupKey, initialError, onResume, onLogin, onUnavailable}: LoginProps) {
  const [mode,setMode] = useState(state?.mode)
  const [setup,setSetup] = useState(state?.setup ?? false)
  const [signup,setSignup] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState(initialError || '')
  const [code,setCode] = useState('')
  const create = setup || signup
  const invite = signup && mode==='invite'
  // A delayed anonymous response must not replace a submitted login.
  const request = useRef(0)
  const submitting = useRef(false)
  async function refresh() {
    const ticket = ++request.current
    try {
      const next = await getSession()
      if (ticket !== request.current) return
      if (next.user) { onResume(next); return }
      if (location.hash) history.replaceState(null, '', location.pathname)
      setSetup(next.setup)
      setMode(next.mode)
      if (next.mode==='closed') setSignup(false)
      return next.mode
    } catch (e) {
      if (ticket === request.current) throw e
    }
  }
  useEffect(()=>{
    if (!state && !initialError) void refresh().catch(e => {
      setError(e.message)
      onUnavailable()
    })
    const sync=()=>{if (!document.hidden && !submitting.current) void refresh().catch(()=>{})}
    document.addEventListener('visibilitychange',sync)
    const timer=setInterval(sync,30000)
    return ()=>{request.current++;document.removeEventListener('visibilitychange',sync);clearInterval(timer)}
  },[])
  const change=async()=>{
    setError('')
    if (signup) {setSignup(false);return}
    setBusy(true)
    try {
      const next = await refresh()
      if (next && next !== 'closed') setSignup(true)
    } catch(e) { setError((e as Error).message) }
    finally {setBusy(false)}
  }
  const submit=async(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault()
    if (busy || submitting.current) return
    const form=new FormData(e.currentTarget)
    if (create && form.get('password')!==form.get('confirm')) {setError('两次输入的密码不一致');return}
    setError('')
    setBusy(true)
    submitting.current = true
    request.current++
    const remember = create || form.has('remember')
    try {
      const {user} = await api<{user:User}>(setup?'setup':signup?'register':'login',{
        key:setup?setupKey:undefined, name:form.get('name'), password:form.get('password'),
        remember, code:invite?code:undefined
      })
      if (!user?.id) throw Error('无法确认登录结果，请重试')
      notifySessionChange()
      onLogin(user.id, remember)
    } catch(e) {
      submitting.current = false
      setError((e as Error).message)
      setBusy(false)
      void refresh().catch(onUnavailable)
    }
  }
  if (setup && !setupKey) return <section className="ac ac-login"><div className="ac-body">
    <Brand/><div className="ac-form"><h1>等待管理员初始化</h1>
      <p>请管理员打开本机的初始化快捷方式。若刚确认访问测试域名，请再打开一次快捷方式。</p>
      <button className="ac-primary" onClick={()=>location.reload()}>已完成，重新加载</button>
    </div>
  </div></section>
  return <section className="ac ac-login">
    <div className={'ac-body'+(create?' ac-register':'')}>
      {!create ? <Brand/> : <div className="ac-intro">
        {signup && <button type="button" disabled={busy} aria-label="返回登录" onClick={change}><Icon name="back"/></button>}
      </div>}
      <form key={create?'new':'login'} className="ac-form" onSubmit={submit}>
        <h1>{setup?'创建超级管理员':signup?'创建账号':'欢迎回来'}</h1>
        <p>{setup?'仅首次设置。请妥善保存用户名和密码。':signup?invite?'凭邀请码加入读书':'无需邀请码，注册后即可阅读':'登录后，继续上次的阅读。'}</p>
        {invite && <div className="ac-field">
          <label htmlFor="ac-code">邀请码</label>
          <div className="ac-box"><Icon name="ticket"/>
            <input id="ac-code" name="code" required autoComplete="off" placeholder="请输入邀请码" maxLength={50} value={code} onChange={e=>setCode(e.target.value)}/>
            <button type="button" onClick={async()=>{
              try {setCode((await navigator.clipboard.readText()).trim().slice(0,50));setError('')}
              catch {setError('请长按输入框粘贴邀请码')}
            }}>粘贴</button>
          </div>
        </div>}
        <div className="ac-field">
          <label htmlFor="ac-name">用户名</label>
          <div className="ac-box"><Icon name="mine"/>
            <input id="ac-name" name="name" autoCapitalize="none" autoCorrect="off" required maxLength={24} minLength={2}
              placeholder={create?'设置用户名':'请输入用户名'} autoComplete="username"/>
          </div>
        </div>
        <PasswordField name="password" label="密码" fresh={create}/>
        {create?<PasswordField name="confirm" label="确认密码" fresh/>:
          <label className="ac-remember"><input type="checkbox" name="remember" defaultChecked/>下次自动登录</label>}
        {error && <div className="ac-error" role="alert">{error}</div>}
        <button type="submit" className="ac-primary" disabled={busy}>{busy?'请稍候…':setup?'创建并登录':signup?'注册并登录':'登录'}</button>
        {!setup && mode && (mode==='closed'?<p className="ac-tip">暂未开放新用户注册</p>:
          <div className="ac-switch">{signup?'已有账号？':'还没有账号？'}
            <button disabled={busy} type="button" onClick={change}>{signup?'去登录':mode==='invite'?'使用邀请码注册':'立即注册'}<Icon name="right"/></button>
          </div>)}
      </form>
      {!setup && !signup && <div className="ac-bottom"><Icon name="shelf"/>书架和阅读记录按账号分开保存</div>}
      {invite && <div className="ac-bottom">没有邀请码？请联系管理员获取。</div>}
    </div>
  </section>
}
