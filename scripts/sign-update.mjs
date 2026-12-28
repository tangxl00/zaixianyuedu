#!/usr/bin/env node
// node scripts/sign-update.mjs <安装包目录> <标签> <发行说明.txt> <Actions运行ID> <附件目录>
// 在 APK 最终签名后执行。READER_UPDATE_PRIVATE_JWK 只在发布进程内提供，禁止写入仓库。
import { createHash, createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { createReadStream, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { verifyMobileBuild } from './verify-mobile-build.mjs'

function signingKey(publicJwk) {
  let key
  try {
    const jwk = JSON.parse(process.env.READER_UPDATE_PRIVATE_JWK)
    key = createPrivateKey({ key: jwk, format: 'jwk' })
  } catch {
    throw new Error('请通过 READER_UPDATE_PRIVATE_JWK 设置版本签名私钥')
  }
  const actual = createPublicKey(key).export({ format: 'jwk' })
  if (actual.kty !== 'EC' || actual.crv !== 'P-256' || publicJwk.d ||
      !['kty', 'crv', 'x', 'y'].every(field => actual[field] === publicJwk[field])) {
    throw new Error('版本签名密钥与内置公钥不匹配')
  }
  return key
}

async function digest(directory, name) {
  const hash = createHash('sha256')
  let size = 0
  for await (const chunk of createReadStream(join(directory, name))) {
    hash.update(chunk)
    size += chunk.length
  }
  if (!size) throw new Error(name + ' 不能为空')
  return { name, size, sha256: hash.digest('hex') }
}

export async function signUpdate(directory, tag, body, publicJwk, runId, archives) {
  if (!/^v(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(tag)) throw new Error('请提供正式版标签，例如 v2.2.4')
  const key = signingKey(publicJwk)
  const files = await Promise.all(['apk', 'ipa'].map(ext => digest(directory, 'zaixianyuedu-' + tag + '.' + ext)))
  await verifyMobileBuild(directory, tag, runId, archives, files)
  const payload = JSON.stringify({
    schema: 1, repository: 'tangxl00/zaixianyuedu', tag,
    publishedAt: new Date().toISOString(), body, files
  })
  // 与 WebCrypto 的 ECDSA 原始 (r, s) 格式兼容。
  const signature = sign('sha256', Buffer.from(payload), { key, dsaEncoding: 'ieee-p1363' }).toString('base64')
  const manifest = JSON.stringify({ payload, signature }) + '\n'
  if (Buffer.byteLength(manifest) > 256 * 1024) throw new Error('发行说明过长')
  const sums = files.map(file => file.sha256 + '  ' + file.name + '\n').join('')
  writeFileSync(join(directory, 'SHA256SUMS.txt'), sums)
  writeFileSync(join(directory, 'update.json'), manifest)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [directory, version, notes, runId, archives] = process.argv.slice(2)
    if (!archives) throw new Error('用法：node scripts/sign-update.mjs <安装包目录> <标签> <发行说明.txt> <Actions运行ID> <附件目录>')
    const publicJwk = JSON.parse(readFileSync(new URL('../src/update-key.json', import.meta.url), 'utf8'))
    await signUpdate(directory, version, readFileSync(notes, 'utf8').trim(), publicJwk, runId, archives)
    console.log(version + ' 的 update.json 与 SHA256SUMS.txt 已生成')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
