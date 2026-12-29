import { storageName } from './account/storage'
import { unzipSync } from 'fflate'
import { loadShelf, saveShelf, type ShelfBook } from './store'

// 本地原书和离线下载使用独立的数据仓库，网络缓存淘汰绝不涉及原书。
type Store = 'books' | 'downloads' | 'backup'
let connection: Promise<IDBDatabase> | undefined
function database() {
  return connection ||= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(storageName('zyyue-library'), 1)
    req.onupgradeneeded = () => {
      for (const name of ['books','downloads','backup']) req.result.createObjectStore(name)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = req.onblocked = () => reject(new Error('无法打开书库，请检查设备存储'))
  })
}

export async function library<T>(store: Store, action: 'get' | 'put' | 'delete' | 'getAllKeys' | 'getAll', key = '', value?: unknown): Promise<T> {
  const db = await database()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, action === 'put' || action === 'delete' ? 'readwrite' : 'readonly')
    const bucket = tx.objectStore(store)
    const req = action === 'put' ? bucket.put(value, key) :
      action === 'getAllKeys' ? bucket.getAllKeys() : action === 'getAll' ? bucket.getAll() : bucket[action](key)
    tx.oncomplete = () => resolve(req.result as T)
    tx.onabort = () => reject(new Error('本地存储写入失败，请检查剩余空间'))
  })
}

export async function readBody(b: ShelfBook) {
  return b.content || (b.bodyId ? await library<string>('books','get',b.bodyId) : '')
}

export async function storeBody(text: string) {
  if (!text.trim()) throw new Error('书籍内容为空')
  const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
  await library('books','put',id,text)
  return id
}

let migration: Promise<void> | undefined
export function migrateBooks() {
  return migration ||= (async () => {
    for (const old of loadShelf()) {
      if (!old.local || !old.content?.trim()) continue
      const key = await storeBody(old.content)
      const latest = loadShelf()
      const b = latest.find(x => x.url === old.url && x.content === old.content)
      if (b) {
        b.bodyId = key
        delete b.content
        saveShelf(latest)
      }
    }
  })().finally(() => { migration = undefined })
}

function decode(bytes: Uint8Array) {
  const enc = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le'
    : bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8'
  try { return new TextDecoder(enc, { fatal:true }).decode(bytes) }
  catch { return new TextDecoder('gb18030').decode(bytes) }
}

async function epub(bytes: Uint8Array) {
  let size = 0
  const files = unzipSync(bytes,{filter: f => {
    if (!/\.(xml|opf|xhtml|html|htm)$/i.test(f.name)) return false
    if ((size += f.originalSize) > 64 * 1024 * 1024) throw new Error('EPUB 正文过大')
    return true
  }})
  function xml(path: string) {
    if (!files[path]) throw new Error('EPUB 目录或正文缺失')
    return new DOMParser().parseFromString(decode(files[path]),'application/xml')
  }
  const path = xml('META-INF/container.xml').querySelector('rootfile')?.getAttribute('full-path') || ''
  const opf = xml(path)
  const manifest = new Map(Array.from(opf.querySelectorAll('manifest item'), el => [el.getAttribute('id'),el.getAttribute('href')]))
  const chapters: string[] = []
  for (const ref of opf.querySelectorAll('spine itemref')) {
    const link = manifest.get(ref.getAttribute('idref'))
    if (!link || ref.getAttribute('linear') === 'no') continue
    const file = decodeURIComponent(new URL(link,'https://book.invalid/'+path).pathname.slice(1))
    const doc = xml(file)
    const title = doc.querySelector('h1,h2,h3')?.textContent?.trim() || ''
    const lines = Array.from(doc.querySelectorAll('body p, body li, body div'), p => p.tagName.toLowerCase()==='div' && p.querySelector('p,div,li') ? '' : p.textContent?.trim()).filter(Boolean)
    if (lines.length) chapters.push((/^第.+[章节回]/.test(title) ? title : '第'+(chapters.length+1)+'章 '+title)+'\n'+lines.join('\n'))
  }
  if (!chapters.length) throw new Error('未找到可读的 EPUB 文字章节')
  return chapters.join('\n')
}

export async function importBook(file: File, pattern="") {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const content = /\.epub$/i.test(file.name) ? await epub(bytes) : decode(bytes)
  const name = file.name.replace(/\.(txt|epub)$/i,'')
  const url = 'local://' + encodeURIComponent(name)
  const bodyId = await storeBody(content)
  const books = loadShelf()
  const existing = books.find(b => b.url === url)
  if (existing && !existing.content && !existing.bodyId) existing.bodyId = bodyId
  else books.unshift({
    url: existing ? url + '/' + bodyId : url, name:existing ? name+'（副本）' : name,
    titlePattern:/\.txt$/i.test(file.name)?pattern:'',author:'本地导入',coverUrl:'',local:true,bodyId,addedAt:Date.now(),lastReadUrl:'',lastReadName:'',progress:0,lastPage:0
  })
  try { saveShelf(books) } catch(e) { await library('books','delete',bodyId); throw e }
}

export function localHtml(text: string) {
  return text.split('\n').map(s => s.trim()).filter(Boolean).map(s =>
    '<p>'+s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')+'</p>').join('')
}
