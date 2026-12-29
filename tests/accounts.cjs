const assert = require('node:assert/strict')
const { once } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { DatabaseSync } = require('node:sqlite')
const { createServer } = require('../server/reader.cjs')
const { secret } = require('../server/accounts.cjs')

async function run() {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'reader-check-'))
  const file=path.join(dir,'accounts.sqlite')
  const setupKey=secret()
  const {server}=createServer({file,setupKey})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const root='http://127.0.0.1:'+server.address().port
  const password=secret()
  const db=new DatabaseSync(file)
  function client() {
    let cookie='', id=''
    return async (action='session',body={},status=200) => {
      const res=await fetch(root+'/api/accounts/'+action,{
        method:action==='session'?'GET':'POST',body:action==='session'?undefined:JSON.stringify(body),
        headers:{'Content-Type':'application/json','X-Reader':'1',Origin:root,Cookie:cookie,'X-Reader-Account':id}
      })
      const json=await res.json()
      assert.ok([status].flat().includes(res.status),action+' '+res.status+' '+(json.error||''))
      if (res.headers.has('set-cookie')) {
        const c=res.headers.get('set-cookie')
        assert.match(c,/HttpOnly; SameSite=Strict/)
        cookie=c.split(';')[0]
      }
      if(json.user) id=json.user.id
      return json
    }
  }
  const owner=client(), a=client(), b=client(), c=client()
  try {
    assert.equal((await owner()).setup,true)
    await owner('setup',{name:'初始用户',password},403)
    const first=await owner('setup',{name:'书库主人',password,key:setupKey})
    assert.equal(first.user.role,'owner')
    await c('setup',{name:'另一个账号',password,key:setupKey},403)
    assert.equal((await owner('overview')).mode,'invite')
    await a('users',{},401)
    await a('register',{name:'用户甲',password},400)
    const {codes}=await owner('generate',{uses:1,count:3,days:30,ttl:7})
    const {items}=await owner('invites')
    assert.equal(items.length,3)
    assert.ok(!JSON.stringify(items).includes(codes[0]))
    const lookup = code=>items.find(t=>t.label.startsWith(code.slice(0,4)) && t.label.endsWith(code.slice(-4))).id
    await owner('revoke',{id:lookup(codes[1])})
    await c('register',{name:'用户丙',password,code:codes[1]},400)
    db.prepare('UPDATE invites SET expires=1 WHERE id=?').run(lookup(codes[2]))
    await c('register',{name:'用户丙',password,code:codes[2]},400)
    const [one,two]=await Promise.all([a('register',{name:'用户甲',password,role:'owner',code:codes[0]},[200,400]),b('register',{name:'用户乙',password,role:'admin',code:codes[0]},[200,400])])
    assert.equal([one,two].filter(x=>x.user).length,1)
    const winner=one.user?a:b
    const member=(await winner()).user
    assert.equal(member.role,'user')
    assert.ok(member.until>Date.now()+29*86400000)
    assert.equal(db.prepare('SELECT sum(used) AS n FROM invites').get().n,1)
    console.log('PASS single owner, invitation-only default, expiry, revocation, atomic last use, registration role')
    for (const action of ['users','mode','audit','invites','generate','overview','access','role']) await winner(action,{},403)
    await owner('mode',{mode:'open'})
    const reader=(await c('register',{name:'用户丙',password,role:'admin'})).user
    assert.equal(reader.role,'user')
    await owner('mode',{mode:'closed'})
    await client()('register',{name:'读者丁',password},403)
    await owner('role',{id:member.id,role:'admin'})
    assert.equal((await winner()).user,null)
    const admin=await winner('login',{name:member.name,password})
    assert.equal(admin.user.role,'admin')
    await winner('access',{id:first.user.id,disabled:true},403)
    await winner('role',{id:reader.id,role:'admin'},403)
    await winner('devices',{id:first.user.id},403)
    await winner('audit',{},403)
    await winner('access',{id:reader.id,disabled:true})
    assert.equal((await c()).user,null)
    await c('login',{name:reader.name,password},403)
    await winner('access',{id:reader.id,disabled:false})
    await winner('expiry',{id:reader.id,days:7})
    await c('login',{name:reader.name,password})
    db.prepare('UPDATE users SET until=1 WHERE id=?').run(reader.id)
    assert.equal((await c()).user,null)
    await winner('expiry',{id:reader.id,days:0})
    assert.equal((await c()).user,null)
    await owner('role',{id:member.id,role:'user'})
    assert.equal((await winner()).user,null)
    const audit=await owner('audit')
    assert.ok(audit.items.some(x=>x.what==='撤销管理员权限'))
    assert.ok(!JSON.stringify(audit).includes(password))
    console.log('PASS open/closed, owner and admin boundaries, account expiry, disabling, revocation, audit')
    const d=client(),e=client()
    for(const call of [c,d,e]) await call('login',{name:reader.name,password})
    assert.equal((await c()).user,null)
    const devices=(await e('devices',{id:reader.id})).devices
    assert.equal(devices.length,2)
    await e('disconnect',{id:reader.id,device:devices.find(item=>!item.current).id})
    assert.equal((await d()).user,null)
    const changed=secret()
    await e('password',{previous:password,password:changed})
    assert.equal((await e()).user,null)
    await e('login',{name:reader.name,password:changed})
    await e('logout')
    assert.equal((await e()).user,null)
    console.log('PASS two-session limit, remove device, password change, logout')
  } finally {
    db.close()
    server.close()
    await once(server,'close')
    fs.rmSync(dir,{recursive:true,force:true})
  }
}
run().catch(e=>{ console.error(e); process.exitCode=1 })
