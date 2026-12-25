import type { Note } from '../store'
export function decorateContent(html: string, chapterNotes: Note[]): string {
    if (!chapterNotes.length) return html
    const doc = new DOMParser().parseFromString(html, 'text/html')
    // 按文本出现顺序包裹，长句优先，避免短句先替换导致长句无法匹配。
    const sorted = [...chapterNotes].filter(n => n.text).sort((a, b) => b.text.length - a.text.length)
    for (const note of sorted) {
      const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
      let node: Node | null = walker.nextNode()
      let done = false
      while (node && !done) {
        const value = node.nodeValue || ''
        const at = value.indexOf(note.text)
        if (at < 0) { node = walker.nextNode(); continue }
        const frag = doc.createDocumentFragment()
        if (at > 0) frag.appendChild(doc.createTextNode(value.slice(0, at)))
        const mark = doc.createElement('mark')
        mark.className = 'note-mark note-' + note.color
        mark.setAttribute('data-note-id', note.id)
        mark.textContent = note.text
        frag.appendChild(mark)
        if (at + note.text.length < value.length) frag.appendChild(doc.createTextNode(value.slice(at + note.text.length)))
        node.parentNode?.replaceChild(frag, node)
        done = true
      }
    }
    return doc.body.innerHTML
  }
