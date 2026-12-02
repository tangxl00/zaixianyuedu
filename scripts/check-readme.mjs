#!/usr/bin/env node
// prebuild 钩子：确保每次发版 README 都与 App 版本同步，避免出现 GitHub 首页信息过期。
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const update = fs.readFileSync(path.join(ROOT, 'src', 'update.ts'), 'utf8')
const m = update.match(/APP_VERSION\s*=\s*'([^']+)'/)
if (!m) {
  console.error('[readme-check] 未找到 APP_VERSION')
  process.exit(1)
}
const version = m[1]
const v = 'v' + version
const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8')
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const problems = []

const shown = readme.match(/当前版本：v([\w.-]+)/)?.[1]
if (shown !== version) problems.push(`README 当前版本为 ${shown || '缺失'}，应为 ${version}`)

const block = readme.match(/<!-- VERSION:BEGIN -->([\s\S]*?)<!-- VERSION:END -->/)?.[1] || ''
for (const ext of ['apk', 'ipa']) {
  const link = `/releases/download/${v}/zaixianyuedu-${v}.${ext}`
  if (!block.includes(link)) problems.push(`README 缺少 ${v} 的 ${ext} 下载直链`)
}

const changelog = readme.match(/<!-- CHANGELOG:BEGIN -->([\s\S]*?)<!-- CHANGELOG:END -->/)?.[1] || ''
if (!changelog.split('\n').some((l) => l.startsWith(`| ${v} |`))) {
  problems.push(`README 版本记录缺少 ${v} 这一行`)
}

if (pkg.version !== version) problems.push(`package.json version 为 ${pkg.version}，应为 ${version}`)

if (problems.length) {
  console.error('[readme-check] README 与当前版本不同步：')
  for (const p of problems) console.error('  - ' + p)
  console.error('修复：npm run readme:sync -- --notes "本版变更说明"')
  process.exit(1)
}
console.log(`[readme-check] README / package.json / APP_VERSION 均为 ${v}，同步检查通过`)
