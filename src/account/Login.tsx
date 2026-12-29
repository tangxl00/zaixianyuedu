import { useEffect, useState, type FormEvent } from 'react'
import { Icon } from '../components/Icon'
import { api, getSession, restart, type Session, type User } from './client'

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

export function Notice({message,loading=false}:{message:string;loading?:boolean}) {
  return <section className="ac ac-login"><div className="ac-body">
    <Brand/><div className="ac-form">
      <p role={loading?'status':'alert'}>{message}</p>
      {!loading && <button className="ac-primary" onClick={()=>location.reload()}>重新加载</button>}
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

export function Login({state,setupKey}:{state:Session;setupKey?:string}) {
  const [mode,setMode] = useState(state.mode)
  const [signup,setSignup] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [code,setCode] = useState('')
  const setup = state.setup
  const create = setup || signup
  const invite = signup && mode==='invite'
  async function refresh() {
    const next=await getSession()
    if (next.user || next.setup!==setup) return restart()
    setMode(next.mode)
    if (next.mode==='closed') setSignup(false)
    return next.mode
  }
  useEffect(()=>{
    const sync=()=>{if (!document.hidden) void refresh().catch(()=>{})}
    document.addEventListener('visibilitychange',sync)
    const timer=setInterval(sync,30000)
    return ()=>{document.removeEventListener('visibilitychange',sync);clearInterval(timer)}
  },[])
  const change=async()=>{
    setError('')
    if (signup) {setSignup(false);return}
    setBusy(true)
    try { if (await refresh()!=='closed') setSignup(true) }
    catch(e) { setError((e as Error).message) }
    finally {setBusy(false)}
  }
  const submit=async(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault()
    const form=new FormData(e.currentTarget)
    if (create && form.get('password')!==form.get('confirm')) {setError('两次输入的密码不一致');return}
    setError('')
    setBusy(true)
    try {
      await api(setup?'setup':signup?'register':'login',{
        key:setup?setupKey:undefined, name:form.get('name'), password:form.get('password'),
        remember:create || form.has('remember'), code:invite?code:undefined
      })
      restart(true)
    } catch(e) {
      setError((e as Error).message)
      setBusy(false)
      void refresh().catch(()=>{})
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
        {!setup && (mode==='closed'?<p className="ac-tip">暂未开放新用户注册</p>:
          <div className="ac-switch">{signup?'已有账号？':'还没有账号？'}
            <button disabled={busy} type="button" onClick={change}>{signup?'去登录':mode==='invite'?'使用邀请码注册':'立即注册'}<Icon name="right"/></button>
          </div>)}
      </form>
      {!setup && !signup && <div className="ac-bottom"><Icon name="shelf"/>书架和阅读记录按账号分开保存</div>}
      {invite && <div className="ac-bottom">没有邀请码？请联系管理员获取。</div>}
    </div>
  </section>
}
