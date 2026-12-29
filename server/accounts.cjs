// Standalone reader identity service. Only a trusted local reverse proxy may expose it via HTTPS.
const { DatabaseSync } = require('node:sqlite')
const { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } = require('node:crypto')
const { promisify } = require('node:util')

const DAY = 86400000
const digest = s => createHash('sha256').update(s).digest('hex')
const secret = () => randomBytes(32).toString('base64url')
const hashPassword = (pw, salt) => promisify(scrypt)(pw, salt, 64, { N: 32768, r: 8, p: 2, maxmem: 64 * 1024 ** 2 })
const reject = (status, message) => { throw Object.assign(new Error(message), { status }) }
const check = (v, message = '参数有误') => { if (!v) reject(400, message) }
const number = (value, min, max) => {
  check(Number.isInteger(value) && value >= min && value <= max)
  return value
}
const nameOf = value => {
  check(typeof value === 'string' && /^[a-zA-Z0-9_\u4e00-\u9fff]{2,24}$/.test(value.trim()), '用户名限 2 至 24 位中文、字母、数字或下划线')
  return value.trim()
}
const password = value => {
  check(typeof value === 'string' && value.length >= 8 && value.length <= 128 && value.trim(), '密码需为 8 至 128 个字符，不能全为空格')
  return value
}
const codeOf = s => String(s || '').replace(/[\s-]/g, '').toUpperCase()
const isLive = u => u && !u.disabled && (!u.until || u.until > Date.now())
const summary = u => ({ id:u.id, name:u.name, role:u.role, until:u.until, disabled:!!u.disabled })
function openService(file, setupKey) {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;')
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY, mode TEXT NOT NULL);
    INSERT OR IGNORE INTO settings VALUES(1,'invite');
    CREATE TABLE IF NOT EXISTS users(
      id TEXT PRIMARY KEY, name TEXT UNIQUE COLLATE NOCASE, salt TEXT NOT NULL, pw BLOB NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user','admin','owner')), until INTEGER, disabled INTEGER DEFAULT 0,
      created INTEGER,invite TEXT REFERENCES invites(id));
    CREATE UNIQUE INDEX IF NOT EXISTS singleton_owner ON users(role) WHERE role='owner';
    CREATE TABLE IF NOT EXISTS sessions(
      id TEXT PRIMARY KEY,token TEXT UNIQUE,owner TEXT REFERENCES users(id),device TEXT,created INTEGER,expires INTEGER);
    CREATE INDEX IF NOT EXISTS by_owner ON sessions(owner);
    CREATE TABLE IF NOT EXISTS invites(
      id TEXT PRIMARY KEY,hash TEXT UNIQUE,label TEXT,capacity INTEGER,used INTEGER DEFAULT 0,
      expires INTEGER,days INTEGER,revoked INTEGER DEFAULT 0,creator TEXT REFERENCES users(id),created INTEGER);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,actor TEXT,what TEXT,target TEXT,at INTEGER);
  `)
  const one = (sql, ...args) => db.prepare(sql).get(...args)
  const all = (sql, ...args) => db.prepare(sql).all(...args)
  const run = (sql, ...args) => db.prepare(sql).run(...args)
  function atomic(fn) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const result = fn()
      db.exec('COMMIT')
      return result
    } catch (e) { db.exec('ROLLBACK'); throw e }
  }
  const initialized = () => !!one('SELECT 1 FROM users LIMIT 1')
  const mode = () => one('SELECT mode FROM settings WHERE id=1').mode
  const audit = (actor, what, target='') => run('INSERT INTO audit(actor,what,target,at) VALUES(?,?,?,?)', actor.name, what, target, Date.now())
  const user = id => one('SELECT * FROM users WHERE id=?', id)
  function session(sid) {
    const row = one('SELECT u.*,s.id AS device FROM sessions s JOIN users u ON u.id=s.owner WHERE token=? AND expires>?', sid, Date.now())
    return isLive(row) ? row : null
  }
  function authorize(sid, expected) {
    const u = session(sid)
    if (!u) reject(401, '登录已失效，请重新登录')
    if (expected !== u.id) reject(409, '账号已切换，请刷新页面')
    return u
  }
  function login(u, ctx) {
    const token = secret(), now = Date.now()
    const lifetime = (ctx.body.remember === true ? 30 : 1) * DAY
    run('DELETE FROM sessions WHERE token=? OR expires<=?',ctx.sid,now)
    run('DELETE FROM sessions WHERE id IN (SELECT id FROM sessions WHERE owner=? ORDER BY created DESC,rowid DESC LIMIT -1 OFFSET 1)',u.id)
    run('INSERT INTO sessions VALUES(?,?,?,?,?,?)',randomUUID(),digest(token),u.id,ctx.device,now,now+lifetime)
    ctx.cookie(token, ctx.body.remember === true ? lifetime / 1000 : null)
    return { user:summary(u), mode:mode() }
  }
  function registration(action, b) {
    if (action==='setup') {
      if (initialized() || !setupKey || typeof b.key!=='string' || !timingSafeEqual(Buffer.from(digest(b.key)),Buffer.from(digest(setupKey))))
        reject(403, '初始化链接无效，请在服务器本机重新打开')
      return null
    }
    if (!initialized() || mode()==='closed') reject(403,'暂未开放新用户注册')
    if (mode()==='open') return null
    const invite=one('SELECT * FROM invites WHERE hash=?',digest(codeOf(b.code)))
    if (!invite || invite.revoked || invite.used>=invite.capacity || invite.expires<=Date.now())
      reject(400,'邀请码无效、已用完或已过期')
    return invite
  }
  async function create(action,ctx) {
    const b=ctx.body, name=nameOf(b.name), pw=password(b.password)
    registration(action,b)
    const salt=secret(), hash=await hashPassword(pw,salt)
    return atomic(()=>{
      // The mode, code and first administrator are rechecked together after asynchronous hashing.
      const invite=registration(action,b)
      if (one('SELECT 1 FROM users WHERE name=?',name)) reject(409,'用户名已被使用')
      const id=randomUUID(), role=action==='setup'?'owner':'user'
      const until=invite?.days ? Date.now()+invite.days*DAY : null
      run('INSERT INTO users(id,name,salt,pw,role,until,created,invite) VALUES(?,?,?,?,?,?,?,?)',
        id,name,salt,hash,role,until,Date.now(),invite?.id ?? null)
      if (invite) run('UPDATE invites SET used=used+1 WHERE id=?',invite.id)
      const u=user(id)
      audit(u,role==='owner'?'初始化超级管理员':'注册',invite?.label || '')
      return login(u,ctx)
    })
  }
  async function verify(u,pw) {
    const candidate=await hashPassword(password(pw),u?.salt || 'reader-check')
    if (!u || !timingSafeEqual(candidate,u.pw)) reject(400,'用户名或密码不正确')
    const current=user(u.id)
    if (current.salt !== u.salt) reject(409,'密码已更改，请重试')
    if (!isLive(current)) reject(403,current.disabled?'账号已停用，请联系管理员':'账号已到期，请联系管理员')
    return current
  }
  function manage(u,b,ctx) {
    const action=ctx.action
    if (action==='devices' || action==='disconnect') {
      const other=b.id!==u.id
      const target=other ? manageable(u,b.id) : u
      if (action==='devices') return {devices:all('SELECT id,device,created,expires FROM sessions WHERE owner=? AND expires>? ORDER BY created DESC',target.id,Date.now()).map(d=>({...d,current:d.id===u.device}))}
      check(typeof b.device==='string' && b.device!==u.device,'请通过退出登录移除当前设备')
      check(run('DELETE FROM sessions WHERE id=? AND owner=?',b.device,target.id).changes,'设备已退出')
      audit(u,'移除设备',target.name)
      return {}
    }
    if (u.role==='user') reject(403,'无管理权限')
    switch(action) {
      case 'overview':
        return {mode:mode(),users:one('SELECT count(*) AS n FROM users').n,
          codes:one('SELECT count(*) AS n FROM invites WHERE revoked=0 AND used<capacity AND expires>?',Date.now()).n}
      case 'mode':
        check(['invite','open','closed'].includes(b.mode))
        run('UPDATE settings SET mode=? WHERE id=1',b.mode)
        audit(u,'切换注册方式',({open:'开放注册',closed:'关闭注册',invite:'邀请注册'})[b.mode])
        return {}
      case 'generate': {
        const count=number(b.count,1,50), uses=number(b.uses,1,100), days=number(b.days,0,3650), ttl=number(b.ttl,1,3650)
        const codes=[]
        for (let i=0;i<count;i++) {
          const raw=randomBytes(12).toString('hex').toUpperCase()
          const label=raw.slice(0,4)+'-••••-'+raw.slice(-4)
          run('INSERT INTO invites(id,hash,label,capacity,expires,days,creator,created) VALUES(?,?,?,?,?,?,?,?)',
            randomUUID(),digest(raw),label,uses,Date.now()+ttl*DAY,days,u.id,Date.now())
          codes.push(raw.match(/.{4}/g).join('-'))
        }
        audit(u,'生成邀请码',count+' 个，每码 '+uses+' 次，'+ttl+' 天内有效，账号 '+(days?days+' 天':'不限期'))
        return {codes}
      }
      case 'invites':
        return {items:all('SELECT id,label,capacity,used,expires,days,revoked FROM invites ORDER BY created DESC,rowid DESC')}
      case 'revoke': {
        check(typeof b.id==='string')
        const invite=one('SELECT * FROM invites WHERE id=?',b.id)
        check(invite && !invite.revoked,'邀请码不存在或已停用')
        run('UPDATE invites SET revoked=1 WHERE id=?',b.id)
        audit(u,'停用邀请码',invite.label)
        return {}
      }
      case 'users':
        return {items:all('SELECT id,name,role,until,disabled FROM users ORDER BY created DESC').map(summary)}
      case 'role':
      case 'access':
      case 'expiry': {
        const target=manageable(u,b.id)
        if (action==='role') {
          if (u.role!=='owner') reject(403,'仅超级管理员可授权')
          check(['admin','user'].includes(b.role) && b.role!==target.role)
          check(b.role!=='admin' || isLive(target),'请先启用账号并检查有效期')
          run('UPDATE users SET role=? WHERE id=?',b.role,target.id)
          audit(u,b.role==='admin'?'授予管理员权限':'撤销管理员权限',target.name)
        } else if (action==='access') {
          check(typeof b.disabled==='boolean')
          run('UPDATE users SET disabled=? WHERE id=?',Number(b.disabled),target.id)
          audit(u,b.disabled?'停用账号':'启用账号',target.name)
        } else {
          if (!isLive(target)) run('DELETE FROM sessions WHERE owner=?',target.id)
          const days=number(b.days,0,3650)
          run('UPDATE users SET until=? WHERE id=?',days ? Date.now()+DAY*days : null,target.id)
          audit(u,'设置账号期限',target.name+' · '+(days?days+' 天':'不限期'))
          return {}
        }
        run('DELETE FROM sessions WHERE owner=?',target.id)
        return {}
      }
      case 'audit':
        if (u.role!=='owner') reject(403,'仅超级管理员可查看日志')
        return {items:all('SELECT * FROM audit ORDER BY id DESC LIMIT 200')}
      default: reject(404,'未知操作')
    }
  }
  function manageable(u,id) {
    check(typeof id==='string')
    const target=user(id)
    if (!target || u.role==='user' || target.role==='owner' || (u.role==='admin' && target.role!=='user'))
      reject(403,'无权管理该账号')
    return target
  }
  async function handle(ctx) {
    const {action,body:b,sid,expected}=ctx
    if (action==='session') {
      const u=session(sid)
      return {setup:!initialized(),mode:mode(),user:u ? summary(u) : null}
    }
    if (action==='setup' || action==='register') return create(action,ctx)
    if (action==='login') {
      const u=await verify(one('SELECT * FROM users WHERE name=?',nameOf(b.name)),b.password)
      return atomic(()=>login(u,ctx))
    }
    const u=authorize(sid,expected)
    if (action==='logout') {
      run('DELETE FROM sessions WHERE token=?',sid)
      ctx.cookie('',0)
      return {}
    }
    if (action==='password') {
      await verify(u,b.previous)
      const salt=secret(), hash=await hashPassword(password(b.password),salt)
      return atomic(()=>{
        const current=authorize(sid,expected)
        check(current.salt===u.salt,'密码已更改')
        run('UPDATE users SET pw=?,salt=? WHERE id=?',hash,salt,u.id)
        run('DELETE FROM sessions WHERE owner=?',u.id)
        ctx.cookie('',0)
        audit(u,'修改密码')
        return {}
      })
    }
    return atomic(()=>manage(authorize(sid,expected),b,ctx))
  }
  return { handle, initialized, close:()=>db.close() }
}
module.exports={openService,secret,digest,reject}
