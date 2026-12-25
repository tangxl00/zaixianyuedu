// 把超高段落按中文标点拆成句子级小块，避免单个长段落撑破一屏。
// 测量在 article 内进行，与 page-sheet 完全同构；红线：正文任何情况不越出内容区。
export function splitOversized(raw: string, box: HTMLElement, limit: number): string[] {
  box.innerHTML = ''
  box.insertAdjacentHTML('beforeend', raw)
  // 只按高度判断：短段落（<300字）在大字号下同样会超高，字数短路会让末行落入裁剪区。
  if (box.scrollHeight <= limit) return [raw]
  const wrap = document.createElement('div')
  wrap.innerHTML = raw
  const el = wrap.firstElementChild as HTMLElement | null
  if (!el || el.tagName !== 'P') return [raw]
  // 在真实 DOM 上按可用高度二分切片。保留标点、内联标记和转义的原文。
  const total=(el.textContent||'').length
  const chunks:string[]=[]
  for(let from=0;from<total;){
    const probe=el.cloneNode(false) as HTMLElement
    if(from)probe.classList.add('p-continuation')
    box.replaceChildren(probe)
    let lo=from+1,hi=total
    while(lo<hi){
      const mid=Math.ceil((lo+hi)/2)
      probe.replaceChildren(sliceParagraph(el,from,mid))
      if(box.scrollHeight<=limit)lo=mid
      else hi=mid-1
    }
    if(lo<total && /[\uDC00-\uDFFF]/.test(el.textContent![lo]))lo=lo>from+1?lo-1:lo+1
    probe.replaceChildren(sliceParagraph(el,from,lo))
    chunks.push(probe.outerHTML)
    from=lo
  }
  return chunks.length?chunks:[raw]
}

// 把「放不进当前页剩余空间」的段落按行拆开：前段填满当前页，后段作为续段进下一页。
// 旧逻辑把整段挪到下一页，导致当前页底部出现大片空白（用户反馈的「布局不稳」）。
export function locateTextPoint(el: HTMLElement, k: number): { node: Node; offset: number } {
  const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let remaining = k
  let last: { node: Node; offset: number } = { node: el, offset: 0 }
  let n: Node | null = walker.nextNode()
  while (n) {
    const len = (n.nodeValue || '').length
    if (remaining <= len) return { node: n, offset: remaining }
    remaining -= len
    last = { node: n, offset: len }
    n = walker.nextNode()
  }
  return last
}

// 用 Range 切片，保留 <mark> 笔记高亮等内联结构；head=[0,k)，tail=[k,total)。
export function sliceParagraph(el: HTMLElement, from: number, to: number): DocumentFragment {
  const a = locateTextPoint(el, from)
  const b = locateTextPoint(el, to)
  const range = el.ownerDocument.createRange()
  range.setStart(a.node, a.offset)
  range.setEnd(b.node, b.offset)
  return range.cloneContents()
}

export function fillRemaining(block: string, article: HTMLElement, limit: number): { head: string; tail: string } | null {
  const wrap = document.createElement('div')
  wrap.innerHTML = block
  const el = wrap.firstElementChild as HTMLElement | null
  if (!el || el.tagName !== 'P' || el.classList.contains('chapter-title')) return null
  const total = (el.textContent || '').length
  if (total < 4) return null
  // article 末尾是刚插入的完整段落；先摘掉，读完当前页已用高度再放探针。
  const mounted = article.lastElementChild as HTMLElement | null
  if (!mounted) return null
  mounted.remove()
  const base = article.scrollHeight
  const room = limit - base
  if (room < 24) return null // 不足一行，拆了反而出现半行空白

  const build = (k: number, tail: boolean, probe: boolean) => {
    const out = el.cloneNode(false) as HTMLElement
    if (tail) {
      const cls = (out.className || '').split(/\s+/).filter(Boolean)
      if (!cls.includes('p-continuation')) cls.push('p-continuation')
      out.className = cls.join(' ')
    } else if (probe) {
      // 拆分头的段距交给下一页承担，避免多算一段空白把可容纳的行挤掉。
      out.style.marginBottom = '0'
    }
    out.appendChild(sliceParagraph(el, tail ? k : 0, tail ? total : k))
    return out
  }
  // 二分找「完整容纳的最大字符数」。前缀高度是行数阶梯函数，收敛即最后一行边界。
  let lo = 0
  let hi = total
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2)
    const probe = build(mid, false, true)
    article.appendChild(probe)
    const fits = article.scrollHeight - base <= room
    probe.remove()
    if (fits) lo = mid
    else hi = mid - 1
  }
  const k = /[\uDC00-\uDFFF]/.test((el.textContent||"")[lo]) ? lo-1 : lo
  if (k < 4 || k >= total) return null // 拆不出有效头段，退回整段挪页
  return { head: build(k, false, true).outerHTML, tail: build(k, true, false).outerHTML }
}
