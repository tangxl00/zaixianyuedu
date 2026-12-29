import pinnedKey from './update-key.json'
import type { ReleaseInfo, UpdateAsset } from './update'

const REPOSITORY = 'tangxl00/zaixianyuedu'
export const RELEASES_URL = 'https://github.com/' + REPOSITORY + '/releases'
export const GITHUB_LATEST_API = 'https://api.github.com/repos/' + REPOSITORY + '/releases/latest'
export const UPDATE_MIRRORS = ['https://gh-proxy.com/', 'https://ghproxy.net/', 'https://gh-proxy.org/'] as const

const TAG = /^v(?:0|[1-9]\d{0,7})(?:\.(?:0|[1-9]\d{0,7})){2}$/
const SHA256 = /^[a-f0-9]{64}$/
const FORMATS = ['apk', 'ipa'] as const

function makeAsset(tag: string, ext: typeof FORMATS[number], size: number): UpdateAsset {
  const name = 'zaixianyuedu-' + tag + '.' + ext
  return {
    name, size,
    contentType: ext === 'apk' ? 'application/vnd.android.package-archive' : 'application/octet-stream',
    downloadUrl: RELEASES_URL + '/download/' + tag + '/' + name
  }
}

function release(tag: string, assets: UpdateAsset[], body = '', publishedAt = ''): ReleaseInfo {
  return {
    version: tag.slice(1), url: RELEASES_URL + '/tag/' + tag,
    name: tag, body, publishedAt, assets
  }
}

export function normalizeGitHubRelease(raw: any): ReleaseInfo {
  const tag = raw?.tag_name
  if (raw?.draft || raw?.prerelease || typeof tag !== 'string' || !TAG.test(tag)) {
    throw new Error('未找到 GitHub 正式版')
  }
  const files: any[] = Array.isArray(raw.assets) ? raw.assets : []
  const assets: UpdateAsset[] = []
  for (const ext of FORMATS) {
    const asset = makeAsset(tag, ext, 0)
    const file = files.find(a => a?.name === asset.name && a.state === 'uploaded' &&
      a.browser_download_url === asset.downloadUrl && Number.isSafeInteger(a.size) && a.size > 0)
    if (!file) continue
    asset.size = file.size
    asset.contentType = String(file.content_type || asset.contentType)
    if (typeof file.digest === 'string' && /^sha256:[a-f0-9]{64}$/i.test(file.digest)) {
      asset.sha256 = file.digest.slice(7).toLowerCase()
    }
    assets.push(asset)
  }
  return {
    ...release(tag, assets, String(raw.body || ''), String(raw.published_at || '')),
    name: String(raw.name || tag)
  }
}

// v2.2.3 已携带双端校验文件。仅接受经 GitHub 原站取得的内容，不从镜像读取裸摘要。
export function parseOfficialSums(text: string): ReleaseInfo {
  const lines = text.trim().split(/\r?\n/)
  if (lines.length !== FORMATS.length) throw new Error('校验文件不完整')
  const entries = lines.map(line => {
    const match = line.match(/^([a-fA-F0-9]{64}) [ *]zaixianyuedu-(v[\d.]+)\.(apk|ipa)$/)
    if (!match || !TAG.test(match[2])) throw new Error('校验文件格式错误')
    return { sha256: match[1].toLowerCase(), tag: match[2], ext: match[3] }
  })
  const tag = entries[0].tag
  return release(tag, FORMATS.map(ext => {
    const item = entries.find(f => f.ext === ext && f.tag === tag)
    if (!item) throw new Error('校验文件版本不一致')
    return { ...makeAsset(tag, ext, 0), sha256: item.sha256 }
  }))
}

async function verifySignature(signature: Uint8Array, payload: Uint8Array): Promise<boolean> {
  const subtle = globalThis.crypto?.subtle
  if (subtle) {
    const key = await subtle.importKey('jwk', pinnedKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    return subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, signature, payload)
  }

  // 部分 iOS 自定义协议页面没有 SubtleCrypto。仅此时按需加载同一套 P-256/SHA-256 验签。
  const { p256 } = await import('@noble/curves/nist.js')
  if (pinnedKey.kty !== 'EC' || pinnedKey.crv !== 'P-256') return false
  const point = new Uint8Array(65)
  point[0] = 4 // SEC1 非压缩公钥为 04 || X || Y。
  for (const [index, coordinate] of [pinnedKey.x, pinnedKey.y].entries()) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(coordinate)) return false
    const binary = atob(coordinate.replace(/-/g, '+').replace(/_/g, '/') + '=')
    point.set(Uint8Array.from(binary, c => c.charCodeAt(0)), 1 + 32 * index)
  }
  // Node 与 WebCrypto 的原始签名都允许高 S、低 S 两种形式。
  return p256.verify(signature, payload, point, { format: 'compact', prehash: true, lowS: false })
}

// update.json 外层只负责传输。先校验发布者签名，再解析原始 UTF-8 消息，下载地址始终由本地拼接。
export async function verifySignedRelease(text: string): Promise<ReleaseInfo> {
  const { payload, signature } = JSON.parse(text)
  if (typeof payload !== 'string' || typeof signature !== 'string' ||
      !/^[A-Za-z0-9+/]{85}[AQgw]==$/.test(signature)) throw new Error('无效的版本签名')
  const bytes = Uint8Array.from(atob(signature), c => c.charCodeAt(0))
  const valid = await verifySignature(bytes, new TextEncoder().encode(payload))
  if (!valid) throw new Error('版本签名验证失败')

  const { schema, repository, tag, files, body, publishedAt, minimumReaderVersion } = JSON.parse(payload)
  if (schema !== 1 || repository !== REPOSITORY || typeof tag !== 'string' || !TAG.test(tag) ||
      !Array.isArray(files) || files.length !== FORMATS.length || typeof body !== 'string' ||
      typeof publishedAt !== 'string' || !Number.isFinite(Date.parse(publishedAt))) {
    throw new Error('无效的正式版本信息')
  }
  if (minimumReaderVersion !== undefined && (typeof minimumReaderVersion !== 'string' || !TAG.test('v' + minimumReaderVersion)))
    throw new Error('无效的最低版本')
  const info = release(tag, FORMATS.map(ext => {
    const asset = makeAsset(tag, ext, 0)
    const file = files.find(f => f?.name === asset.name)
    if (!file || !Number.isSafeInteger(file.size) || file.size < 1 ||
        typeof file.sha256 !== 'string' || !SHA256.test(file.sha256)) throw new Error('安装包信息不完整')
    return { ...asset, size: file.size, sha256: file.sha256 }
  }), body, publishedAt)
  return { ...info, minimumReaderVersion, signedManifest: text }
}
