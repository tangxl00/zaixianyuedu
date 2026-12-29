const { randomBytes, createHash, scrypt } = require('node:crypto')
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
module.exports={ digest, secret, reject, check, number, nameOf, password, hashPassword, codeOf, isLive, summary, DAY }
