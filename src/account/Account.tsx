import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Icon } from '../components/Icon'
import { api, current, modes, restart, roleNames, type Mode, type User } from './client'
import { PasswordField } from './Login'

type Overview = {mode:Mode;users:number;codes:number}
type Invite = {id:string;label:string;capacity:number;used:number;expires:number;days:number;revoked:number}
type Device = {id:string;device:string;created:number;expires:number;current:boolean}
type Entry = {id:number|string;actor:string;what:string;target:string;at:number}
const time = (n:number) => new Date(n).toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const until = (u:User) => u.until ? time(u.until)+' 到期' : '不限期'
const valid = (i:Invite) => !i.revoked && i.used<i.capacity && i.expires>Date.now()

function useTask() {
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [message,setMessage]=useState('')
  async function run(job:()=>Promise<void>,success='') {
    if (busy) return
    setBusy(true); setError(''); setMessage('')
    try { await job(); setMessage(success) }
    catch(e) {setError((e as Error).message)}
    finally {setBusy(false)}
  }
  const status=error?<div role="alert" className="ac-error">{error}</div>:message?<div role="status" className="ac-success">{message}</div>:null
  return {busy,run,status,clear:()=>{setMessage('');setError('')}}
}

function Load<T>({action,children,id}:{action:string;id?:string;children:(data:T,refresh:()=>void)=>ReactNode}) {
  const [data,setData]=useState<T>()
  const [error,setError]=useState('')
  const [version,setVersion]=useState(0)
  const refresh=()=>setVersion(v=>v+1)
  useEffect(()=>{
    let active=true
    setError('')
    api<T>(action,{id}).then(result=>{if(active)setData(result)}).catch(e=>{if(active)setError(e.message)})
    return ()=>{active=false}
  },[action,id,version])
  if (error) return <><div className="ac-error" role="alert">{error}</div><button className="ac-link" onClick={refresh}>重试</button></>
  return data ? <>{children(data,refresh)}</> : <p role="status">正在加载…</p>
}

function Page({title,back,children}:{title:string;back:string;children:ReactNode}) {
  const nav=useNavigate()
  useEffect(()=>{window.scrollTo(0,0)},[title])
  return <section className="ac ac-page"><div className="ac-body">
    <div className="ac-bar"><button aria-label="返回" onClick={()=>nav(back,{replace:true})}><Icon name="back"/></button>
      <h1>{title}</h1>
    </div>
    {children}
  </div></section>
}

function OverviewPage({data}:{data:Overview}) {
  const [mode,setMode]=useState<Mode>(data.mode)
  const nav=useNavigate()
  const task=useTask()
  const options = [
    ['invite','ticket','新用户需要有效邀请码'],
    ['open','globe','任何人都可以直接注册'],
    ['closed','lock','暂停新账号注册，已有账号可登录']
  ] as const
  return <>
    <h2>注册方式</h2>
    {options.map(([value,icon,label])=><button key={value} className="ac-mode" aria-pressed={mode===value} disabled={task.busy} onClick={()=>{setMode(value);task.clear()}}>
      <span><Icon name={icon}/></span>
      <div><b>{modes[value]}</b><p>{label}</p></div>
      <i>{mode===value && <Icon name="check"/>}</i>
    </button>)}
    <h2>管理工具</h2>
    <div className="ac-card">
      <button className="ac-row" onClick={()=>nav('/account/invites')}><Icon name="ticket"/>邀请码管理<small>{data.codes} 个可用</small><Icon name="right"/></button>
      <button className="ac-row" onClick={()=>nav('/account/users')}><Icon name="mine"/>用户管理<small>{data.users} 人</small><Icon name="right"/></button>
      {current.role==='owner' && <button className="ac-row" onClick={()=>nav('/account/audit')}><Icon name="clock"/>操作日志<small>最近 200 条</small><Icon name="right"/></button>}
    </div>
    <p>保存后对新注册生效，已有账号仍可登录。</p>
    <div className="ac-foot">
      {task.status}
      <button className="ac-primary" disabled={task.busy} onClick={()=>task.run(async()=>{
        await api('mode',{mode})
      },'已保存，当前为'+modes[mode])}>保存设置</button>
    </div>
  </>
}

function Invites({items,refresh}:{items:Invite[];refresh:()=>void}) {
  const [tab,setTab]=useState(0)
  const task=useTask()
  const nav=useNavigate()
  const live=items.filter(valid)
  const list=tab===0?items:tab===1?live:items.filter(i=>!valid(i))
  return <>
    <div className="ac-filter">{['全部 '+items.length,'可使用 '+live.length,'已失效 '+(items.length-live.length)].map((t,i)=>
      <button key={i} aria-pressed={tab===i} onClick={()=>setTab(i)}>{t}</button>)}</div>
    {task.status}
    {!list.length && <p className="ac-tip">这里还没有邀请码</p>}
    {list.map(i=><div className="ac-card ac-detail" key={i.id}>
      <div className="ac-line"><code>{i.label}</code><span className="ac-pill">{i.revoked?'已停用':i.used>=i.capacity?'已用完':valid(i)?'可使用':'已过期'}</span></div>
      <p>已使用 {i.used} / {i.capacity} 次 · {time(i.expires)} 到期</p>
      <div className="ac-line"><small>账号{i.days?'可用 '+i.days+' 天':'不限期'}</small>
        {valid(i) && <button className="ac-danger" disabled={task.busy} onClick={()=>{
          if (confirm('停用 '+i.label+'？已注册账号不受影响。')) void task.run(async()=>{await api('revoke',{id:i.id});refresh()})
        }}>停用</button>}
      </div>
    </div>)}
    <div className="ac-foot"><button className="ac-primary" onClick={()=>nav('/account/generate')}><Icon name="plus"/>生成邀请码</button></div>
  </>
}

function Days({label,name,choices}:{label:string;name:string;choices:number[]}) {
  const [selected,setSelected]=useState(choices[0])
  return <>
    <h2>{label}</h2>
    <div className="ac-options">
      {[...choices].sort((a,b)=>a-b).concat(-1).map(n=><button key={n} type="button" aria-pressed={selected===n} onClick={()=>setSelected(n)}>
        {n===-1?'自定义':n===0?'不限期':n+' 天'}
      </button>)}
    </div>
    {selected===-1?<input className="ac-input" aria-label={label+'天数'} name={name} type="number" inputMode="numeric" min={1} max={3650} required placeholder="请输入 1 至 3650 天"/>:
      <input type="hidden" name={name} value={selected}/>}
  </>
}

function Count({label,name,max}:{label:string;name:string;max:number}) {
  const [n,setN]=useState(1)
  return <div className="ac-row">{label}
    <div className="ac-count">
      <button type="button" aria-label={'减少'+label} onClick={()=>setN(n-1)} disabled={n<=1}>−</button>
      <input name={name} readOnly value={n} aria-label={label}/>
      <button type="button" aria-label={'增加'+label} onClick={()=>setN(n+1)} disabled={n>=max}>+</button>
    </div>
  </div>
}

function Generate() {
  const task=useTask()
  const [codes,setCodes]=useState<string[]>([])
  const nav=useNavigate()
  function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data=new FormData(e.currentTarget)
    void task.run(async()=>{
      const result=await api<{codes:string[]}>('generate',Object.fromEntries(Array.from(data,([k,v])=>[k,Number(v)])))
      setCodes(result.codes)
    })
  }
  if (codes.length) return <>
    <h2>已生成 {codes.length} 个邀请码</h2>
    <p>完整邀请码仅显示一次，请在离开前复制保存。</p>
    <div className="ac-card ac-codes">{codes.map(c=><code key={c}>{c}</code>)}</div>
    {task.status}
    <button className="ac-primary" disabled={task.busy} onClick={()=>task.run(async()=>{
      try {await navigator.clipboard.writeText(codes.join('\n'))}
      catch {throw Error('请长按邀请码手动复制')}
    },'已复制')}>复制全部邀请码</button>
    <button className="ac-link" onClick={()=>nav('/account/invites',{replace:true})}>完成</button>
  </>
  return <form className="ac-grow" onSubmit={submit}>
    <div className="ac-art"><strong>邀请新读者</strong><p>生成后可复制给对方</p></div>
    <div className="ac-card"><Count label="生成数量" name="count" max={50}/><Count label="每码可用次数" name="uses" max={100}/></div>
    <Days label="邀请码有效期" name="ttl" choices={[7,1,30]}/>
    <Days label="注册后的账号使用期限" name="days" choices={[0,30,90]}/>
    <p>邀请码过期不影响已注册账号。账号期限从注册时算起。</p>
    <div className="ac-foot">{task.status}<button type="submit" className="ac-primary" disabled={task.busy}>确认生成</button></div>
  </form>
}

function Devices({id}:{id:string}) {
  const task=useTask()
  return <>
    <h2>登录设备</h2>
    {task.status}
    <Load<{devices:Device[]}> action="devices" id={id}>{({devices},refresh)=>
      <div className="ac-card">
        {!devices.length && <p>暂无登录设备</p>}
        {devices.map(d=><div className="ac-line" key={d.id}>
          <div><b>{d.device}</b><p>{time(d.created)} 登录</p></div>
          {d.current?<span className="ac-pill">当前设备</span>:<button className="ac-danger" disabled={task.busy} onClick={()=>{
            if (confirm('移除此设备的登录状态？')) void task.run(async()=>{await api('disconnect',{id,device:d.id});refresh()})
          }}>移除</button>}
        </div>)}
      </div>
    }</Load>
    <p>最多保留 2 个登录会话。再次登录会让最早的会话退出。</p>
  </>
}

function UserEditor({u,refresh}:{u:User;refresh:()=>void}) {
  const task=useTask()
  const action=(kind:string,params:object,text:string)=>{
    if (!confirm('确认'+text+'？')) return
    void task.run(async()=>{await api(kind,{id:u.id,...params});refresh()},'已更新')
  }
  return <div className="ac-editor">
    <div className="ac-line">
      <button className={u.disabled?'':'ac-danger'} disabled={task.busy} onClick={()=>action('access',{disabled:!u.disabled},(u.disabled?'启用':'停用')+u.name)}>{u.disabled?'启用账号':'停用账号'}</button>
      {current.role==='owner' && <button disabled={task.busy} onClick={()=>action('role',{role:u.role==='admin'?'user':'admin'},
        u.role==='admin'?'撤销 '+u.name+' 的管理员权限并退出其登录':'将 '+u.name+' 设为管理员并退出其登录')}>{u.role==='admin'?'撤销管理员权限':'设为管理员'}</button>}
    </div>
    <form onSubmit={e=>{
      e.preventDefault()
      const days=Number(new FormData(e.currentTarget).get('days'))
      action('expiry',{days},'将 '+u.name+' 的账号期限改为'+(days?'从现在起 '+days+' 天':'不限期'))
    }}>
      <Days name="days" label="重设账号期限" choices={[0,30,90]}/>
      <button className="ac-link" type="submit" disabled={task.busy}>保存期限</button>
    </form>
    {task.status}
    <Devices id={u.id}/>
  </div>
}

function Users({items,refresh}:{items:User[];refresh:()=>void}) {
  const [query,setQuery]=useState('')
  const [expanded,setExpanded]=useState('')
  const list=items.filter(u=>u.name.toLowerCase().includes(query.toLowerCase().trim()))
  return <>
    <input className="ac-input" type="search" placeholder="搜索用户名" aria-label="搜索用户名" value={query} onChange={e=>setQuery(e.target.value)}/>
    {!list.length && <p>没有符合条件的账号</p>}
    {list.map(u=>{
      const editable = u.role==='user' || (current.role==='owner' && u.role==='admin')
      return <div className="ac-card ac-detail" key={u.id}>
        <div className="ac-line"><b>{u.name}</b><span className="ac-pill">{roleNames[u.role]}</span></div>
        <div className="ac-line"><small>{u.disabled?'已停用':u.until && u.until<=Date.now()?'已到期':until(u)}</small>
          {editable && <button aria-expanded={expanded===u.id} onClick={()=>setExpanded(expanded===u.id?'':u.id)}>{expanded===u.id?'收起':'管理'}</button>}
        </div>
        {editable && expanded===u.id && <UserEditor u={u} refresh={refresh}/>}
      </div>
    })}
  </>
}

function Security() {
  const task=useTask()
  return <>
    <div className="ac-card ac-detail">
      <div className="ac-line"><b>{current.name}</b><span className="ac-pill">{roleNames[current.role]}</span></div>
      <p>账号期限 · {until(current)}</p>
    </div>
    <Devices id={current.id}/>
    <h2>修改密码</h2>
    <form onSubmit={e=>{
      e.preventDefault()
      const form=new FormData(e.currentTarget)
      void task.run(async()=>{
        if(form.get('password')!==form.get('confirm'))throw Error('两次输入的密码不一致')
        if(!confirm('修改后所有设备都需要重新登录，确认修改？')) return
        await api('password',{previous:form.get('previous'),password:form.get('password')})
        restart(true)
      })
    }}>
      <PasswordField label="当前密码" name="previous"/>
      <PasswordField label="新密码" name="password" fresh/>
      <PasswordField label="确认新密码" name="confirm" fresh/>
      {task.status}
      <button className="ac-primary" disabled={task.busy}>保存新密码</button>
    </form>
    <button className="ac-link ac-danger" disabled={task.busy} onClick={()=>{
      if(confirm('退出当前账号？本机阅读数据将保留。'))void task.run(async()=>{await api('logout',{});restart(true)})
    }}>退出登录</button>
  </>
}

export default function Account() {
  const {section}=useParams()
  if(section==='security') return <Page title="账号与安全" back="/mine"><Security/></Page>
  if(current.role==='user')return <Navigate to="/mine" replace/>
  const home='/account/admin'
  switch(section) {
    case 'admin': return <Page title="注册管理" back="/mine"><Load<Overview> action="overview">{data=><OverviewPage data={data}/>}</Load></Page>
    case 'invites': return <Page title="邀请码管理" back={home}><Load<{items:Invite[]}> action="invites">{({items},refresh)=><Invites items={items} refresh={refresh}/>}</Load></Page>
    case 'generate': return <Page title="生成邀请码" back="/account/invites"><Generate/></Page>
    case 'users': return <Page title="用户管理" back={home}><Load<{items:User[]}> action="users">{({items},refresh)=><Users items={items} refresh={refresh}/>}</Load></Page>
    case 'audit': if (current.role==='owner') return <Page title="操作日志" back={home}>
      <Load<{items:Entry[]}> action="audit">{({items})=><div className="ac-card">{items.map(e=>
        <div key={e.id} className="ac-entry"><b>{e.what}</b> {e.target}<p>{e.actor} · {time(e.at)}</p></div>
      )}</div>}</Load>
    </Page>
  }
  return <Navigate to="/mine" replace/>
}
