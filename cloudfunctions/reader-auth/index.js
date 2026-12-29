const cloud = require('@cloudbase/node-sdk')
const db = cloud.init({env:cloud.SYMBOL_CURRENT_ENV,throwOnCode:true}).database()
const table = 'reader_accounts'
const {digest,reject} = require('../../server/account-rules.cjs')
const {accounts} = require('./service.cjs')
const WEB = 'https://reader-web-tingshu-d2gjera4688800c8e.webapps.tcloudbase.com'
const API = 'https://tingshu-d2gjera4688800c8e-1519991450.ap-shanghai.app.tcloudbase.com'
function response(headers,statusCode,data) {
  return {isBase64Encoded:false,statusCode,headers,body:JSON.stringify(data)}
}
const baseHeaders = {
  'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store',
  'X-Content-Type-Options':'nosniff','Vary':'Origin',
  'Access-Control-Allow-Origin':WEB,'Access-Control-Allow-Credentials':'true',
  'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers':'Content-Type, X-Reader, X-Reader-Account',
  'Access-Control-Max-Age':'600'
}

const handle = accounts(db,table)
const path = '/api/accounts/'
const cookie = '__Secure-reader_sid'
const allowed = new Set([WEB,API,'capacitor://localhost','https://localhost'])
const attempts = new Map()
function throttle(event) {
  const ip=event.requestContext?.identity?.sourceIp || event.requestContext?.sourceIp || 'gateway'
  const now=Date.now()
  for (const [k,v] of attempts) if (v.until<=now) attempts.delete(k)
  const bucket=attempts.get(ip)||{count:0,until:now+60000}
  attempts.set(ip,bucket)
  if (++bucket.count>30) reject(429,'操作过于频繁，请稍后再试')
}
exports.main = async event=>{
  const headers={...baseHeaders}
  try {
    const h=Object.fromEntries(Object.entries(event.headers||{}).map(([k,v])=>[k.toLowerCase(),v]))
    if (h.origin && !allowed.has(h.origin)) reject(403,'请从读书客户端访问')
    if (event.httpMethod==='OPTIONS') return response(headers,200,{})
    const action=/^\/api\/accounts\/([a-z]+)$/.exec(event.path)?.[1]
    if (!action || h['x-reader']!=='1') reject(403,'请从读书客户端访问')
    if (action==='session' ? event.httpMethod!=='GET' :
        event.httpMethod!=='POST' || !/^application\/json\b/i.test(h['content-type']||'')) reject(405,'请求类型有误')
    let body={}
    if (action!=='session') {
      if (typeof event.body!=='string' || event.body.length>12000) reject(413,'请求过大')
      const raw=Buffer.from(event.body,event.isBase64Encoded===true?'base64':'utf8')
      if (raw.length>8192) reject(413,'请求过大')
      try {body=JSON.parse(raw.toString())} catch {reject(400,'请求格式有误')}
      if (!body || typeof body!=='object' || Array.isArray(body)) reject(400,'请求格式有误')
    }
    if (['login','setup','register','password'].includes(action)) throttle(event)
    const value=(h.cookie||'').split(/;\s*/).find(s=>s.startsWith(cookie+'='))?.slice(cookie.length+1)||''
    const ua=h['user-agent']||''
    const device=/android/i.test(ua)?'Android':/iPhone|iPad/i.test(ua)?'iOS':/Windows/i.test(ua)?'Windows':/Macintosh/i.test(ua)?'Mac':'浏览器'
    const result=await handle({action,body,device,sid:digest(value),userId:value.split('.')[0],expected:h['x-reader-account']})
    if (result.cookie) {
      const {token,seconds}=result.cookie
      headers['Set-Cookie']=cookie+'='+token+'; Path='+path+'; HttpOnly; Secure; SameSite=Strict'+(seconds===null?'':'; Max-Age='+seconds)
    }
    return response(headers,200,result.data)
  } catch (e) {
    if (Number.isInteger(e.status) && e.status>=400 && e.status<500 && !e.code)
      return response(headers,e.status,{error:e.message})
    console.error('reader-auth',String(e.code||e.name||'unknown').slice(0,60).replace(/[^\w.-]/g,''))
    return response(headers,503,{error:'账号服务暂时不可用，请稍后重试'})
  }
}
