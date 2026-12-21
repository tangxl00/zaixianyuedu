#!/usr/bin/env node
// 发版时同步 GitHub 首页 README：版本号、双端下载直链、package.json / package-lock.json。
// 不再维护版本记录表（CHANGELOG），变更说明以 GitHub Release 为准。
// 用法：npm run readme:sync
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const README = path.join(ROOT, 'README.md')
const UPDATE = path.join(ROOT, 'src', 'update.ts')
const PKG = path.join(ROOT, 'package.json')
const LOCK = path.join(ROOT, 'package-lock.json')
const REPO = 'https://github.com/tangxl00/zaixianyuedu'

function readAppVersion() {
  const m = fs.readFileSync(UPDATE, 'utf8').match(/APP_VERSION\s*=\s*'([^']+)'/)
  if (!m) throw new Error('未能在 src/update.ts 中找到 APP_VERSION')
  return m[1]
}

const version = readAppVersion()
const v = 'v' + version
const date = new Date().toISOString().slice(0, 10)
let readme = fs.readFileSync(README, 'utf8')

// 1) 版本与双端下载直链区块
const versionLine =
  `**当前版本：${v}** · ` +
  `[Android APK 直链](${REPO}/releases/download/${v}/zaixianyuedu-${v}.apk) · ` +
  `[iOS IPA 直链](${REPO}/releases/download/${v}/zaixianyuedu-${v}.ipa) · ` +
  `[全部 Releases](${REPO}/releases)`

if (!/<!-- VERSION:BEGIN -->[\s\S]*?<!-- VERSION:END -->/.test(readme)) {
  throw new Error('README 缺少 VERSION 标记块，请先恢复 <!-- VERSION:BEGIN --> / <!-- VERSION:END -->')
}
// 兼容 CRLF：标记块换行可能是 \r\n，用 \r?\n 匹配，避免同步脚本静默失效。
readme = readme.replace(
  /(<!-- VERSION:BEGIN -->\r?\n)[\s\S]*?(\r?\n<!-- VERSION:END -->)/,
  (_, a, b) => a + versionLine + b
)

fs.writeFileSync(README, readme)

// 2) package.json version
const pkg = JSON.parse(fs.readFileSync(PKG, 'utf8'))
pkg.version = version
fs.writeFileSync(PKG, JSON.stringify(pkg, null, 2) + '\n')

// 3) package-lock.json 根版本（只改根与 packages[""]，避免误伤依赖包版本）
if (fs.existsSync(LOCK)) {
  const lock = JSON.parse(fs.readFileSync(LOCK, 'utf8'))
  lock.version = version
  if (lock.packages && lock.packages['']) lock.packages[''].version = version
  fs.writeFileSync(LOCK, JSON.stringify(lock, null, 2) + '\n')
}

console.log(`README 已同步到 ${v}（${date}）`)
console.log('已同步：README 版本区块与下载直链、package.json、package-lock.json（不含版本记录）')
