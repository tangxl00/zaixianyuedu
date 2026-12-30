import { Capacitor, registerPlugin } from '@capacitor/core'
import { Buffer } from 'buffer'
import { APP_VERSION, compareVersion, type UpdateAsset } from './update'

const updater = registerPlugin<{
  install(options: { fileName: string; sha256: string }): Promise<void>
}>('Updater')
const folder = 'reader-updates'
export const updateFilePattern = /^zaixianyuedu-v(\d+\.\d+\.\d+)\.(apk|ipa)$/
let delivering = false

// Only a running build confirms installation. Opening the installer or sharing
// an IPA can still be cancelled. Keep later versions available for retry.
export async function cleanupInstalledUpdates() {
  const platform = Capacitor.getPlatform()
  if (platform !== 'android' && platform !== 'ios') return
  const ext = platform === 'android' ? 'apk' : 'ipa'
  const { Filesystem, Directory } = await import('@capacitor/filesystem')
  const directory = Directory.Cache
  const { files } = await Filesystem.readdir({ directory, path: folder })
  for (const file of files) {
    if (file.type !== 'file') continue
    const match = updateFilePattern.exec(file.name.replace(/\.part$/, ''))
    if (!match || match[2] !== ext || compareVersion(match[1], APP_VERSION) > 0) continue
    await Filesystem.deleteFile({ directory, path: folder + '/' + file.name }).catch(() => {})
  }
}

async function saveWeb(name: string, size: number, chunks: AsyncIterable<Uint8Array>) {
  const parts: Blob[] = []
  for await (const chunk of chunks) parts.push(new Blob([chunk]))
  const blob = new Blob(parts, { type: 'application/octet-stream' })
  if (blob.size !== size) throw new Error('安装包不完整，请重新下载')
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

async function saveNative(
  platform: string, name: string, size: number, sha256: string, chunks: AsyncIterable<Uint8Array>
) {
  const { Filesystem, Directory } = await import('@capacitor/filesystem')
  const directory = Directory.Cache
  const path = folder + '/' + name
  const temp = path + '.part'
  const remove = (target: string) => Filesystem.deleteFile({ directory, path: target }).catch(() => {})

  const writeError = () => { throw new Error('无法保存安装包，请检查设备剩余空间后重试') }
  let written = 0
  let renamed = false
  try {
    // 原生桥传递 base64。限制单条消息大小，避免整包转码和过高的内存峰值。
    const block = 512 * 1024
    for await (const chunk of chunks) {
      if (written + chunk.byteLength > size) throw new Error('安装包大小异常，请重新下载')
      for (let pos = 0; pos < chunk.byteLength; pos += block) {
        const n = Math.min(block, chunk.byteLength - pos)
        const data = Buffer.from(chunk.buffer, chunk.byteOffset + pos, n).toString('base64')
        const options = { directory, path: temp, data }
        if (written === 0) await Filesystem.writeFile({ ...options, recursive: true }).catch(writeError)
        else await Filesystem.appendFile(options).catch(writeError)
        written += n
      }
    }
    // 迭代器结束时会核对 SHA-256。只有全部分片通过校验后才生成可交付的文件名。
    const info = await Filesystem.stat({ directory, path: temp }).catch(writeError)
    if (written !== size || info.size !== size) throw new Error('安装包写入不完整，请重试')
    // Native rename replaces only this exact package after verification.
    await Filesystem.rename({ directory, from: temp, to: path }).catch(writeError)
    renamed = true
    if (platform === 'android') {
      await updater.install({ fileName: name, sha256 })
    } else {
      const { Share } = await import('@capacitor/share')
      const { uri } = await Filesystem.getUri({ directory, path }).catch(writeError)
      try {
        await Share.share({ title: '将 IPA 存储到「文件」', files: [uri] })
      } catch (error) {
        if (error instanceof Error && /cancel/i.test(error.message)) {
          throw new Error('已取消保存，可再次打开分享面板')
        }
        throw new Error('无法分享安装包，请稍后重试')
      }
    }
  } catch (error) {
    await remove(renamed ? path : temp)
    throw error
  }
}

export async function deliverUpdate(asset: UpdateAsset, chunks: AsyncIterable<Uint8Array>): Promise<void> {
  const { name, size, sha256 } = asset
  const platform = Capacitor.getPlatform()
  const ext = updateFilePattern.exec(name)?.[2]
  if (!ext || (platform !== 'web' && ext !== (platform === 'android' ? 'apk' : 'ipa')) ||
      !Number.isSafeInteger(size) || size <= 0 || !sha256 || !/^[a-f0-9]{64}$/.test(sha256)) {
    throw new Error('安装包信息有误，请重新检查更新')
  }
  if (delivering) throw new Error('正在处理安装包，请稍候')
  delivering = true
  try {
    if (platform === 'web') await saveWeb(name, size, chunks)
    else await saveNative(platform, name, size, sha256, chunks)
  } finally {
    delivering = false
  }
}
