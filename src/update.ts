import { useSyncExternalStore } from 'react'
import { Capacitor } from '@capacitor/core'
import {
  GITHUB_LATEST_API, RELEASES_URL, UPDATE_MIRRORS,
  normalizeGitHubRelease, parseOfficialSums, verifySignedRelease
} from './update-manifest'

export { RELEASES_URL, UPDATE_MIRRORS }

export const APP_VERSION = '2.3.3'

export interface UpdateAsset {
  name: string
  size: number
  contentType: string
  downloadUrl: string
  sha256?: string
}

export interface ReleaseInfo {
  minimumReaderVersion?: string
  signedManifest?: string
  version: string
  name: string
  body: string
  url: string
  publishedAt: string
  assets: UpdateAsset[]
}

export interface UpdateCheckResult {
  hasUpdate: boolean
  release: ReleaseInfo
}

const LATEST = RELEASES_URL + '/latest/download/'
const MAX_METADATA_SIZE = 256 * 1024
let apiRetryAt = 0

async function fetchMetadata(url: string, timeoutMs: number): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const resp = await fetch(url, {
      signal: controller.signal, cache: 'no-store', credentials: 'omit',
      headers: { Accept: url === GITHUB_LATEST_API ? 'application/json' : '*/*' }
    })
    if (url === GITHUB_LATEST_API && (resp.status === 403 || resp.status === 429)) {
      const reset = Number(resp.headers.get('X-RateLimit-Reset')) * 1000
      const retry = Number(resp.headers.get('Retry-After')) * 1000
      const now = Date.now()
      // 在共享 IP 限流期间优先走发布文件，避免前后台切换反复挤占额度。
      apiRetryAt = now + Math.min(15 * 60_000, Math.max(60_000, reset - now || 0, retry || 0))
    }
    if (resp.status !== 200) throw new Error('HTTP ' + resp.status)
    if (resp.url && (url === GITHUB_LATEST_API || url.startsWith(RELEASES_URL + '/'))) {
      const final = new URL(resp.url)
      // 真机的 Capacitor GET 请求可能仍显示为本地转发路径。
      const local = final.protocol === location.protocol && final.host === location.host &&
        final.pathname === '/_capacitor_https_interceptor_/' + url.slice('https://'.length)
      const asset = url !== GITHUB_LATEST_API &&
        ['https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com',
          'https://github-releases.githubusercontent.com'].includes(final.origin)
      if (resp.url !== url && !local && !asset) throw new Error('无法确认版本信息来源')
    }
    if (Number(resp.headers.get('Content-Length')) > MAX_METADATA_SIZE) throw new Error('版本文件过大')
    // 分块响应可以没有 Content-Length，按实际字节数限制镜像返回内容。
    const reader = resp.body?.getReader()
    if (!reader) {
      const text = await resp.text()
      if (text.length > MAX_METADATA_SIZE) throw new Error('版本文件过大')
      return text
    }
    const decoder = new TextDecoder()
    let size = 0
    let text = ''
    while (true) {
      const { value, done } = await reader.read()
      if (done) return text + decoder.decode()
      size += value.byteLength
      if (size > MAX_METADATA_SIZE) {
        controller.abort()
        throw new Error('版本文件过大')
      }
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    clearTimeout(timer)
  }
}

async function officialFiles(base: string): Promise<ReleaseInfo | undefined> {
  const [signed, sums] = await Promise.all([
    fetchMetadata(base + 'update.json', 4500).then(verifySignedRelease).catch(() => undefined),
    fetchMetadata(base + 'SHA256SUMS.txt', 4500).then(parseOfficialSums).catch(() => undefined)
  ])
  if (!signed || !sums) return signed ?? sums
  // 更新发布瞬间两份文件可能由不同缓存返回，优先采用较新版本。
  const diff = compareVersion(signed.version, sums.version)
  if (diff === 0 && signed.assets.some((a, i) => a.sha256 !== sums.assets[i].sha256)) {
    throw new Error('官方安装包校验信息不一致，请稍后重试')
  }
  return diff >= 0 ? signed : sums
}

const KNOWN_VERSION = 'zyyue.update.latest'
function highestSeen(): string {
  try { return localStorage.getItem(KNOWN_VERSION) || APP_VERSION } catch { return APP_VERSION }
}

async function firstVerified(urls: string[], verify: (url: string) => Promise<ReleaseInfo>) {
  return new Promise<ReleaseInfo | undefined>(resolve => {
    let left = urls.length
    for (const url of urls) void verify(url).then(resolve, () => { if (--left === 0) resolve(undefined) })
  })
}

async function latestRelease(): Promise<ReleaseInfo> {
  const api = Date.now() >= apiRetryAt
    ? await fetchMetadata(GITHUB_LATEST_API, 4000)
      .then(text => normalizeGitHubRelease(JSON.parse(text))).catch(() => undefined)
    : undefined
  if (api && compareVersion(api.version, APP_VERSION) >= 0) {
    const asset = pickPlatformAsset(api)
    if (asset && compareVersion(api.version, APP_VERSION) > 0) {
      // 仅同版、同包的签名清单可以授权强制更新。
      const file = RELEASES_URL + '/download/v' + api.version + '/update.json'
      const matching = async (url: string) => {
        const signed = await fetchMetadata(url, 4500).then(verifySignedRelease)
        const entry = pickPlatformAsset(signed)
        if (signed.version !== api.version || !entry || entry.size !== asset.size ||
            (asset.sha256 && entry.sha256 !== asset.sha256)) throw new Error('安装包与签名清单不一致')
        return signed
      }
      // 同一版的签名与文件均须匹配，取最先通过验证的结果，避免慢线路拖住其余线路。
      const signed = await firstVerified([file, ...UPDATE_MIRRORS.map(prefix => prefix + file)], matching)
      if (signed) return signed
    }
    if (asset && !asset.sha256 && compareVersion(api.version, APP_VERSION) > 0) {
      // API 可能缺少 digest。只为同一版本和同名文件补充摘要，绝不补造缺失或撤回的附件。
      const info = await officialFiles(RELEASES_URL + '/download/v' + api.version + '/')
      const entry = info && pickPlatformAsset(info)
      if (entry?.name === asset.name && (!entry.size || entry.size === asset.size)) asset.sha256 = entry.sha256
    }
    return api
  }
  // API 不可用时，同步请求签名镜像和官方文件，不再串行等第二轮超时。
  const mirrors = Promise.all(UPDATE_MIRRORS.map(prefix =>
    fetchMetadata(prefix + LATEST + 'update.json', 4500).then(verifySignedRelease).catch(() => undefined)))
  const official = await officialFiles(LATEST)
  if (official && compareVersion(official.version, APP_VERSION) >= 0 &&
      compareVersion(official.version, highestSeen()) >= 0) return official

  // 镜像可能缓存旧版本。只接受签名有效的升级，不能仅凭镜像宣称当前版已经最新。
  const best = (await mirrors).filter((item): item is ReleaseInfo => !!item)
    .sort((a, b) => compareVersion(b.version, a.version))[0]
  if (!best || compareVersion(best.version, APP_VERSION) <= 0 || compareVersion(best.version, highestSeen()) < 0) {
    throw new Error('暂时无法确认最新版本，可手动查看 GitHub 发布页')
  }
  return best
}

export function compareVersion(a: string, b: string): number {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0)
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0)
  const length = Math.max(pa.length, pb.length)
  for (let i = 0; i < length; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0)
    if (diff !== 0) return diff
  }
  return 0
}

export async function checkUpdate(): Promise<UpdateCheckResult> {
  const release = await latestRelease()
  const diff = compareVersion(release.version, APP_VERSION)
  if (diff < 0) throw new Error('版本信息尚未同步，请稍后重试')
  if (diff > 0 && !pickPlatformAsset(release)) throw new Error('当前系统安装包尚未发布，请稍后重试')
  if (diff > 0 && compareVersion(release.version, highestSeen()) > 0) {
    try { localStorage.setItem(KNOWN_VERSION, release.version) } catch { /* 隐私模式不可写 */ }
  }
  return { hasUpdate: diff > 0, release }
}

// 设备共用最低版本，每次冷启动重新验证签名。
const REQUIRED = 'reader.requiredUpdate'
let required: UpdateCheckResult | null = null
export function requiredUpdate() { return required }
function rememberRequired(result: UpdateCheckResult) {
  const { minimumReaderVersion: min, signedManifest, version } = result.release
  if (!result.hasUpdate || !signedManifest || !min || compareVersion(min, APP_VERSION) <= 0 ||
      compareVersion(min, version) > 0 || !pickPlatformAsset(result.release) ||
      (required && compareVersion(version, required.release.version) < 0)) return
  required = result
  try { localStorage.setItem(REQUIRED, signedManifest) } catch { /* 当前进程仍执行升级要求 */ }
}

export async function restoreRequiredUpdate() {
  try {
    const text = localStorage.getItem(REQUIRED)
    if (!text || text.length > MAX_METADATA_SIZE) return
    const release = await verifySignedRelease(text)
    if (compareVersion(release.version, APP_VERSION) > 0) rememberRequired({ hasUpdate: true, release })
    if (required) publishUpdate(required)
    else localStorage.removeItem(REQUIRED)
  } catch { /* 缓存损坏时等待在线验签 */ }
}

// 启动/回前台自动检查的共享状态：一次检查结果供 TabBar 与「我的」页共同使用。
const UPDATE_EVENT = 'zyyue-update-state'
const AUTO_CHECK_INTERVAL = 15 * 60_000
let cachedUpdate: UpdateCheckResult | null = null
let checkingPromise: Promise<UpdateCheckResult> | null = null
let lastAutoCheckAt = 0

export function getCachedUpdate(): UpdateCheckResult | null {
  return cachedUpdate
}

export function subscribeUpdate(listener: () => void): () => void {
  window.addEventListener(UPDATE_EVENT, listener)
  return () => window.removeEventListener(UPDATE_EVENT, listener)
}

export function useUpdateState(): UpdateCheckResult | null {
  return useSyncExternalStore(subscribeUpdate, getCachedUpdate, getCachedUpdate)
}

function publishUpdate(result: UpdateCheckResult | null): void {
  if (result && Capacitor.getPlatform() !== 'web') rememberRequired(result)
  cachedUpdate = required ?? result
  window.dispatchEvent(new Event(UPDATE_EVENT))
}

// 启动检查与手动检查共用同一轮请求。
function requestUpdate(): Promise<UpdateCheckResult> {
  if (!checkingPromise) {
    lastAutoCheckAt = Date.now()
    checkingPromise = checkUpdate()
      .then(result => { publishUpdate(result); return result })
      .finally(() => { checkingPromise = null })
  }
  return checkingPromise
}

export async function autoCheckUpdate(force = false): Promise<UpdateCheckResult | null> {
  if (!force && !checkingPromise && Date.now() - lastAutoCheckAt < AUTO_CHECK_INTERVAL) return cachedUpdate
  return requestUpdate().catch(() => null)
}

// 手动检查失败后撤下旧下载入口，避免继续指向已撤回或缺少安装包的版本。
export async function manualCheckUpdate(): Promise<UpdateCheckResult> {
  try {
    return await requestUpdate()
  } catch (error) {
    publishUpdate(null)
    throw error
  }
}

// 自动识别当前平台，返回对应的安装包资产（Android=apk，iOS=ipa）。
export function pickPlatformAsset(release: ReleaseInfo): UpdateAsset | undefined {
  const isAndroid = Capacitor.getPlatform() === 'android'
  const ext = isAndroid ? '.apk' : '.ipa'
  return release.assets.find(a => a.name.toLowerCase().endsWith(ext))
}

export function formatSize(bytes: number): string {
  if (!bytes) return ''
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}
