import { readBody } from './library'
import { getToc, getContentChain } from './api'
import { loadShelf } from './store'
import type { SplashProgress } from './components/Splash'

// Import only after the session, account namespace and book sources are ready.
export async function warmRecent(progress: SplashProgress) {
  const book = loadShelf().sort((a,b) => (b.lastReadAt || b.addedAt) - (a.lastReadAt || a.addedAt))[0]
  if (!book) return
  if (book.local) {
    progress('正在读取本地原文', 2)
    await readBody(book)
    return
  }
  progress('正在准备《' + book.name + '》', 2)
  const toc = getToc(book.url, book.sourceId)
  if (book.lastReadUrl) {
    await Promise.allSettled([toc, getContentChain(book.lastReadUrl, book.sourceId)])
  } else {
    const first = (await toc).chapters[0]
    if (first) await getContentChain(first.chapterUrl, book.sourceId)
  }
}
