import type { Chapter } from './api'

export interface LocalChapter extends Chapter {
  content?: string
}

// 章节标题识别：除「第X章/回/卷/部」外，补充 楔子/序章/番外/尾声/纯数字编号。
// 供本地书籍章节切分与正文标题样式共用，避免两处正则不一致。
export const CHAPTER_TITLE_RE = /^(?:第[零一二三四五六七八九十百千万两\d]+[章节回卷部][^。]{0,40}|楔子|序章|序[幕]|番外(?:篇)?[一二三四五六七八九十\d]*|尾声|终章|后记|前言|引子|\d+[.、．])/

export function parseLocalChapters(text: string, base: string): LocalChapter[] {
  const lines = text.replace(/\r/g, '').split('\n')
  const chapters: LocalChapter[] = []
  let title = '第一章'
  let buf: string[] = []
  const flush = () => {
    if (!buf.length || !buf.join('').trim()) { buf=[]; return }
    chapters.push({ chapterName: title, chapterUrl: base + '#' + chapters.length, content: buf.join('\n') })
    buf = []
  }
  for (const line of lines) {
    const m = line.trim().match(CHAPTER_TITLE_RE)
    if (m) {
      flush()
      title = m[0]
    } else {
      // 控制无章节超长 TXT 单次排版规模。
      if (buf.length >= 500) { flush(); title = '续读 '+(chapters.length+1) }
      for (let i = 0; i < Math.max(1,line.length); i += 16000) {
        if (i) { flush(); title = '续读 '+(chapters.length+1) }
        buf.push(line.slice(i,i+16000))
      }
    }
  }
  flush()
  if (!chapters.length) chapters.push({ chapterName: '正文', chapterUrl: base + '#0', content: text })
  return chapters
}
