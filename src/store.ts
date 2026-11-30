import type { BookInfo, Chapter } from './api'

export interface ShelfBook {
  url: string
  name: string
  author: string
  coverUrl: string
  lastReadUrl: string
  lastReadName: string
  progress: number
  addedAt: number
}

const SHELF_KEY = 'zyyue.shelf.v1'
const SETTINGS_KEY = 'zyyue.settings.v1'

export interface Settings {
  fontSize: number
  lineHeight: number
  theme: 'paper' | 'sepia' | 'night'
  invertChapter: boolean
}

export const defaultSettings: Settings = {
  fontSize: 18,
  lineHeight: 1.8,
  theme: 'paper',
  invertChapter: false
}

export function loadShelf(): ShelfBook[] {
  try {
    const raw = localStorage.getItem(SHELF_KEY)
    return raw ? (JSON.parse(raw) as ShelfBook[]) : []
  } catch (e) {
    return []
  }
}

export function saveShelf(books: ShelfBook[]): void {
  localStorage.setItem(SHELF_KEY, JSON.stringify(books))
}

export function addToShelf(book: BookInfo | { name: string; author: string; coverUrl: string; bookUrl: string }): ShelfBook[] {
  const books = loadShelf()
  const url = (book as BookInfo).bookUrl || (book as { bookUrl: string }).bookUrl
  if (!books.some(b => b.url === url)) {
    books.unshift({
      url,
      name: book.name,
      author: book.author || '',
      coverUrl: book.coverUrl || '',
      lastReadUrl: '',
      lastReadName: '',
      progress: 0,
      addedAt: Date.now()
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

export function updateProgress(url: string, chapter: Chapter, progress: number): void {
  const books = loadShelf()
  const idx = books.findIndex(b => b.url === url)
  if (idx >= 0) {
    books[idx].lastReadUrl = chapter.chapterUrl
    books[idx].lastReadName = chapter.chapterName
    books[idx].progress = progress
    saveShelf(books)
  }
}

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    return raw ? { ...defaultSettings, ...JSON.parse(raw) } : defaultSettings
  } catch (e) {
    return defaultSettings
  }
}

export function saveSettings(s: Settings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(s))
}
