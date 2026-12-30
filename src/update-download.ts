import { useSyncExternalStore } from 'react'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { APP_VERSION, compareVersion, RELEASES_URL, UPDATE_MIRRORS, type UpdateAsset } from './update'
import { cleanupInstalledUpdates, deliverUpdate, updateFilePattern } from './update-output'

export const lines = [
  { id: 'github', label: 'GitHub 直连', prefix: '' },
  { id: 'gh-proxy', label: 'gh-proxy.com', prefix: UPDATE_MIRRORS[0] },
  { id: 'ghproxy', label: 'ghproxy.net', prefix: UPDATE_MIRRORS[1] },
  { id: 'gh-org', label: 'gh-proxy.org', prefix: UPDATE_MIRRORS[2] }
] as const
type Line = typeof lines[number]

export interface DownloadState {
  phase: 'idle' | 'probing' | 'downloading' | 'paused' | 'verifying' | 'ready' | 'saving' | 'failed'
  asset?: UpdateAsset
  line: string
  preference: string
  bytes: number
  total: number
  speed: number
  message: string
}
const idle: DownloadState = {
  phase: 'idle', line: '', preference: 'auto', bytes: 0, total: 0, speed: 0, message: ''
}
let state = idle
let active: AbortController | undefined
const listeners = new Set<() => void>()
function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
function getState() { return state }
export function useDownload() { return useSyncExternalStore(subscribe, getState, getState) }

function publish(next: Partial<DownloadState>) {
  state = { ...state, ...next }
  for (const listener of listeners) listener()
}

const limit = 512 * 1024 * 1024
const probeSize = 96 * 1024
const initialBlock = 512 * 1024
const minBlock = 128 * 1024
const maxBlock = 2 * 1024 * 1024
function valid(asset: UpdateAsset) {
  const version = updateFilePattern.exec(asset.name)?.[1]
  return version && compareVersion(version, APP_VERSION) > 0 &&
    asset.downloadUrl === RELEASES_URL + '/download/v' + version + '/' + asset.name &&
    Number.isSafeInteger(asset.size) && asset.size >= 0 && asset.size <= limit &&
    !!asset.sha256 && /^[0-9a-f]{64}$/.test(asset.sha256)
}

// 只保留一份更新。每次提交同时写入分片和连续前缀长度，未提交的网络请求可安全丢弃。
interface Checkpoint { name: string; digest: string; total: number; bytes: number }
let database: Promise<IDBDatabase> | undefined
function open() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('reader-package-download', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('parts')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    database.catch(() => { database = undefined })
  }
  return database
}
async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction('parts', mode)
    tx.onabort = () => reject(tx.error)
    const request = action(tx.objectStore('parts'))
    tx.oncomplete = () => resolve(request.result)
  })
}
const clear = () => transaction('readwrite', store => store.clear())
const checkpoint = () => transaction<Checkpoint | undefined>('readonly', store => store.get('meta'))
// Run independently of IndexedDB and login. A missing cache or an I/O error
// must not block startup. Any remaining files are checked on the next launch.
void cleanupInstalledUpdates().catch(() => {})
if (typeof indexedDB !== 'undefined') {
  // 升级后首开清理已安装版本的断点，不能清除刚开始的新任务。
  void checkpoint().then(meta => {
    const version = meta && updateFilePattern.exec(meta.name)?.[1]
    if (version && compareVersion(version, APP_VERSION) <= 0 && state.phase === 'idle') return clear()
  }).catch(() => {})
}

class IntegrityError extends Error {
  constructor() { super('安装包校验失败，已丢弃，请换线重新下载') }
}
class LineError extends Error {}
function check(signal: AbortSignal) {
  if (signal.aborted) throw new Error('已停止')
}

async function* verified(asset: UpdateAsset, signal: AbortSignal) {
  const hash = sha256.create()
  for (let at = 0; at < asset.size;) {
    check(signal)
    const part = await transaction<Uint8Array>('readonly', store => store.get(at))
    if (!(part instanceof Uint8Array) || !part.length || at + part.length > asset.size) throw new IntegrityError()
    check(signal)
    hash.update(part)
    at += part.length
    yield part
  }
  if (bytesToHex(hash.digest()) !== asset.sha256) throw new IntegrityError()
}

interface Part { data: Uint8Array; total: number; line: Line; ms: number; start: number }
async function range(asset: UpdateAsset, line: Line, start: number, length: number,
                     total: number, signal: AbortSignal, timeoutMs: number): Promise<Part> {
  check(signal)
  const end = Math.min(start + length, total || limit) - 1
  const clock = performance.now()
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal.addEventListener('abort', abort)
  const timeout = setTimeout(abort, timeoutMs)
  try {
    const resp = await fetch(line.prefix + asset.downloadUrl, {
      headers: { Range: 'bytes=' + start + '-' + end },
      signal: controller.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer'
    })
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/i.exec(resp.headers.get('Content-Range') || '')
    const size = Number(match?.[3])
    const expected = Math.min(end + 1, size) - start
    if (resp.status !== 206 || !match || Number(match[1]) !== start ||
        Number(match[2]) !== Math.min(end, size - 1) ||
        !Number.isSafeInteger(size) || size <= start || size > limit || (total && total !== size) ||
        /text\/|html|json/i.test(resp.headers.get('Content-Type') || '') ||
        (resp.headers.has('Content-Length') && Number(resp.headers.get('Content-Length')) !== expected)) {
      throw new LineError()
    }
    const data = new Uint8Array(await resp.arrayBuffer())
    if (data.length !== expected || (!start && (data[0] !== 80 || data[1] !== 75))) throw new LineError()
    check(controller.signal)
    return { data, total: size, line, start, ms: Math.max(1, performance.now() - clock) }
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
    abort()
  }
}

// 首条可用线路返回后只等一个短窗口，测速数据同时作为续传的首块。
async function choose(asset: UpdateAsset, candidates: readonly Line[], start: number,
                      total: number, signal: AbortSignal, timeoutMs: number): Promise<Part> {
  check(signal)
  const race = new AbortController()
  const abort = () => race.abort()
  signal.addEventListener('abort', abort)
  let timer: ReturnType<typeof setTimeout> | undefined
  const samples: Part[] = []
  try {
    await Promise.all(candidates.map(async line => {
      try {
        const sample = await range(asset, line, start, probeSize, total, race.signal, timeoutMs)
        samples.push(sample)
        if (samples.length === 1) timer = setTimeout(abort, 120)
      } catch { /* 慢线路、非分段响应和异常响应均不参与比较 */ }
    }))
    check(signal)
    if (!samples.length) throw new LineError('连接失败，请检查网络或切换线路后继续')
    const cost = (p: Part) => p.ms / p.data.length * (p.line.id === 'github' ? 0.9 : 1)
    return samples.sort((a, b) => cost(a) - cost(b))[0]
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', abort)
  }
}

async function transfer(asset: UpdateAsset, preference: string, signal: AbortSignal) {
  const previous = await checkpoint()
  check(signal)
  let total = asset.size
  let bytes = 0
  if (previous && previous.name === asset.name && previous.digest === asset.sha256 &&
      (!total || previous.total === total) && previous.total <= limit && previous.total > 0 &&
      previous.bytes > 0 && previous.bytes <= previous.total) {
    total = previous.total
    bytes = previous.bytes
  } else if (previous) await clear()
  check(signal)
  publish({ bytes, total })

  async function append(part: Part, speed: number) {
    check(signal)
    if (part.start !== bytes) throw new IntegrityError()
    const meta: Checkpoint = { name: asset.name, digest: asset.sha256!, total: part.total, bytes: bytes + part.data.length }
    await transaction('readwrite', store => {
      store.put(part.data, bytes)
      return store.put(meta, 'meta')
    })
    check(signal)
    total = meta.total
    bytes = meta.bytes
    publish({ phase: 'downloading', bytes, total, speed, line: part.line.id, message: '' })
  }

  const fixed = lines.find(line => line.id === preference)
  const candidates = fixed ? [fixed] : lines
  const excluded = new Set<Line>()
  // 失败后记住这条线路能承受的上限，避免每次恢复又发出同样的大请求。
  const caps = new Map<Line, number>()
  let retryRound = 0
  let retest = true
  while (!total || bytes < total) {
    check(signal)
    const remaining = candidates.filter(line => !excluded.has(line))
    publish({ phase: 'probing', speed: 0, line: fixed?.id || '',
      message: excluded.size ? '正在从断点尝试其他线路…' : '' })
    const first = remaining.length ? await choose(asset, remaining, bytes, total, signal,
      retryRound ? 10000 : 5000).catch(error => {
        if (!(error instanceof LineError)) throw error
        return undefined
      }) : undefined
    check(signal)
    if (!first) {
      // 只有一条线路能访问时也允许恢复，避免一次网络抖动耗尽全部选择。
      if (retryRound >= 1) throw new LineError(bytes
        ? '暂时无法继续，进度已保留。请稍后继续下载或切换线路。'
        : '暂时无法连接，请稍后重试或切换线路。')
      retryRound++
      // 仅测速大小的请求成功时，最后一轮沿用已经验证可用的大小。
      for (const line of caps.keys()) caps.set(line, probeSize)
      excluded.clear()
      publish({ message: '网络不稳定，正在自动重试…' })
      await new Promise(resolve => setTimeout(resolve, 650))
      continue
    }
    const line = first.line
    await append(first, first.data.length * 1000 / first.ms)
    let last = performance.now()
    let slow = 0
    let block = Math.min(caps.get(line) ?? maxBlock, first.ms > 2400 ? 256 * 1024 : initialBlock)
    let parallel = 1
    // 先确认首个数据块可用，再扩大分片和并发。按顺序提交，失败时从已落盘的字节重新开始。
    while (bytes < total) {
      check(signal)
      const batch = new AbortController()
      const stop = () => batch.abort()
      signal.addEventListener('abort', stop)
      let cursor = bytes
      const pending: Promise<Part | undefined>[] = []
      let failed = false
      let switchLine = false
      try {
        while (bytes < total) {
          check(signal)
          while (pending.length < parallel && cursor < total) {
            const timeout = block <= minBlock ? 12000 : block <= initialBlock ? 8500 : 12000
            pending.push(range(asset, line, cursor, block, total, batch.signal, timeout).catch(() => undefined))
            cursor += block
          }
          const part = await pending.shift()!
          check(signal)
          if (!part) {
            failed = true
            break
          }
          const elapsed = performance.now() - last
          const rate = part.data.length * 1000 / Math.max(part.ms / parallel, elapsed, 1)
          await append(part, state.speed * 0.35 + rate * 0.65)
          last = performance.now()
          if (retryRound) {
            excluded.clear()
            retryRound = 0
          }
          slow = part.ms > 4000 && part.data.length * 1000 / part.ms < 150 * 1024 ? slow + 1 : 0
          if (slow >= 2 && !fixed && retest && remaining.length > 1) {
            retest = false
            switchLine = true
            break
          }
          if (part.ms < 1800 && part.data.length === block) {
            block = Math.min(block * 2, caps.get(line) ?? maxBlock)
          } else if (part.ms > 4500) {
            block = Math.min(caps.get(line) ?? maxBlock, Math.max(minBlock, block / 2))
          }
          parallel = caps.has(line) || slow ? 1 : 2
        }
      } finally {
        signal.removeEventListener('abort', stop)
        stop()
      }
      if (bytes >= total) break
      if (failed && !caps.has(line)) {
        block = minBlock
        caps.set(line, block)
        parallel = 1
        publish({ message: '连接不稳定，正在用小分片续传…', speed: 0 })
        continue
      }
      if (failed || switchLine) {
        excluded.add(line)
        break
      }
    }
  }
  check(signal)
  const file = { ...asset, size: total }
  publish({ phase: 'verifying', speed: 0, asset: file })
  for await (const _ of verified(file, signal)) { /* 逐块校验，不保留整包副本 */ }
  check(signal)
  publish({ phase: 'ready' })
}

async function fail(error: unknown, signal: AbortSignal) {
  if (signal.aborted) return
  if (error instanceof IntegrityError) {
    await clear().catch(() => {})
    if (!signal.aborted) publish({ phase: 'failed', message: error.message, bytes: 0, speed: 0 })
  } else {
    publish({ phase: 'failed', speed: 0, message: error instanceof LineError ? error.message :
      '无法保存下载进度，请检查剩余空间后重试或从 GitHub 下载' })
  }
}

function start(asset: UpdateAsset, preference = 'auto') {
  if (state.phase === 'saving') return
  active?.abort()
  if (!valid(asset) || (preference !== 'auto' && !lines.some(l => l.id === preference))) {
    publish({ ...idle, asset: undefined, phase: 'failed', message: '请重新检查版本和安装包信息' })
    return
  }
  const signal = (active = new AbortController()).signal
  const same = asset.sha256 === state.asset?.sha256 && state.asset?.name === asset.name
  publish({ ...idle, asset: { ...asset }, phase: 'probing', preference, bytes: same ? state.bytes : 0,
    total: asset.size || (same ? state.total : 0), line: preference === 'auto' ? '' : preference })
  void transfer(state.asset!, preference, signal).catch(e => fail(e, signal))
}
function pause() {
  if (state.phase !== 'downloading' && state.phase !== 'probing') return
  active?.abort()
  publish({ phase: 'paused', speed: 0, message: '' })
}
function resume() {
  if (state.asset && (state.phase === 'paused' || state.phase === 'failed')) start(state.asset, state.preference)
}
function switchLine(line: string) {
  if (!state.asset || !['paused', 'downloading', 'probing', 'failed'].includes(state.phase)) return
  if (state.phase === 'paused') publish({ preference: line, line: line === 'auto' ? '' : line })
  else start(state.asset, line)
}
function cancel() {
  if (state.phase === 'saving') return
  active?.abort()
  void clear().catch(() => {})
  publish({ ...idle, asset: undefined })
}
async function save() {
  const asset = state.asset
  if (state.phase !== 'ready' || !asset || !active) return
  const signal = active.signal
  publish({ phase: 'saving', message: '' })
  try {
    await deliverUpdate(asset, verified(asset, signal))
    publish({ phase: 'ready' })
  } catch (error) {
    if (error instanceof IntegrityError) return fail(error, signal)
    publish({ phase: 'ready', message: error instanceof Error ? error.message : '保存失败，请重试' })
  }
}

export const download = { start, pause, resume, switchLine, cancel, save, getState }
