import { useSyncExternalStore } from 'react'
import { Capacitor, registerPlugin } from '@capacitor/core'

export const APP_VERSION = '2.2.2'
export const RELEASES_URL = 'https://github.com/tangxl00/zaixianyuedu/releases'

export interface UpdateAsset {
  name: string
  size: number
  contentType: string
  downloadUrl: string
}

export interface ReleaseInfo {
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

interface UpdaterPluginType {
  download(options: { url: string; fileName: string }): Promise<{ path: string; size: number }>
  install(options: { path: string }): Promise<void>
}

const Updater = registerPlugin<UpdaterPluginType>('Updater')

// 版本和安装包只使用本项目的 GitHub 正式发布。
const GITHUB_LATEST_API = 'https://api.github.com/repos/tangxl00/zaixianyuedu/releases/latest'
const GITHUB_TIMEOUT_MS = 12000

async function fetchJson(url: string, timeoutMs: number): Promise<any> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    })
    if (!resp.ok) throw new Error('HTTP ' + resp.status)
    return await resp.json()
  } finally {
    clearTimeout(timer)
  }
}

function normalizeGitHubRelease(raw: any): ReleaseInfo {
  const tag = String(raw?.tag_name || '')
  if (raw?.draft || raw?.prerelease || !/^v\d+\.\d+\.\d+$/.test(tag)) {
    throw new Error('未找到 GitHub 正式版')
  }
  const files: any[] = Array.isArray(raw.assets) ? raw.assets : []
  const assets: UpdateAsset[] = []
  for (const ext of ['apk', 'ipa']) {
    const name = 'zaixianyuedu-' + tag + '.' + ext
    const downloadUrl = RELEASES_URL + '/download/' + tag + '/' + name
    const file = files.find(a => a?.name === name && a.state === 'uploaded' &&
      a.browser_download_url === downloadUrl && Number.isSafeInteger(a.size) && a.size > 0)
    if (file) assets.push({ name, size: file.size, downloadUrl,
      contentType: String(file.content_type || 'application/octet-stream') })
  }
  return {
    version: tag.slice(1),
    name: String(raw.name || tag),
    body: String(raw.body || ''),
    url: RELEASES_URL + '/tag/' + tag,
    publishedAt: String(raw.published_at || ''),
    assets
  }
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
  let release: ReleaseInfo
  try {
    release = normalizeGitHubRelease(await fetchJson(GITHUB_LATEST_API, GITHUB_TIMEOUT_MS))
  } catch {
    throw new Error('暂时无法确认最新版本，请稍后重试')
  }
  const diff = compareVersion(release.version, APP_VERSION)
  if (diff < 0) throw new Error('版本信息尚未同步，请稍后重试')
  if (diff > 0 && !pickPlatformAsset(release)) throw new Error('当前系统安装包尚未发布，请稍后重试')
  return { hasUpdate: diff > 0, release }
}

// 启动/回前台自动检查的共享状态：一次检查结果供 TabBar 与「我的」页共同使用。
const UPDATE_EVENT = 'zyyue-update-state'
const AUTO_CHECK_INTERVAL = 60_000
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
  cachedUpdate = result
  window.dispatchEvent(new Event(UPDATE_EVENT))
}

// 启动检查与手动检查同时发生时，只请求一次 GitHub。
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

export async function downloadAndInstall(asset: UpdateAsset): Promise<'installed' | 'external'> {
  if (Capacitor.getPlatform() === 'android') {
    const result = await Updater.download({ url: asset.downloadUrl, fileName: asset.name })
    await Updater.install({ path: result.path })
    return 'installed'
  }
  window.open(asset.downloadUrl, '_blank', 'noopener,noreferrer')
  return 'external'
}

// 自动识别当前平台，返回对应的安装包资产（Android=apk，iOS=ipa）。
export function pickPlatformAsset(release: ReleaseInfo): UpdateAsset | undefined {
  const isAndroid = Capacitor.getPlatform() === 'android'
  const ext = isAndroid ? '.apk' : '.ipa'
  return release.assets.find(a => a.name.toLowerCase().endsWith(ext))
}

// 在点击事件中同步打开下载，避免被 WebView 视作异步弹窗。
export function openPlatformDownload(release: ReleaseInfo): boolean {
  const asset = pickPlatformAsset(release)
  if (!asset) return false
  window.open(asset.downloadUrl, '_blank', 'noopener,noreferrer')
  return true
}

export function formatSize(bytes: number): string {
  if (!bytes) return ''
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}
