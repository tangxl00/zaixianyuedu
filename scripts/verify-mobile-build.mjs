import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { unzipSync } from 'fflate'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')
const root = new URL('../', import.meta.url)

async function github(path) {
  const headers = { Accept: 'application/vnd.github+json' }
  if (process.env.GITHUB_TOKEN) headers.Authorization = 'Bearer ' + process.env.GITHUB_TOKEN
  const result = await fetch('https://api.github.com/repos/tangxl00/zaixianyuedu/actions/runs/' + path,
    { headers, redirect: 'error', signal: AbortSignal.timeout(30000) })
  if (!result.ok) throw new Error('无法核实 GitHub 构建，HTTP ' + result.status)
  return result.json()
}

// APK 签名会改变 ZIP 布局，并添加 v1 签名文件。逐项比对其余内容。
function apkContents(bytes) {
  const entries = unzipSync(bytes)
  if (!entries['AndroidManifest.xml'] || !entries['classes.dex']) throw new Error('APK 缺少原生构建内容')
  return JSON.stringify(Object.keys(entries).sort()
    .filter(name => !/^META-INF\/(?:MANIFEST\.MF|[^/]+\.(?:SF|RSA|DSA|EC))$/i.test(name))
    .map(name => [name, sha(entries[name])]))
}

export async function verifyMobileBuild(directory, tag, runId, archives, files) {
  if (!/^[1-9]\d*$/.test(runId) || !archives) throw new Error('必须提供双端 Actions 运行 ID 和原始构建附件目录')
  const version = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).version
  if (tag !== 'v' + version) throw new Error('发布标签与源码版本不一致')
  const env = { ...process.env }
  delete env.READER_UPDATE_PRIVATE_JWK
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', env }).trim()
  const run = await github(runId)
  if (run.path !== '.github/workflows/mobile-preview.yml' || run.head_branch !== 'release/' + tag ||
      run.head_repository?.full_name !== 'tangxl00/zaixianyuedu' || run.head_sha !== commit ||
      run.status !== 'completed' || run.conclusion !== 'success') {
    throw new Error('当前源码没有对应的成功双端发布构建')
  }
  const [{ jobs }, { artifacts }] = await Promise.all([github(runId + '/jobs'), github(runId + '/artifacts')])
  for (const [name, step] of [['web', 'Test the mobile reader'], ['android', 'Build Android APK'], ['ios', 'Build unsigned IPA']]) {
    const job = jobs.find(job => job.name === name)
    if (job?.conclusion !== 'success' || job.head_sha !== commit ||
        !job.steps.some(s => s.name === step && s.conclusion === 'success')) {
      throw new Error(name + ' 未完成本次构建或测试')
    }
  }

  for (const [ext, prefix] of [['ipa', 'iOS-unsigned-IPA-'], ['apk', 'Android-APK-']]) {
    const a = artifacts.find(item => item.name === prefix + run.run_number)
    if (!a || a.expired || a.workflow_run?.head_sha !== commit) throw new Error(ext + ' 构建附件缺失或过期')
    const zip = readFileSync(join(archives, a.id + '.zip'))
    if ('sha256:' + sha(zip) !== a.digest) throw new Error(ext + ' 构建附件校验失败')
    const original = unzipSync(zip)['reader-unsigned.' + ext]
    const file = files.find(f => f.name.endsWith('.' + ext))
    if (!original || !file) throw new Error(ext + ' 安装包缺失')
    if (ext === 'ipa') {
      if (sha(original) !== file.sha256) throw new Error('IPA 必须使用本次 Xcode 构建原件')
    } else {
      const signed = readFileSync(join(directory, file.name))
      if (sha(signed) !== file.sha256 || apkContents(original) !== apkContents(signed)) {
        throw new Error('APK 内容与本次 Android 构建不一致')
      }
    }
  }
}
