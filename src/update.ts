import { useSyncExternalStore } from 'react'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { RELAY_BASE, RELAY_CODE } from './config'

export const APP_VERSION = '1.10.0'
export const RELEASES_URL = 'https://github.com/tangxl00/zaixianyuedu/releases'

export interface UpdateAsset {
  name: string
  size: number
  contentType: string
  path: string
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

function relayUrl(path: string): string {
  const separator = path.includes('?') ? '&' : '?'
  return RELAY_BASE + path + separator + 'sharecode=' + encodeURIComponent(RELAY_CODE)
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
  const resp = await fetch(relayUrl('/api/update'))
  if (!resp.ok) throw new Error('检查更新失败（HTTP ' + resp.status + '）')
  const release = (await resp.json()) as ReleaseInfo
  if (!release.version) throw new Error('更新信息格式错误')
  return { hasUpdate: compareVersion(release.version, APP_VERSION) > 0, release }
}

// 启动/回前台自动检查的共享状态：一次检查结果供 TabBar 与「我的」页共同使用。
const UPDATE_EVENT = 'zyyue-update-state'
const AUTO_CHECK_INTERVAL = 60_000
let cachedUpdate: UpdateCheckResult | null = null
let checkingPromise: Promise<UpdateCheckResult | null> | null = null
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

function publishUpdate(result: UpdateCheckResult): void {
  cachedUpdate = result
  window.dispatchEvent(new Event(UPDATE_EVENT))
}

// force=true 用于「我的」页手动检查；自动检查失败时静默保留上一次结果。
export async function autoCheckUpdate(force = false): Promise<UpdateCheckResult | null> {
  const now = Date.now()
  if (!force && checkingPromise) return checkingPromise
  if (!force && now - lastAutoCheckAt < AUTO_CHECK_INTERVAL) return cachedUpdate
  lastAutoCheckAt = now
  const task = checkUpdate()
    .then((result) => { publishUpdate(result); return result })
    .catch(() => null)
    .finally(() => { checkingPromise = null })
  checkingPromise = task
  return task
}

export async function downloadAndInstall(asset: UpdateAsset): Promise<'installed' | 'external'> {
  if (Capacitor.getPlatform() === 'android') {
    const result = await Updater.download({
      url: relayUrl(asset.path),
      fileName: asset.name
    })
    await Updater.install({ path: result.path })
    return 'installed'
  }
  // 非安卓端优先走中转镜像，GitHub 直链仅作备用（跨境访问慢且易超时）。
  window.open(relayUrl(asset.path), '_blank')
  return 'external'
}

// GitHub 备用直链：中转不可用时由用户主动选择，不作为默认下载路径。
export function openGitHubDownload(release: ReleaseInfo): boolean {
  const asset = pickPlatformAsset(release)
  if (!asset?.downloadUrl) return false
  window.open(asset.downloadUrl, '_blank')
  return true
}

// 自动识别当前平台，返回对应的安装包资产（Android=apk，iOS=ipa）。
export function pickPlatformAsset(release: ReleaseInfo): UpdateAsset | undefined {
  const isAndroid = Capacitor.getPlatform() === 'android'
  const ext = isAndroid ? '.apk' : '.ipa'
  return release.assets.find(a => a.name.toLowerCase().endsWith(ext))
}

// 直接打开当前平台安装包，优先中转镜像，无需用户手动选择系统或资产。
export function openPlatformDownload(release: ReleaseInfo): boolean {
  const asset = pickPlatformAsset(release)
  if (!asset) return false
  window.open(relayUrl(asset.path), '_blank')
  return true
}

export function formatSize(bytes: number): string {
  if (!bytes) return ''
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}
