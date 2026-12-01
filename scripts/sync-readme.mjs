#!/usr/bin/env node
// 发版时同步 GitHub 首页 README：版本号、双端下载直链、版本记录、package.json / package-lock.json。
// 用法：npm run readme:sync -- --notes "本版变更说明"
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

function argNotes(argv) {
  const i = argv.indexOf('--notes')
  if (i >= 0) return (argv[i + 1] || '').trim()
  const eq = argv.find((a) => a.startsWith('--notes='))
  return eq ? eq.slice('--notes='.length).trim() : ''
}

function cleanNotes(s) {
  return s.replace(/\r?\n/g, ' ').replace(/\|/g, '｜').replace(/\s+/g, ' ').trim()
}

const version = readAppVersion()
const v = 'v' + version
const notes = cleanNotes(argNotes(process.argv.slice(2))) || '版本迭代，详见 Release 说明'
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
readme = readme.replace(
  /(<!-- VERSION:BEGIN -->\n)[\s\S]*?(\n<!-- VERSION:END -->)/,
  (_, a, b) => a + versionLine + b
)

// 2) 版本记录表格：同版本覆盖说明，新版本插在表头之后
const cm = readme.match(/(<!-- CHANGELOG:BEGIN -->\n)([\s\S]*?)(\n<!-- CHANGELOG:END -->)/)
if (!cm) throw new Error('README 缺少 CHANGELOG 标记块')
const lines = cm[2].split('\n')
const row = `| ${v} | ${date} | ${notes} |`
const hit = lines.findIndex((l) => l.startsWith(`| ${v} |`))
if (hit >= 0) lines[hit] = row
else {
  const sep = lines.findIndex((l) => /^\|\s*:?-{3,}/.test(l))
  lines.splice(sep >= 0 ? sep + 1 : 2, 0, row)
}
readme = readme.replace(cm[0], cm[1] + lines.join('\n') + cm[3])
fs.writeFileSync(README, readme)

// 3) package.json version
const pkg = JSON.parse(fs.readFileSync(PKG, 'utf8'))
pkg.version = version
fs.writeFileSync(PKG, JSON.stringify(pkg, null, 2) + '\n')

// 4) package-lock.json 根版本（只改根与 packages[""]，避免误伤依赖包版本）
if (fs.existsSync(LOCK)) {
  const lock = JSON.parse(fs.readFileSync(LOCK, 'utf8'))
  lock.version = version
  if (lock.packages && lock.packages['']) lock.packages[''].version = version
  fs.writeFileSync(LOCK, JSON.stringify(lock, null, 2) + '\n')
}

console.log(`README 已同步到 ${v}（${date}）`)
console.log(`变更说明：${notes}`)
console.log('已同步：README 版本区块、版本记录、package.json、package-lock.json')
