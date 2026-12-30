// GitHub-hosted runner only: retain and verify the original build archives before signing.
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { unzipSync } from 'fflate'
import { verifyMobileBuild } from './verify-mobile-build.mjs'

if (process.env.GITHUB_ACTIONS !== 'true' || !process.env.RUNNER_TEMP) throw Error('仅允许在 GitHub Actions 中准备发布')
const runId = process.argv[2]
if (!/^[1-9]\d*$/.test(runId || '')) throw Error('必须提供双端构建运行 ID')
const repository = 'tangxl00/zaixianyuedu'
const root = new URL('../', import.meta.url)
const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'))
const tag = 'v' + version
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
const directory = join(process.env.RUNNER_TEMP, 'reader-release')
const archives = join(directory, 'archives')
const packages = join(directory, 'packages')
mkdirSync(archives, { recursive: true })
mkdirSync(packages, { recursive: true })
const digest = bytes => createHash('sha256').update(bytes).digest('hex')

async function github(path) {
  const response = await fetch('https://api.github.com/repos/' + repository + path, {
    headers: { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN, Accept: 'application/vnd.github+json' },
    redirect: 'error', signal: AbortSignal.timeout(30000)
  })
  if (!response.ok) throw Error('GitHub 元数据读取失败：HTTP ' + response.status)
  return response.json()
}

const run = await github('/actions/runs/' + runId)
if (run.path !== '.github/workflows/mobile-preview.yml' || run.head_sha !== commit ||
    run.head_branch !== 'release/' + tag || run.head_repository?.full_name !== repository ||
    run.status !== 'completed' || run.conclusion !== 'success') throw Error('必须使用当前提交对应的成功双端正式构建')
const { artifacts } = await github('/actions/runs/' + runId + '/artifacts')
const files = []
for (const [extension, prefix] of [['apk', 'Android-APK-'], ['ipa', 'iOS-unsigned-IPA-']]) {
  const artifact = artifacts.find(item => item.name === prefix + run.run_number)
  if (!artifact || artifact.expired || artifact.workflow_run?.head_sha !== commit ||
      !/^sha256:[a-f0-9]{64}$/.test(artifact.digest || '') || artifact.size_in_bytes > 512 * 1024 * 1024) {
    throw Error(extension + ' 原始构建附件缺失、过期或来源不符')
  }
  const redirect = await fetch('https://api.github.com/repos/' + repository + '/actions/artifacts/' + artifact.id + '/zip', {
    headers: { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN, Accept: 'application/vnd.github+json' },
    redirect: 'manual', signal: AbortSignal.timeout(30000)
  })
  if (redirect.status !== 302) throw Error('无法取得原始构建附件')
  const address = new URL(redirect.headers.get('location'))
  if (address.protocol !== 'https:' || !['.blob.core.windows.net', '.actions.githubusercontent.com'].some(suffix => address.hostname.endsWith(suffix))) {
    throw Error('构建附件下载地址不可信')
  }
  // Storage receives only its own short-lived signed URL, never the GitHub token.
  const response = await fetch(address, { redirect: 'error', signal: AbortSignal.timeout(180000) })
  if (!response.ok) throw Error('附件下载失败：HTTP ' + response.status)
  const archive = Buffer.from(await response.arrayBuffer())
  if (archive.length !== artifact.size_in_bytes || 'sha256:' + digest(archive) !== artifact.digest) throw Error('原始附件摘要不符')
  writeFileSync(join(archives, artifact.id + '.zip'), archive)
  const original = unzipSync(archive)['reader-unsigned.' + extension]
  if (!original?.length) throw Error('原始附件没有预期的原生安装包')
  const name = 'zaixianyuedu-' + tag + '.' + extension
  writeFileSync(join(directory, 'reader-unsigned.' + extension), original)
  writeFileSync(join(packages, name), original)
  files.push({ name, size: original.length, sha256: digest(original) })
}
await verifyMobileBuild(packages, tag, runId, archives, files)
console.log(JSON.stringify({ tag, commit, build: run.html_url, files }))
