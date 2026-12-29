const { openService, secret, digest, reject } = require('./accounts.cjs')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const types = {'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml','.woff2':'font/woff2','.wasm':'application/wasm'}

async function readBody(req) {
  let size=0
  const chunks=[]
  for await (const data of req) {
    size+=data.length
    if (size>8192) reject(413,'请求过大')
    chunks.push(data)
  }
  try {
    const b=JSON.parse(Buffer.concat(chunks).toString())
    if (b && typeof b==='object' && !Array.isArray(b)) return b
  } catch {}
  reject(400,'请求格式有误')
}

function createServer({file=':memory:',dist=path.resolve(__dirname,'../dist'),setupKey,origin='',onSetup}={}) {
  if (origin && (!origin.startsWith('https://') || new URL(origin).origin!==origin)) throw Error('请设置 HTTPS 来源，不含路径或末尾斜杠')
  const service=openService(file,setupKey)
  const attempts=new Map()
  let pending=0
  const cookiePath=origin?'/':'/api/accounts/'
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('X-Frame-Options','DENY')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Content-Type','application/json; charset=utf-8')
    const local='http://127.0.0.1:'+server.address().port
    const base=origin || local
    const cookie=origin?'__Host-reader':'reader_session_'+server.address().port
    try {
      if (req.headers.host!==new URL(base).host) reject(403,'来源不匹配')
      const url=new URL(req.url,base)
      const match=url.pathname.match(/^\/api\/accounts\/([a-z]+)$/)
      if (!match) {
        if (req.method!=='GET' || !/^\/(?:(?:assets|fonts)\/[\w.-]+|(?:index\.html|icon-\d+\.png|favicon\.png))?$/.test(url.pathname))
          reject(404,'未找到页面')
        const target=path.join(dist,url.pathname==='/'?'index.html':url.pathname)
        const type=types[path.extname(target)]
        if (!type || !fs.existsSync(target)) reject(404,'请先构建读书客户端')
        res.setHeader('Content-Type',type)
        fs.createReadStream(target).on('error',()=>res.destroy()).pipe(res)
        return
      }
      const action=match[1]
      if ((req.headers.origin && req.headers.origin!==base) || req.headers['x-reader']!=='1')
        reject(403,'请通过读书客户端操作')
      if (action==='session' ? req.method!=='GET' : req.method!=='POST' || !/^application\/json\b/i.test(req.headers['content-type']||''))
        reject(405,'请求类型有误')
      const body=action==='session'?{}:await readBody(req)
      const sensitive=['login','setup','register','password'].includes(action)
      if (sensitive) {
        // In HTTPS mode the local proxy must overwrite X-Real-IP, never append a client value.
        const ip=origin ? req.headers['x-real-ip'] || 'proxy' : req.socket.remoteAddress
        const now=Date.now()
        for (const [k,v] of attempts) if (v.until<=now) attempts.delete(k)
        const bucket=attempts.get(ip)||{count:0,until:now+60000}
        attempts.set(ip,bucket)
        if (++bucket.count>30 || pending>=4) reject(429,'操作过于频繁，请稍后再试')
      }
      const value=(req.headers.cookie||'').split(/;\s*/).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1)
      const ua=req.headers['user-agent']||''
      const device=/android/i.test(ua)?'Android':/iPhone|iPad/i.test(ua)?'iOS':/Windows/i.test(ua)?'Windows':/Macintosh/i.test(ua)?'Mac':'浏览器'
      if (sensitive) pending++
      try {
        const data=await service.handle({
          action,body,sid:digest(value||''),expected:req.headers['x-reader-account'],device,
          cookie:(token,ttl)=>res.setHeader('Set-Cookie',cookie+'='+token+'; Path='+cookiePath+'; HttpOnly; SameSite=Strict'+(origin?'; Secure':'')+(ttl===null?'':'; Max-Age='+ttl))
        })
        if (action==='setup') onSetup?.()
        res.end(JSON.stringify(data))
      } finally { if (sensitive) pending-- }
    } catch (e) {
      res.statusCode=e.status || 500
      if (!e.status) console.error('Reader service error',e.code || e.name)
      res.end(JSON.stringify({error:e.status ? e.message : '账号服务暂时不可用'}))
    }
  })
  server.on('close',service.close)
  return { server,initialized:service.initialized }
}

if (require.main===module) {
  const dir=path.resolve(process.env.READER_DATA || path.join(__dirname,'../.reader-data'))
  fs.mkdirSync(dir,{recursive:true,mode:0o700})
  const link=path.join(dir,'initialize.url')
  const setupKey=secret()
  const origin=process.env.READER_ORIGIN||''
  const dropLink=()=>{try{fs.unlinkSync(link)}catch{}}
  const {server,initialized}=createServer({file:path.join(dir,'accounts.sqlite'),origin,setupKey,onSetup:dropLink})
  server.listen(Number(process.env.READER_PORT || 18765),'127.0.0.1',()=>{
    const url=origin || 'http://127.0.0.1:'+server.address().port
    dropLink()
    if (!initialized()) {
      fs.writeFileSync(link,'[InternetShortcut]\r\nURL='+url+'/#setup='+setupKey+'\r\n',{mode:0o600})
      console.log('首次使用请在本机打开初始化快捷方式', link)
    }
    console.log('读书',url)
    if (process.argv.includes('--open') && !origin && process.platform==='win32') {
      const target=initialized()?url:link
      require('node:child_process').execFile('rundll32.exe',['url.dll,FileProtocolHandler',target],{windowsHide:true},
        error=>{if(error) console.warn('请手动打开以上地址或快捷方式。')})
    }
  })
}
module.exports={createServer}
