#!/usr/bin/env node
// node scripts/sign-update.mjs <安装包目录> <标签> <发行说明.txt> <Actions运行ID> <附件目录>
// 在 APK 最终签名后执行。READER_UPDATE_PRIVATE_JWK 只在发布进程内提供，禁止写入仓库。
import { createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createReadStream, readFileSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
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

// Use the local non-exportable key only when requested. Pass the digest, never a private key.
export function signWithWindows(data) {
  if (process.platform !== 'win32') throw new Error('Windows CNG 需要在 Windows 上运行')
  const script = fileURLToPath(new URL('./sign-windows.ps1', import.meta.url))
  const env = { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
    PATH: process.env.PATH, USERPROFILE: process.env.USERPROFILE, LOCALAPPDATA: process.env.LOCALAPPDATA }
  const result = execFileSync('pwsh.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-File', script], {
    input: createHash('sha256').update(data).digest('base64'), encoding: 'utf8',
    timeout: 30000, windowsHide: true, stdio: 'pipe', env
  }).trim()
  if (!/^[A-Za-z0-9+/]{86}==$/.test(result)) throw new Error('无效的 Windows 签名')
  return Buffer.from(result, 'base64')
}

export async function signUpdate(directory, tag, body, publicJwk, runId, archives, externalSign) {
  if (!/^v(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(tag)) throw new Error('请提供正式版标签，例如 v2.2.4')
  if (publicJwk.kty !== 'EC' || publicJwk.crv !== 'P-256' || 'd' in publicJwk) throw new Error('版本公钥无效')
  const pinned = createPublicKey({ key: publicJwk, format: 'jwk' })
  const key = externalSign ? null : signingKey(publicJwk)
  const files = await Promise.all(['apk', 'ipa'].map(ext => digest(directory, 'zaixianyuedu-' + tag + '.' + ext)))
  await verifyMobileBuild(directory, tag, runId, archives, files)
  const { minimumReaderVersion } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  if (minimumReaderVersion !== undefined) {
    const parts = tag.slice(1).split('.').map(Number)
    if (typeof minimumReaderVersion !== 'string' || !/^(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/.test(minimumReaderVersion) ||
        (minimumReaderVersion.split('.').map((n, i) => Number(n) - parts[i]).find(d => d !== 0) ?? 0) > 0)
      throw new Error('最低版本无效或高于本次发布版本')
  }
  const payload = JSON.stringify({
    minimumReaderVersion,
    schema: 1, repository: 'tangxl00/zaixianyuedu', tag,
    publishedAt: new Date().toISOString(), body, files
  })
  // 与 WebCrypto 的 ECDSA 原始 (r, s) 格式兼容。
  const data = Buffer.from(payload)
  const raw = externalSign ? await externalSign(Buffer.from(data)) : sign('sha256', data, { key, dsaEncoding: 'ieee-p1363' })
  if (raw.length !== 64 || !verify('sha256', data, { key: pinned, dsaEncoding: 'ieee-p1363' }, raw)) {
    throw new Error('签名与内置公钥不匹配，未写入清单')
  }
  const signature = raw.toString('base64')
  const manifest = JSON.stringify({ payload, signature }) + '\n'
  if (Buffer.byteLength(manifest) > 256 * 1024) throw new Error('发行说明过长')
  const sums = files.map(file => file.sha256 + '  ' + file.name + '\n').join('')
  writeFileSync(join(directory, 'SHA256SUMS.txt'), sums)
  writeFileSync(join(directory, 'update.json'), manifest)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [directory, version, notes, runId, archives, mode, ...rest] = process.argv.slice(2)
    const publicJwk = JSON.parse(readFileSync(new URL('../src/update-key.json', import.meta.url), 'utf8'))
    if (directory === '--check-windows-cng' && process.argv.length === 3) {
      const challenge = Buffer.concat([Buffer.from('Reader local signing check\0'), randomBytes(32)])
      const sig = signWithWindows(challenge)
      const key = createPublicKey({ key: publicJwk, format: 'jwk' })
      if (!verify('sha256', challenge, { key, dsaEncoding: 'ieee-p1363' }, sig)) throw new Error('Windows 签名与应用内置公钥不匹配')
      console.log('Windows 签名自检通过，未生成或修改更新清单')
    } else {
      if (!archives || (mode !== undefined && mode !== '--windows-cng') || rest.length) {
        throw new Error('用法：node scripts/sign-update.mjs <安装包目录> <标签> <发行说明.txt> <Actions运行ID> <附件目录> [--windows-cng]')
      }
      await signUpdate(directory, version, readFileSync(notes, 'utf8').trim(), publicJwk, runId, archives,
        mode === '--windows-cng' ? signWithWindows : undefined)
      console.log(version + ' 的 update.json 与 SHA256SUMS.txt 已生成')
    }
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
