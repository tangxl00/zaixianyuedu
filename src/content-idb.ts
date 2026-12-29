import { storageName } from './account/storage'
// 正文持久化缓存：IndexedDB 单 store，按章 URL 内容寻址。
// 目的：冷启动点书时正文不再 100% 走网络（内存 contentCache 进程重启即失效）。
// 只统计可重新获取的临时章节。目录与正文的统一容量检查由 api 中的 checkReadingCache 执行。
// 读取和预加载失败不阻塞阅读，手动清理必须等到事务成功提交。

import type { ContentResult } from './api'

const DB_NAME = 'zyyue-content'
const DB_VERSION = 1
const STORE = 'chapters'
const MAX_ENTRIES = 500
export const CACHE_LIMIT_MB = 50
export const CACHE_LIMIT_BYTES = CACHE_LIMIT_MB * 1024 * 1024

interface Entry {
  url: string
  value: ContentResult
  at: number
  bytes: number
}

let dbPromise: Promise<IDBDatabase | null> | null = null

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise
  dbPromise = new Promise(resolve => {
    try {
      if (typeof indexedDB === 'undefined') return resolve(null)
      const req = indexedDB.open(storageName(DB_NAME), DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'url' })
      }
      req.onsuccess = () => {
        const db = req.result
        db.onversionchange = () => { db.close(); dbPromise = null; index = null }
        resolve(db)
      }
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}


// 只保留每章的大小与访问时间，避免每次写入都把整库正文读入内存。
type ChapterIndex = Map<string, {bytes: number; at: number}>
let index: Promise<ChapterIndex> | null = null
function getIndex(db: IDBDatabase): Promise<ChapterIndex> {
  if (index) return index
  index = new Promise<ChapterIndex>((resolve, reject) => {
    const entries: ChapterIndex = new Map()
    const tx = db.transaction(STORE)
    const req = tx.objectStore(STORE).openCursor()
    req.onsuccess = () => {
      const cursor = req.result
      if (!cursor) return
      const row = cursor.value as Entry
      const bytes = new Blob([row.value?.content || '']).size
      entries.set(row.url, {bytes, at: row.at})
      cursor.continue()
    }
    tx.oncomplete = () => resolve(entries)
    tx.onabort = () => reject(new Error('缓存统计失败'))
  }).catch(error => { index = null; throw error })
  return index
}

function write(db: IDBDatabase, run: (store: IDBObjectStore) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(new Error('缓存写入失败'))
    try { run(tx.objectStore(STORE)) }
    catch (e) { tx.abort(); reject(e) }
  })
}

export async function idbGetContent(url: string): Promise<ContentResult | null> {
  const db = await openDb()
  if (!db) return null
  try {
    const entry = await new Promise<Entry | undefined>(resolve => {
      const req = db.transaction(STORE).objectStore(STORE).get(url)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(undefined)
    })
    if (!entry?.value) return null
    const meta = (await getIndex(db)).get(url)
    if (meta) meta.at = Date.now()
    return entry.value
  } catch { return null }
}

// 写入、容量检查和清理在 api.ts 中排队进行，防止旧的写入完成后复活已清理的缓存。
export async function idbSetContent(url: string, value: ContentResult): Promise<void> {
  const db = await openDb()
  if (!db) return
  const entries = await getIndex(db)
  const bytes = new Blob([value.content || '']).size
  if (bytes > CACHE_LIMIT_BYTES) return
  const at = Date.now()
  const oldest = !entries.has(url) && entries.size >= MAX_ENTRIES
    ? [...entries].sort((a, b) => a[1].at - b[1].at).slice(0, entries.size + 1 - MAX_ENTRIES)
    : []
  await write(db, store => {
    store.put({url, value, at, bytes})
    for (const [key] of oldest) store.delete(key)
  })
  for (const [key] of oldest) entries.delete(key)
  entries.set(url, {bytes, at})
}

export async function idbClearContent(): Promise<void> {
  const db = await openDb()
  if (!db) throw new Error('正文缓存不可用')
  await write(db, store => store.clear())
  index = Promise.resolve(new Map())
}

export async function idbContentStats(): Promise<{ count: number; bytes: number }> {
  const db = await openDb()
  if (!db) return {count: 0, bytes: 0}
  const entries = await getIndex(db)
  let bytes = 0
  for (const entry of entries.values()) bytes += entry.bytes
  return {count: entries.size, bytes}
}

export async function idbGetKeys():Promise<string[]>{
  const db=await openDb()
  if(!db)return []
  return new Promise(resolve=>{
    const req=db.transaction(STORE).objectStore(STORE).getAllKeys()
    req.onerror=()=>resolve([])
    req.onsuccess=()=>resolve(req.result.map(String).filter(x=>x.startsWith('complete:')).map(x=>x.slice(9)))
  })
}
