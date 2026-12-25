// 正文持久化缓存：IndexedDB 单 store，按章 URL 内容寻址。
// 目的：冷启动点书时正文不再 100% 走网络（内存 contentCache 进程重启即失效）。
// 容量硬约束：最多 500 章且总量 < 50MB，超限按最久未访问淘汰，避免重演「占用近 1GB」。
// 所有操作失败静默：缓存不可用不影响正常阅读。

import type { ContentResult } from './api'

const DB_NAME = 'zyyue-content'
const DB_VERSION = 1
const STORE = 'chapters'
const MAX_ENTRIES = 500
const MAX_BYTES = 50 * 1024 * 1024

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
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'url' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
  return dbPromise
}

function byteSize(text: string): number {
  // 粗略按 UTF-8 估算：中文 3 字节，ASCII 1 字节。
  let n = 0
  for (let i = 0; i < text.length; i++) n += text.charCodeAt(i) < 128 ? 1 : 3
  return n
}

function allEntries(db: IDBDatabase): Promise<Entry[]> {
  return new Promise(resolve => {
    try {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll()
      req.onsuccess = () => resolve((req.result || []) as Entry[])
      req.onerror = () => resolve([])
    } catch { resolve([]) }
  })
}

function putEntry(db: IDBDatabase, e: Entry): Promise<void> {
  return new Promise(resolve => {
    try {
      const req = db.transaction(STORE, 'readwrite').objectStore(STORE).put(e)
      req.onsuccess = () => resolve()
      req.onerror = () => resolve()
    } catch { resolve() }
  })
}

function delEntry(db: IDBDatabase, url: string): Promise<void> {
  return new Promise(resolve => {
    try {
      const req = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(url)
      req.onsuccess = () => resolve()
      req.onerror = () => resolve()
    } catch { resolve() }
  })
}

// LRU 淘汰：先按数量（500），再按总量（50MB），都按 at 升序淘汰最久未访问。
async function evict(db: IDBDatabase): Promise<void> {
  const entries = await allEntries(db)
  let over = entries.length > MAX_ENTRIES
  let total = entries.reduce((s, e) => s + (e.bytes || 0), 0)
  if (total <= MAX_BYTES && !over) return
  const sorted = [...entries].sort((a, b) => a.at - b.at)
  for (const e of sorted) {
    if (!over && total <= MAX_BYTES) break
    await delEntry(db, e.url)
    total -= e.bytes || 0
    if (entries.length > MAX_ENTRIES) entries.length--
    over = entries.length > MAX_ENTRIES
  }
}

export async function idbGetContent(url: string): Promise<ContentResult | null> {
  const db = await openDb()
  if (!db) return null
  try {
    const entry = await new Promise<Entry | undefined>(resolve => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(url)
      req.onsuccess = () => resolve(req.result as Entry | undefined)
      req.onerror = () => resolve(undefined)
    })
    if (!entry || !entry.value) return null
    // 更新访问时间（LRU）
    void putEntry(db, { ...entry, at: Date.now() })
    return entry.value
  } catch { return null }
}

export async function idbSetContent(url: string, value: ContentResult): Promise<void> {
  const db = await openDb()
  if (!db) return
  try {
    const bytes = byteSize(value.content || '')
    if (bytes > MAX_BYTES) return
    await putEntry(db, { url, value, at: Date.now(), bytes })
    await evict(db)
  } catch { /* 缓存失败不影响阅读 */ }
}

export async function idbClearContent(): Promise<number> {
  const db = await openDb()
  if (!db) return 0
  try {
    const entries = await allEntries(db)
    await new Promise<void>(resolve => {
      const req = db.transaction(STORE, 'readwrite').objectStore(STORE).clear()
      req.onsuccess = () => resolve()
      req.onerror = () => resolve()
    })
    return entries.length
  } catch { return 0 }
}

export async function idbContentStats(): Promise<{ count: number; bytes: number }> {
  const db = await openDb()
  if (!db) return { count: 0, bytes: 0 }
  const entries = await allEntries(db)
  return { count: entries.length, bytes: entries.reduce((s, e) => s + (e.bytes || 0), 0) }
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
