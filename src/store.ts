import type { BookInfo, Chapter } from './api'

export interface ShelfBook {
  url: string
  // 加入书架时记录书源 id，避免历史书籍 URL 无法反查时误用默认源规则解析。
  sourceId?: string
  name: string
  author: string
  coverUrl: string
  lastReadUrl: string
  lastReadName: string
  // 精确到章内第几页（0 基）。续读时据此定位到上次阅读页。
  lastPage: number
  progress: number
  addedAt: number
  local?: boolean
  content?: string // 旧版正文，迁移成功后移除
  bodyId?: string
  pinned?: boolean
  order?:number
  titlePattern?:string
  updatedAt?:number
  finished?:boolean
  offset?: number
  scrollRatio?: number
  // 更新检测：加入书架时记录的目录章节总数（用于判断非完本是否有新章）。
  totalChapters?: number
  // 上次检测到的最新章节名，供「有更新」提示对比。
  lastKnownChapter?: string
  // 是否有新章节未读（点击阅读或进入详情后清除）。
  hasUpdate?: boolean
  // 上次检测时间戳，用于节流。
  lastCheckAt?: number
  // 最近一次阅读时间：开屏预热据此选中续读书，兼容旧存档时回退 addedAt。
  lastReadAt?: number
  // 书架分组：追更 / 已完本 / 待读 / 自定义，缺省视为「未分组」。
  group?: string
}

const SHELF_KEY = 'zyyue.shelf.v1'
const SETTINGS_KEY = 'zyyue.settings.v4'
const LEGACY_SETTINGS_KEY = 'zyyue.settings.v3'
const SOURCES_KEY = 'zyyue.sources.v1'
const SEARCH_HISTORY_KEY = 'zyyue.searchHistory.v1'
const READ_HISTORY_KEY = 'zyyue.readHistory.v1'
const DISCOVER_SOURCE_KEY = 'zyyue.discoverSource.v1'
const READ_STATS_KEY = 'zyyue.readStats.v1'
const NOTES_KEY = 'zyyue.notes.v1'

// 爱阅记同款九种翻页模式：仿真 / 上下滑动(分章) / 上下滑动(连续) /
// 左右覆盖 / 左右平移 / 上下覆盖 / 上下平移 / 渐进淡出 / 无动画。
export type PageMode =
  | 'simulate' | 'scrollChapter' | 'scrollContinuous'
  | 'cover' | 'slide' | 'coverVertical' | 'slideVertical'
  | 'fade' | 'none'
// 爱阅记 12 套主题配色（取自 iReadNote themes.ict），旧 key 保留兼容历史存档
export type ThemeName =
  | 'white' | 'blue' | 'orange' | 'night' | 'colorful'
  | 'green' | 'teal' | 'brown' | 'gray' | 'graywhite' | 'deepcyan' | 'apricot'
  | 'paper' | 'sepia' | 'pink'
export type FontName = 'sans' | 'serif' | 'kai' | 'fangsong'

export interface Settings {
  fontSize: number
  lineHeight: number
  fontName: FontName
  theme: ThemeName
  invertChapter: boolean
  brightness: number
  pageMode: PageMode
  globalNight: boolean
  shelfMode: 'grid' | 'list'
  columns: number
  sortBy: 'manual' | 'added' | 'name' | 'recent' | 'updated'
  immersive: boolean
  padX: number
  fontWeight: number
  // 爱阅记「修改阅读布局配置」参数
  titleSize: number        // 大标题字号
  titleBold: number        // 大标题加粗档位（0 / 1 / 2）
  letterSpacing: number    // 正文字间距（px）
  padTop: number           // 正文上边距（px，叠加在状态栏避让之上）
  paraGap: number          // 正文段间距（px）
  textAlign: 'left' | 'justify'  // 正文对齐：左对齐（默认，字距均匀）/ 两端对齐（可选）
  firstLineIndent: number  // 首行缩进字数：0 / 1 / 2
  showTitle: boolean       // 首页显示章节标题
  showStatusBar: boolean   // 状态栏常显（保留顶部安全区）
  // 爱阅记 6 套阅读布局预设：超大/常规/简洁/超紧凑/竖排/无
  layoutPreset: string
  // 追更提醒：检测到新章节时发系统通知（前台轮询，不增加服务端抓取负担）。
  updateNotify: boolean
  // 自动翻页：间隔秒数，0 表示关闭。
  autoFlipSeconds: number
  // 音量键翻页：实体音量 +/- 键翻下一页/上一页。
  volumeKeyFlip: boolean
  // 云端同步码：6-16 位大写字母数字，空串表示未启用。
  syncCode: string
  nightMode: 'manual'|'system'
  nightTheme:ThemeName
  dailyGoal:number
  txtTitle:string
  padRight:number
  titleGap:number
  color:string
  paper:string
  customFont:string
  scriptMode:'normal'|'simple'|'traditional'
  replaceRules:string
  dictionary:string
  dragThreshold:number
  flipMs:number
  tapZones:string[]
  protectTap:boolean
  showClock:boolean
  showPower:boolean
  showPercent:boolean
  showChapter:boolean
  showNav:boolean
  spread:boolean
  speakParagraph:boolean
}

export const defaultSettings: Settings = {
  fontSize: 18,
  lineHeight: 1.7,
  fontName: 'serif',
  theme: 'sepia',
  invertChapter: false,
  brightness: 1,
  pageMode: 'simulate',
  globalNight: false,
  shelfMode: 'grid',
  columns: 3,
  sortBy: 'recent',
  immersive: false, padX: 22, fontWeight: 400,
  titleSize: 24,
  titleBold: 1,
  letterSpacing: 0,
  padTop: 10,
  paraGap: 12,
  textAlign: 'left',
  firstLineIndent: 2,
  showTitle: true,
  showStatusBar: true,
  layoutPreset: '常规',
  updateNotify: false,
  autoFlipSeconds: 0,
  volumeKeyFlip: false,
  syncCode: '',nightMode:'manual',nightTheme:'night',
  dailyGoal:30,txtTitle:'',padRight:-1,titleGap:18,color:'',paper:'',customFont:'',
  scriptMode:'normal',replaceRules:'',dictionary:'',dragThreshold:42,flipMs:280,
  tapZones:Array(3).fill(['prev','menu','next']).flat(),protectTap:false,
  showClock:false,showPower:false,showPercent:true,showChapter:true,showNav:true,spread:true,speakParagraph:false
}

export interface ReadRecord {
  bookUrl: string
  bookName: string
  chapterUrl: string
  chapterName: string
  time: number
  progress: number
  page: number
}

function readJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? { ...(fallback as object), ...JSON.parse(raw) } as T : fallback
  } catch (e) {
    return fallback
  }
}

function readArray<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) as T[] : []
  } catch (e) {
    return []
  }
}

export function loadShelf(): ShelfBook[] {
  return readArray<ShelfBook>(SHELF_KEY)
}

export function saveShelf(books: ShelfBook[]): void {
  // 写入失败时保留原值。仅允许回收可重新获取的目录和搜索快照。
  const raw = JSON.stringify(books)
  try { localStorage.setItem(SHELF_KEY, raw) }
  catch {
    localStorage.removeItem('zyyue.diskCache.v1')
    localStorage.removeItem('zyyue.discoverSearch.v1')
    try { localStorage.setItem(SHELF_KEY, raw) }
    catch { throw new Error('书架保存失败，原数据已保留。请释放存储空间后重试。') }
  }
}

export function addToShelf(book: BookInfo | { name: string; author: string; coverUrl: string; bookUrl: string } | ShelfBook): ShelfBook[] {
  const books = loadShelf()
  const url = (book as ShelfBook).url || (book as BookInfo).bookUrl || (book as { bookUrl: string }).bookUrl
  if (!books.some(b => b.url === url)) {
    books.unshift({
      url,
      sourceId: (book as ShelfBook).sourceId || '',
      name: book.name,
      author: book.author || '',
      coverUrl: book.coverUrl || '',
      lastReadUrl: '',
      lastReadName: '',
      lastPage: 0,
      progress: 0,
      addedAt: Date.now(),
      local: (book as ShelfBook).local,
      content: (book as ShelfBook).content
    })
    saveShelf(books)
  }
  return books
}

export function removeFromShelf(url: string): ShelfBook[] {
  const books = loadShelf().filter(b => b.url !== url)
  saveShelf(books)
  return books
}

// 阅读器换源：把书架上原书条目覆盖为切换后的新书源，保留加入时间与进度。
// 这样退出阅读再从书架打开时，读到的是新书源而非原书源。
export function switchShelfSource(oldUrl: string, next: {
  url: string
  sourceId: string
  name: string
  author: string
  coverUrl: string
  lastReadUrl: string
  lastReadName: string
  progress: number
  lastPage: number
}): void {
  const books = loadShelf()
  const idx = books.findIndex(b => b.url === oldUrl)
  if (idx < 0) return
  const origin = books[idx]
  const merged: ShelfBook = {
    ...origin,
    url: next.url,
    sourceId: next.sourceId,
    name: next.name || origin.name,
    author: next.author || origin.author,
    coverUrl: next.coverUrl || origin.coverUrl,
    lastReadUrl: next.lastReadUrl || origin.lastReadUrl,
    lastReadName: next.lastReadName || origin.lastReadName,
    progress: next.progress,
    lastPage: next.lastPage
  }
  // 新书源若已在书架中，先移除重复条目，避免同书两本。
  const dup = books.findIndex((b, i) => i !== idx && b.url === next.url)
  if (dup >= 0) books.splice(dup, 1)
  const target = books.findIndex(b => b.url === oldUrl)
  if (target < 0) return
  books[target] = merged
  saveShelf(books)
  saveNotes(loadNotes().map(n => n.bookUrl === oldUrl ? {
    ...n, bookUrl: next.url,
    chapterUrl: n.chapterUrl === origin.lastReadUrl ? next.lastReadUrl : n.chapterUrl
  } : n))
}

export function updateProgress(url: string, chapter: Chapter, progress: number, page = 0, offset?: number, scrollRatio?: number): void {
  const books = loadShelf()
  const idx = books.findIndex(b => b.url === url)
  const name = books[idx]?.name || ''
  if (idx >= 0) {
    books[idx].offset = offset
    books[idx].scrollRatio = scrollRatio
    books[idx].lastReadUrl = chapter.chapterUrl
    books[idx].lastReadName = chapter.chapterName
    books[idx].lastPage = page
    books[idx].progress = progress
    books[idx].lastReadAt = Date.now()
    try { saveShelf(books) } catch { window.dispatchEvent(new Event('storage-full')); return }
  }
  try { addReadHistory({
    bookUrl: url,
    bookName: name,
    chapterUrl: chapter.chapterUrl,
    chapterName: chapter.chapterName,
    time: Date.now(),
    progress,
    page
  }) } catch { window.dispatchEvent(new Event("storage-full")) }
}

// 记录书架书籍的章节快照（加入书架 / 打开详情时调用），作为更新检测基线。
export function markChapterBaseline(url: string, total: number, lastChapter: string): void {
  const books = loadShelf()
  const i = books.findIndex(b => b.url === url)
  if (i < 0) return
  if (books[i].totalChapters === undefined || total >= (books[i].totalChapters || 0)) {
    books[i].totalChapters = total
    books[i].lastKnownChapter = lastChapter
  }
  books[i].lastCheckAt = Date.now()
  saveShelf(books)
}

// 更新检测写入：有新章则置位角标。
export function markBookUpdate(url: string, total: number, lastChapter: string, hasUpdate: boolean): void {
  const books = loadShelf()
  const i = books.findIndex(b => b.url === url)
  if (i < 0) return
  books[i].totalChapters = total
  books[i].lastKnownChapter = lastChapter
  books[i].lastCheckAt = Date.now()
  if(hasUpdate)books[i].updatedAt=Date.now()
  books[i].hasUpdate = hasUpdate || !!books[i].hasUpdate
  saveShelf(books)
}

// 清除更新角标：进入阅读时调用。
export function clearBookUpdate(url: string): void {
  const books = loadShelf()
  const i = books.findIndex(b => b.url === url)
  if (i < 0 || !books[i].hasUpdate) return
  books[i].hasUpdate = false
  saveShelf(books)
}

// 书源启用状态：id -> enabled。未配置的源使用 registry 的 enabledDefault。
export function loadSourceEnabled(): Record<string, boolean> {
  return readJSON<Record<string, boolean>>(SOURCES_KEY, {})
}

export function saveSourceEnabled(map: Record<string, boolean>): void {
  localStorage.setItem(SOURCES_KEY, JSON.stringify(map))
}

export function loadSettings(): Settings {
  type LegacySettings = Omit<Settings, 'nightMode'> & {
    nightMode?: Settings['nightMode'] | 'clock'
    autoResume?: boolean
    nightFrom?: string
    nightTo?: string
    haptic?: boolean
  }
  const current = readJSON<LegacySettings>(SETTINGS_KEY, { ...defaultSettings })
  const firstLoad = !localStorage.getItem(SETTINGS_KEY)
  // 从 v2 迁移：保留阅读偏好，书架强制回到宫格三列（列数由布局固定，不再读旧 columns）
  if (firstLoad) {
    const legacyRaw = localStorage.getItem(LEGACY_SETTINGS_KEY)
    if (legacyRaw) {
      try {
        const legacy = JSON.parse(legacyRaw) as Partial<Settings>
        Object.assign(current, { ...legacy, shelfMode: 'grid', columns: 3, sortBy: legacy.sortBy || 'added' })
      } catch (e) { /* ignore */ }
    }
  }
  // 移除旧版自动续读、触感和定时选项，保留当前昼夜状态与书架中的阅读位置。
  const {autoResume, nightFrom, nightTo, haptic, nightMode, ...rest} = current
  const settings: Settings = {...defaultSettings, ...rest, nightMode: nightMode === 'system' ? 'system' : 'manual'}
  if (firstLoad || nightMode === 'clock' || [autoResume, nightFrom, nightTo, haptic].some(v => v !== undefined)) {
    try { saveSettings(settings) } catch { /* 旧数据迁移前可能没有空间 */ }
  }
  return settings
}

export function saveSettings(s: Settings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s))
  window.dispatchEvent(new Event('zyyue-settings'))
}

// 发现页选中的书源：跨界面持久化。点书籍进详情再返回时保持用户选择，不回退默认源。
// 返回空串表示从未选择，由调用方用 ALL_SOURCES[0] 兜底。
export function loadDiscoverSource(): string {
  try { return localStorage.getItem(DISCOVER_SOURCE_KEY) || '' } catch { return '' }
}
export function saveDiscoverSource(id: string): void {
  try { localStorage.setItem(DISCOVER_SOURCE_KEY, id) } catch { /* ignore */ }
}

// 发现页搜索快照：从搜索结果点进详情再返回时，直接还原搜索结果界面，避免丢失搜索状态。
const DISCOVER_SEARCH_KEY = 'zyyue.discoverSearch.v1'
export interface DiscoverSearchSnapshot {
  query: string
  results: import('./api').SearchBook[]
  filter: string
  sourceId: string
  at: number
}
export function saveDiscoverSearch(s: DiscoverSearchSnapshot): void {
  try { localStorage.setItem(DISCOVER_SEARCH_KEY, JSON.stringify(s)) } catch { /* ignore */ }
}
export function loadDiscoverSearch(): DiscoverSearchSnapshot | null {
  try {
    const raw = localStorage.getItem(DISCOVER_SEARCH_KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as DiscoverSearchSnapshot
    // 超过 30 分钟的旧快照不再还原，避免展示过期结果
    if (!s?.query || !Array.isArray(s.results) || Date.now() - s.at > 30 * 60 * 1000) return null
    return s
  } catch { return null }
}
export function clearDiscoverSearch(): void {
  try { localStorage.removeItem(DISCOVER_SEARCH_KEY) } catch { /* ignore */ }
}

export function loadSearchHistory(): string[] {
  return readArray<string>(SEARCH_HISTORY_KEY)
}

export function addSearchHistory(key: string): string[] {
  const q = key.trim()
  if (!q) return loadSearchHistory()
  const list = [q, ...loadSearchHistory().filter(x => x !== q)].slice(0, 20)
  localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(list))
  return list
}

export function clearSearchHistory(): void {
  localStorage.removeItem(SEARCH_HISTORY_KEY)
}

export function loadReadHistory(): ReadRecord[] {
  return readArray<ReadRecord>(READ_HISTORY_KEY)
}

export function addReadHistory(rec: ReadRecord): void {
  // 同一本书只保留最新一条阅读记录（最新章节）
  const list = [rec, ...loadReadHistory().filter(x => x.bookUrl !== rec.bookUrl)].slice(0, 100)
  localStorage.setItem(READ_HISTORY_KEY, JSON.stringify(list))
}

export function clearReadHistory(): void {
  localStorage.removeItem(READ_HISTORY_KEY)
}

export function clearCache(): number {
  const keys = ['searchHistory.v1', 'readHistory.v1']
  let count = 0
  keys.forEach(k => {
    const full = 'zyyue.' + k
    if (localStorage.getItem(full)) count++
    localStorage.removeItem(full)
  })
  return count
}

// ===== 阅读统计 =====
// 按天与按书聚合，只存汇总值不存明细，避免长期使用撑爆 localStorage。
export interface ReadStats {
  // YYYY-MM-DD -> 当日阅读秒数
  listening?:Record<string,number>
  days: Record<string, number>
  // bookUrl -> 累计阅读秒数
  books: Record<string, number>
  // bookUrl -> 书名（统计页展示用）
  bookNames: Record<string, string>
  totalSeconds: number
  // 最近一次写入时间，阅读器据此决定是否需要落盘
  updatedAt: number
}

export function loadReadStats(): ReadStats {
  return readJSON<ReadStats>(READ_STATS_KEY, { days: {}, books: {}, bookNames: {}, totalSeconds: 0, updatedAt: 0 })
}

export function addReadingTime(bookUrl: string, bookName: string, seconds: number, listening=false): void {
  if (!bookUrl || !Number.isFinite(seconds) || seconds <= 0) return
  const s = loadReadStats()
  const d = new Date()
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  if(listening){s.listening||={};s.listening[day]=(s.listening[day]||0)+seconds}
  s.days[day] = (s.days[day] || 0) + seconds
  s.books[bookUrl] = (s.books[bookUrl] || 0) + seconds
  if (bookName) s.bookNames[bookUrl] = bookName
  s.totalSeconds += seconds
  s.updatedAt = Date.now()
  // 只保留最近 400 天，防止长期累积过大
  const keys = Object.keys(s.days).sort()
  if (keys.length > 400) keys.slice(0, keys.length - 400).forEach(k => { delete s.days[k] })
  try { localStorage.setItem(READ_STATS_KEY, JSON.stringify(s)) } catch { /* ignore */ }
}

export function clearReadStats(): void {
  try { localStorage.removeItem(READ_STATS_KEY) } catch { /* ignore */ }
}

// ===== 划线笔记 =====
export type NoteColor = 'yellow' | 'green' | 'blue' | 'pink'

export interface Note {
  offset?:number
  bookmark?: {page:number;offset?:number;ratio?:number}
  id: string
  bookUrl: string
  bookName: string
  chapterUrl: string
  chapterName: string
  // 选中的正文（用于高亮匹配与笔记详情展示）
  text: string
  // 用户想法，可为空（纯划线）
  comment: string
  color: NoteColor
  createdAt: number
}

export function loadNotes(): Note[] {
  return readArray<Note>(NOTES_KEY)
}

export function saveNotes(notes: Note[]): void {
  localStorage.setItem(NOTES_KEY, JSON.stringify(notes))
}

export function addNote(note: Omit<Note, 'id' | 'createdAt'>): Note[] {
  const notes: Note[] = [{
    ...note,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now()
  }, ...loadNotes()]
  saveNotes(notes)
  return notes
}

export function updateNote(id: string, patch: Partial<Note>): Note[] {
  const notes = loadNotes().map(n => n.id === id ? { ...n, ...patch } : n)
  saveNotes(notes)
  return notes
}

export function removeNote(id: string): Note[] {
  const notes = loadNotes().filter(n => n.id !== id)
  saveNotes(notes)
  return notes
}

export function getChapterNotes(bookUrl: string, chapterUrl: string): Note[] {
  return loadNotes().filter(n => n.bookUrl === bookUrl && n.chapterUrl === chapterUrl && !n.bookmark)
}

// ===== 书架分组 =====
export const SHELF_GROUPS = ['追更', '已完本', '待读'] as const

export function setBookGroup(url: string, group: string): ShelfBook[] {
  const books = loadShelf().map(b => b.url === url ? { ...b, group: group || undefined } : b)
  saveShelf(books)
  return books
}

// ===== 云端书架同步（同步码快照）=====
export interface SyncSnapshot {
  v: 1
  at: number
  shelf: ShelfBook[]
  history: ReadRecord[]
  stats: ReadStats
  notes: Note[]
}

export function buildSyncSnapshot(): SyncSnapshot {
  return {
    v: 1,
    at: Date.now(),
    shelf: loadShelf().map(({ bodyId, content, ...book }) => book),
    history: loadReadHistory(),
    stats: loadReadStats(),
    notes: loadNotes()
  }
}

// 合并策略：以 bookUrl / 记录主键去重，按 lastRead / createdAt 取较新者；
// 本地独有项保留，云端独有项并入，保证「换机恢复」不会丢任何一侧数据。
export function applySyncSnapshot(s: SyncSnapshot,prefer:'newest'|'local'|'remote'='newest'): void {
  if (!s || s.v !== 1) throw new Error('不支持的同步数据版本')
  // 书架：按 url 合并，取 addedAt / lastReadAt 较新者
  const shelfMap = new Map<string, ShelfBook>()
  for (const b of loadShelf()) shelfMap.set(b.url, b)
  for (const b of (s.shelf || [])) {
    const cur = shelfMap.get(b.url)
    if (!cur || prefer==='remote' || (prefer==='newest' && (b.lastReadAt || b.addedAt || 0) > (cur.lastReadAt || cur.addedAt || 0))) {
      shelfMap.set(b.url, { ...b, bodyId: b.bodyId || cur?.bodyId, content: cur?.content || b.content })
    } else if (cur.local && b.bodyId) {
      // 恢复原文不应回退已同步的较新进度。
      shelfMap.set(b.url, { ...cur, bodyId: b.bodyId })
    }
  }
  saveShelf([...shelfMap.values()])
  // 阅读记录：按 bookUrl+chapterUrl 合并，取较新
  const hMap = new Map<string, ReadRecord>()
  for (const r of loadReadHistory()) hMap.set(r.bookUrl, r)
  for (const r of (s.history || [])) {
    const k = r.bookUrl
    const cur = hMap.get(k)
    if (!cur || prefer==='remote'||(prefer==='newest' && (r.time || 0) > (cur.time || 0))) hMap.set(k, r)
  }
  localStorage.setItem(READ_HISTORY_KEY, JSON.stringify([...hMap.values()].sort((a,b) => b.time - a.time).slice(0, 100)))
  // 阅读统计：按天/按书取较大值，避免重复计时
  const local = loadReadStats()
  const remote = s.stats || { days: {}, books: {}, bookNames: {}, totalSeconds: 0, updatedAt: 0 }
  const merged: ReadStats = {
    days: { ...remote.days }, listening:{...remote.listening},
    books: { ...remote.books },
    bookNames: { ...remote.bookNames, ...local.bookNames },
    totalSeconds: Math.max(local.totalSeconds || 0, remote.totalSeconds || 0),
    updatedAt: Date.now()
  }
  for(const [k,v] of Object.entries(local.listening||{}))merged.listening![k]=Math.max(v,merged.listening![k]||0)
  for (const [k, v] of Object.entries(local.days || {})) merged.days[k] = Math.max(v, merged.days[k] || 0)
  for (const [k, v] of Object.entries(local.books || {})) merged.books[k] = Math.max(v, merged.books[k] || 0)
  localStorage.setItem(READ_STATS_KEY, JSON.stringify(merged))
  // 笔记：按 id 合并，取 updatedAt 较新者
  const nMap = new Map<string, Note>()
  for (const n of loadNotes()) nMap.set(n.id, n)
  for (const n of (s.notes || [])) {
    const cur = nMap.get(n.id)
    if (!cur || prefer==='remote'||(prefer==='newest' && (n.createdAt || 0) > (cur.createdAt || 0))) nMap.set(n.id, n)
  }
  saveNotes([...nMap.values()])
}

// 生成同步码：12 位大写字母数字，去掉易混淆的 0/O/1/I。
export function generateSyncCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = new Uint8Array(12)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  return Array.from(bytes, b => alphabet[b % alphabet.length]).join('')
}
