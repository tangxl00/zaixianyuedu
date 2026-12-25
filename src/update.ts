import { useSyncExternalStore } from 'react'
import { Capacitor, registerPlugin } from '@capacitor/core'
import { RELAY_BASE, RELAY_CODE } from './config'

export const APP_VERSION = '2.2.0-preview.1'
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

// GitHub Release API 直连兜底：中转元数据可能滞后（部署受阻 / 缓存未刷新），
// 只看中转会漏报新版本，因此中转不可用或版本不高于本地时再查一次 GitHub。
const GITHUB_LATEST_API = 'https://api.github.com/repos/tangxl00/zaixianyuedu/releases/latest'
const CHECK_TIMEOUT_MS = 8000
const GITHUB_TIMEOUT_MS = 12000
const ASSET_PROBE_TIMEOUT_MS = 6000

function relayUrl(path: string): string {
  const separator = path.includes('?') ? '&' : '?'
  return RELAY_BASE + path + separator + 'sharecode=' + encodeURIComponent(RELAY_CODE)
}

function errText(e: unknown): string {
  if (e instanceof Error) return e.message
  return String(e)
}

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

// 中转 /api/update 已是 ReleaseInfo 形状，仅做字段校验与补齐。
function normalizeRelayRelease(raw: any): ReleaseInfo {
  if (!raw || !raw.version) throw new Error('更新信息格式错误')
  return {
    version: String(raw.version),
    name: String(raw.name || ''),
    body: String(raw.body || ''),
    url: String(raw.url || RELEASES_URL),
    publishedAt: String(raw.publishedAt || ''),
    assets: Array.isArray(raw.assets) ? raw.assets : []
  }
}

// GitHub Release API → ReleaseInfo。path 仍填中转资产路径，下载时先探中转、失败回退直链。
function normalizeGitHubRelease(raw: any): ReleaseInfo {
  const tag = String(raw && raw.tag_name ? raw.tag_name : '').replace(/^v/i, '')
  if (!tag) throw new Error('GitHub 未返回版本号')
  const assets: UpdateAsset[] = (Array.isArray(raw.assets) ? raw.assets : []).map((a: any) => {
    const name = String(a.name || '')
    return {
      name,
      size: Number(a.size) || 0,
      contentType: String(a.content_type || 'application/octet-stream'),
      path: '/api/asset?name=' + encodeURIComponent(name),
      downloadUrl: String(a.browser_download_url || '')
    }
  })
  return {
    version: tag,
    name: String(raw.name || ''),
    body: String(raw.body || ''),
    url: String(raw.html_url || RELEASES_URL),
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

// 检查更新：中转优先，GitHub 兜底。
// 关键点：不能只看中转——中转元数据滞后时会把新版本误判为「已是最新」。
// 判定规则：只要任一来源报告的版本高于本地即视为有更新，取两者中较高者。
export async function checkUpdate(): Promise<UpdateCheckResult> {
  const errors: string[] = []
  let best: ReleaseInfo | null = null

  try {
    const relay = normalizeRelayRelease(await fetchJson(relayUrl('/api/update'), CHECK_TIMEOUT_MS))
    best = relay
  } catch (e) {
    errors.push('中转：' + errText(e))
  }

  // 中转不可用、或中转版本不高于本地（可能滞后）时，再查 GitHub 精确结果。
  if (!best || compareVersion(best.version, APP_VERSION) <= 0) {
    try {
      const gh = normalizeGitHubRelease(await fetchJson(GITHUB_LATEST_API, GITHUB_TIMEOUT_MS))
      if (!best || compareVersion(gh.version, best.version) > 0) best = gh
    } catch (e) {
      errors.push('GitHub：' + errText(e))
    }
  }

  if (!best) throw new Error('检查更新失败（' + errors.join('；') + '）')
  return { hasUpdate: compareVersion(best.version, APP_VERSION) > 0, release: best }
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

// 手动检查：失败原因直接抛出给界面展示，不再静默吞掉（此前「点击检查更新没反应」的根因之一）。
export async function manualCheckUpdate(): Promise<UpdateCheckResult> {
  const result = await checkUpdate()
  publishUpdate(result)
  lastAutoCheckAt = Date.now()
  return result
}

// 探测 URL 是否真正可下载：中转资产缺失/网关 502 时返回 false，交给 GitHub 直链兜底。
async function probeUrl(url: string, timeoutMs: number): Promise<boolean> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const resp = await fetch(url, { method: 'HEAD', signal: controller.signal, cache: 'no-store' })
    return resp.ok
  } catch {
    return false
  } finally {
    clearTimeout(timer)
  }
}

// 解析资产真实下载地址：中转镜像可用则走中转（国内快、支持 Range），否则回退 GitHub 直链。
export async function resolveAssetUrl(asset: UpdateAsset): Promise<string> {
  const relay = relayUrl(asset.path)
  if (await probeUrl(relay, ASSET_PROBE_TIMEOUT_MS)) return relay
  if (asset.downloadUrl) return asset.downloadUrl
  return relay
}

// 预先解析当前平台资产地址并缓存：点击「立即更新」时同步取用，
// 避免 window.open 在异步等待后被 WebView 弹窗拦截。
let resolvedPlatformUrl: { key: string; url: string } | null = null

function platformAssetKey(release: ReleaseInfo): string {
  const asset = pickPlatformAsset(release)
  return asset ? release.version + '|' + asset.name : ''
}

export async function preResolvePlatformUrl(release: ReleaseInfo): Promise<string | null> {
  const asset = pickPlatformAsset(release)
  if (!asset) return null
  const url = await resolveAssetUrl(asset)
  resolvedPlatformUrl = { key: platformAssetKey(release), url }
  return url
}

export function getResolvedPlatformUrl(release: ReleaseInfo): string | null {
  const key = platformAssetKey(release)
  if (!key || !resolvedPlatformUrl || resolvedPlatformUrl.key !== key) return null
  return resolvedPlatformUrl.url
}

export async function downloadAndInstall(asset: UpdateAsset): Promise<'installed' | 'external'> {
  if (Capacitor.getPlatform() === 'android') {
    const url = await resolveAssetUrl(asset)
    const result = await Updater.download({ url, fileName: asset.name })
    await Updater.install({ path: result.path })
    return 'installed'
  }
  // 非安卓端优先走中转镜像，GitHub 直链仅作备用（跨境访问慢且易超时）。
  window.open(await resolveAssetUrl(asset), '_blank')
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

// 直接打开当前平台安装包：优先用预解析好的地址（中转可用走中转，否则 GitHub 直链），
// 未预解析时回退中转路径。返回是否成功打开。
export function openPlatformDownload(release: ReleaseInfo): boolean {
  const asset = pickPlatformAsset(release)
  if (!asset) return false
  const url = getResolvedPlatformUrl(release) || relayUrl(asset.path)
  window.open(url, '_blank')
  return true
}

export function formatSize(bytes: number): string {
  if (!bytes) return ''
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}
