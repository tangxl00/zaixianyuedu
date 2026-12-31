import { CHAPTER_TITLE_RE } from '../chapters'
import { fillRemaining, splitOversized } from '../paginate'
import { yieldReaderLayout } from './LayoutYield'

// 排版和语音预取使用同一份标题处理规则。滚动模式直接使用完整正文。
export function chapterBlocks(html: string, showTitle: boolean): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const blocks: string[] = []
  Array.from(doc.body.children).forEach((el, i) => {
    if (el.tagName === 'P' && CHAPTER_TITLE_RE.test((el.textContent || '').trim())) {
      if (!showTitle && i === 0) return
      el.classList.add('chapter-title')
    }
    blocks.push(el.outerHTML)
  })
  return blocks
}

// 每次排版独占一个与正文同样式的 article，允许当前章重排与下一章预排并行。
// 这里只测量；页码、高亮和阅读进度要等真正进入该章后再更新。
export function preparePages(measure: HTMLElement, html: string, blocks: string[], height: number, spread: boolean) {
  const article = document.createElement('article')
  article.className = 'article'
  measure.appendChild(article)
  let cancelled = false
  async function calculate() {
    let frame = performance.now()
    const pieces: string[] = []
    for (const raw of blocks) {
      pieces.push(...splitOversized(raw, article, height))
      if (performance.now() - frame > 14) {
        await yieldReaderLayout()
        if (cancelled) return
        frame = performance.now()
      }
    }
    article.innerHTML = ''
    const single: string[] = []
    let parts: string[] = []
    for (const block of pieces) {
      if (performance.now() - frame > 14) {
        await yieldReaderLayout()
        if (cancelled) return
        frame = performance.now()
      }
      article.insertAdjacentHTML('beforeend', block)
      if (article.scrollHeight <= height || !parts.length) {
        parts.push(block)
        continue
      }
      // 尽量填满页底；标题放不下正文时，将标题一起移到下一页。
      const split = fillRemaining(block, article, height)
      if (!split && parts.length > 1 && parts[parts.length - 1].includes('chapter-title')) {
        const title = parts.pop()!
        single.push(parts.join(''))
        article.innerHTML = title + block
        if (article.scrollHeight <= height) { parts = [title, block]; continue }
        single.push(title)
      } else {
        if (split) parts.push(split.head)
        single.push(parts.join(''))
      }
      parts = [split?.tail ?? block]
      article.innerHTML = parts[0]
    }
    if (parts.length) single.push(parts.join(''))
    if (!single.length) single.push(html)
    if (!spread) return single
    const result: string[] = []
    for (let i = 0; i < single.length; i += 2) {
      result.push('<section>' + single[i] + '</section><section>' + (single[i + 1] || '') + '</section>')
    }
    return result
  }
  return {
    result: calculate().finally(() => article.remove()),
    cancel() { cancelled = true; article.remove() }
  }
}
