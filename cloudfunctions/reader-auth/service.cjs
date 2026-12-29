const {randomBytes, randomUUID, timingSafeEqual} = require('node:crypto')
const {digest, secret, reject, check, number, nameOf, password, hashPassword, codeOf, isLive, summary, DAY} = require('../../server/account-rules.cjs')

// One collection, separate documents for identities, unique names, invitations, and log entries.
// A session is stored with its user so role changes and sign-outs invalidate it atomically.
function accounts(db, table, prefix = '') {
  const collection = db.collection(table)
  const uid = /^[0-9a-f]{32}$/
  const id = () => randomUUID().replaceAll('-', '')
  const key = (type, value) => type + digest(value).slice(0, 30)
  const loginKey = name => key('n',name.toLowerCase())
  const read = async (tx, doc) => {
    const res = await (tx || db).collection(table).doc(prefix+doc).get()
    if (res.code) throw res
    const row = Array.isArray(res.data) ? res.data[0] : res.data
    if (!row) return null
    const {_id, ...data} = row
    return data
  }
  const put = (tx, doc, data) => tx.collection(table).doc(prefix+doc).set(data)
  const conf = async tx => {
    const settings = await read(tx,'settings')
    if (!settings || (!settings.owner && !settings.setupHash)) reject(503,'账号服务尚未配置')
    return settings
  }
  async function list(kind,fields,max=Infinity) {
    const items = []
    const query = collection.where({kind:prefix+kind}).field(fields).orderBy('created','desc').orderBy('_id','desc')
    while (items.length < max) {
      const next = await query.skip(items.length).limit(100).get()
      if (next.code) throw next
      items.push(...next.data.map(({_id,...data})=>data))
      if (next.data.length<100) break
    }
    return items
  }
  const audit = (tx,u,what,target='') => {
    const at=Date.now(), log=id()
    return put(tx,'a'+log,{kind:prefix+'audit',id:log,actor:u.name,what,target,at,created:at})
  }
  async function user(tx,userId) {
    return typeof userId==='string' && uid.test(userId) ? read(tx,'u'+userId) : null
  }
  async function session(tx,ctx,required=true) {
    const u=await user(tx,ctx.userId)
    const found=u?.sessions.find(s=>s.hash===ctx.sid && s.expires>Date.now())
    if (!found || !isLive(u)) {
      if (required) reject(401,'登录已失效，请重新登录')
      return null
    }
    if (required && u.id!==ctx.expected) reject(409,'账号已切换，请刷新页面')
    return u
  }
  async function signIn(tx,u,ctx,mode) {
    const now=Date.now(), token=u.id+'.'+secret(), remember=ctx.body.remember===true
    const ttl=(remember?30:1)*DAY
    if (ctx.userId && ctx.userId!==u.id) {
      const old=await user(tx,ctx.userId)
      if (old?.sessions.some(s=>s.hash===ctx.sid)) {
        old.sessions=old.sessions.filter(s=>s.hash!==ctx.sid)
        await put(tx,'u'+old.id,old)
      }
    }
    u.sessions=[{id:id(),hash:digest(token),device:ctx.device,created:now,expires:now+ttl},
      ...u.sessions.filter(s=>s.hash!==ctx.sid && s.expires>now).slice(0,1)]
    await put(tx,'u'+u.id,u)
    return {data:{user:summary(u),mode},cookie:{token,seconds:remember?ttl/1000:null}}
  }
  function setupCheck(settings,b) {
    if (settings.owner || typeof b.key!=='string' || !settings.setupHash ||
        !timingSafeEqual(Buffer.from(digest(b.key)),Buffer.from(settings.setupHash)))
      reject(403,'初始化链接已失效，请使用管理员本机的初始化快捷方式')
  }
  async function registration(tx,settings,b,setup) {
    if (setup) { setupCheck(settings,b); return null }
    if (!settings.owner || settings.mode==='closed') reject(403,'暂未开放新用户注册')
    if (settings.mode==='open') return null
    const code=codeOf(b.code)
    const invite=await read(tx,key('i',code))
    if (!invite || invite.hash!==digest(code) || invite.revoked || invite.used>=invite.capacity || invite.expires<=Date.now())
      reject(400,'邀请码无效、已用完或已过期')
    return invite
  }
  async function create(ctx) {
    const b=ctx.body, name=nameOf(b.name), pw=password(b.password), setup=ctx.action==='setup'
    await registration(null,await conf(null),b,setup)
    const salt=secret(), record=(await hashPassword(pw,salt)).toString('hex')
    return db.runTransaction(async tx=>{
      const settings=await conf(tx)
      const invite=await registration(tx,settings,b,setup)
      if (await read(tx,loginKey(name))) reject(409,'用户名已被使用')
      const u={kind:prefix+'user',id:id(),name,salt,pw:record,role:setup?'owner':'user',
        until:invite?.days?Date.now()+invite.days*DAY:null,disabled:false,created:Date.now(),
        invite:invite?.id||null,sessions:[]}
      await put(tx,loginKey(name),{userId:u.id})
      if (setup) await put(tx,'settings',{owner:u.id,mode:'invite'})
      if (invite) await put(tx,invite.id,{...invite,used:invite.used+1,available:invite.used+1<invite.capacity})
      await audit(tx,u,setup?'初始化超级管理员':'注册',invite?.label||'')
      return signIn(tx,u,ctx,settings.mode)
    })
  }
  async function verify(u,pw) {
    const result=await hashPassword(password(pw),u?.salt||'reader-check')
    if (!u || !timingSafeEqual(result,Buffer.from(u.pw,'hex'))) reject(400,'用户名或密码不正确')
  }
  async function target(tx,u,targetId) {
    const other=await user(tx,targetId)
    if (!other || u.role==='user' || other.role==='owner' || (u.role==='admin' && other.role!=='user'))
      reject(403,'无权管理该账号')
    return other
  }
  async function manage(tx,u,ctx) {
    const {body:b,action}=ctx
    const store=other=>put(tx,'u'+other.id,other)
    if (action==='logout') {
      u.sessions=u.sessions.filter(s=>s.hash!==ctx.sid)
      await store(u)
      return {data:{},cookie:{token:'',seconds:0}}
    }
    if (action==='devices' || action==='disconnect') {
      const other=b.id===u.id?u:await target(tx,u,b.id)
      if (action==='devices') return {data:{devices:other.sessions.filter(s=>s.expires>Date.now())
        .map(({hash,...d})=>({...d,current:hash===ctx.sid}))}}
      check(other.sessions.some(s=>s.id===b.device && s.hash!==ctx.sid),'设备已退出或为当前设备')
      other.sessions=other.sessions.filter(s=>s.id!==b.device)
      await store(other)
      await audit(tx,u,'移除设备',other.name)
      return {data:{}}
    }
    if (u.role==='user') reject(403,'无管理权限')
    switch(action) {
      case 'mode': {
        check(['invite','open','closed'].includes(b.mode))
        const settings=await conf(tx)
        await put(tx,'settings',{...settings,mode:b.mode})
        await audit(tx,u,'切换注册方式',({open:'开放注册',closed:'关闭注册',invite:'邀请注册'})[b.mode])
        break
      }
      case 'generate': {
        const count=number(b.count,1,50), uses=number(b.uses,1,100), days=number(b.days,0,3650), ttl=number(b.ttl,1,3650)
        const codes=[]
        for (let i=0;i<count;i++) {
          const raw=randomBytes(12).toString('hex').toUpperCase(), doc=key('i',raw)
          await put(tx,doc,{id:doc,kind:prefix+'invite',hash:digest(raw),label:raw.slice(0,4)+'-••••-'+raw.slice(-4),
            capacity:uses,used:0,expires:Date.now()+DAY*ttl,days,creator:u.id,created:Date.now(),revoked:0,available:true})
          codes.push(raw.match(/.{4}/g).join('-'))
        }
        await audit(tx,u,'生成邀请码',count+' 个，每码 '+uses+' 次，'+ttl+' 天内有效，账号 '+(days?days+' 天':'不限期'))
        return {data:{codes}}
      }
      case 'revoke': {
        check(typeof b.id==='string' && /^i[0-9a-f]{30}$/.test(b.id))
        const invite=await read(tx,b.id)
        check(invite && !invite.revoked,'邀请码不存在或已停用')
        await put(tx,b.id,{...invite,revoked:1,available:false})
        await audit(tx,u,'停用邀请码',invite.label)
        break
      }
      case 'role':
      case 'access':
      case 'expiry': {
        const other=await target(tx,u,b.id)
        if (action!=='expiry' || !isLive(other)) other.sessions=[]
        if (action==='role') {
          if (u.role!=='owner') reject(403,'仅超级管理员可授权')
          check(['admin','user'].includes(b.role) && b.role!==other.role)
          check(b.role!=='admin' || isLive(other),'请先启用账号并检查有效期')
          other.role=b.role
          await audit(tx,u,b.role==='admin'?'授予管理员权限':'撤销管理员权限',other.name)
        } else if (action==='access') {
          check(typeof b.disabled==='boolean')
          other.disabled=b.disabled
          await audit(tx,u,b.disabled?'停用账号':'启用账号',other.name)
        } else {
          const days=number(b.days,0,3650)
          other.until=days?Date.now()+DAY*days:null
          await audit(tx,u,'设置账号期限',other.name+' · '+(days?days+' 天':'不限期'))
        }
        await store(other)
        break
      }
      default:reject(404,'未知操作')
    }
    return {data:{}}
  }
  return async ctx=>{
    const {action,body:b}=ctx
    if (action==='session') {
      const [settings,u]=await Promise.all([conf(null),session(null,ctx,false)])
      return {data:{setup:!settings.owner,user:u?summary(u):null,mode:settings.mode}}
    }
    if (action==='setup' || action==='register') return create(ctx)
    if (action==='login') {
      const ref=await read(null,loginKey(nameOf(b.name)))
      const u=await user(null,ref?.userId)
      await verify(u,b.password)
      return db.runTransaction(async tx=>{
        const current=await user(tx,u.id)
        if (current?.salt!==u.salt) reject(409,'密码已更改，请重试')
        if (!isLive(current)) reject(403,current.disabled?'账号已停用，请联系管理员':'账号已到期，请联系管理员')
        return signIn(tx,current,ctx,(await conf(tx)).mode)
      })
    }
    if (action==='password') {
      const u=await session(null,ctx)
      await verify(u,b.previous)
      const salt=secret(), pw=(await hashPassword(password(b.password),salt)).toString('hex')
      return db.runTransaction(async tx=>{
        const current=await session(tx,ctx)
        check(current.salt===u.salt,'密码已更改')
        await put(tx,'u'+u.id,{...current,salt,pw,sessions:[]})
        await audit(tx,current,'修改密码')
        return {data:{},cookie:{token:'',seconds:0}}
      })
    }
    if (['overview','users','invites','audit'].includes(action)) {
      const u=await session(null,ctx)
      if (u.role==='user' || (action==='audit' && u.role!=='owner')) reject(403,'无管理权限')
      if (action==='overview') {
        const [settings,users,codes]=await Promise.all([conf(null),collection.where({kind:prefix+'user'}).count(),
          collection.where({kind:prefix+'invite',available:true,expires:db.command.gt(Date.now())}).count()])
        return {data:{mode:settings.mode,users:users.total,codes:codes.total}}
      }
      const items=action==='users'?await list('user',{id:true,name:true,role:true,until:true,disabled:true}):
        action==='invites'?await list('invite',{id:true,label:true,capacity:true,used:true,expires:true,days:true,revoked:true}):
        await list('audit',{id:true,actor:true,what:true,target:true,at:true},200)
      return {data:{items}}
    }
    return db.runTransaction(async tx=>manage(tx,await session(tx,ctx),ctx))
  }
}
module.exports={accounts}
