import { Capacitor, registerPlugin } from '@capacitor/core'
import { RELAY_BASE, RELAY_CODE } from './config'

export const APP_VERSION = '1.5.2'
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

export async function downloadAndInstall(asset: UpdateAsset): Promise<'installed' | 'external'> {
  if (Capacitor.getPlatform() === 'android') {
    const result = await Updater.download({
      url: relayUrl(asset.path),
      fileName: asset.name
    })
    await Updater.install({ path: result.path })
    return 'installed'
  }
  // 非安卓端直接打开当前平台安装包的下载直链，不再跳发布页。
  window.open(asset.downloadUrl || relayUrl(asset.path), '_blank')
  return 'external'
}

export function formatSize(bytes: number): string {
  if (!bytes) return ''
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}
