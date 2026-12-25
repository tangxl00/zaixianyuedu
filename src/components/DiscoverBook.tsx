import { useEffect, useRef, useState } from 'react'
import type { SearchBook } from '../api'
import { status } from '../discovery'
import { CoverImage } from './CoverImage'
import { Icon } from './Icon'

interface Props {
  book: SearchBook
  onOpen: (book: SearchBook) => void
  sources?: SearchBook[]
  onBlock?: (key: string) => void
}

export default function DiscoverBook({ book, onOpen, sources, onBlock }: Props) {
  const [showOptions, setShowOptions] = useState(false)
  const state = status(book)
  const author = book.author || '佚名'
  const source = sources && sources.length > 1 ? sources.length + ' 个书源' : book.sourceName

  return (
    <div className="book-cell discover-cell">
      <button className="book-open" onClick={() => onOpen(book)}>
        <span className="book-cover">
          <span aria-hidden="true"><CoverImage name={book.name} url={book.coverUrl} /></span>
          {state !== '状态未知' && <span className="discover-status">{state}</span>}
        </span>
        <span className="book-info">
          <strong>{book.name}</strong>
          <small>{author}</small>
        </span>
      </button>
      {sources && onBlock && (
        <>
          <button className="discover-options" aria-haspopup="dialog"
            aria-label={book.name + '，' + source + '，选择来源或屏蔽'} onClick={() => setShowOptions(true)}>
            <span>{source}</span><Icon name="more" />
          </button>
          {showOptions && <SourceOptions book={book} sources={sources} onOpen={onOpen}
            onBlock={onBlock} onClose={() => setShowOptions(false)} />}
        </>
      )}
    </div>
  )
}

function SourceOptions({ book, sources, onOpen, onBlock, onClose }: Required<Props> & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    if (el.showModal) el.showModal()
    else el.setAttribute('open', '')
  }, [])

  return (
    <dialog ref={dialog} className="discover-sheet" aria-label={book.name + '的书源与屏蔽选项'}
      onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
      <div className="bottom-sheet">
        <div className="sheet-title">{book.name}</div>
        <p className="muted">{[book.author || '佚名', book.kind, book.wordCount, status(book), book.updateTime].filter(Boolean).join(' · ')}</p>
        {book.lastChapter && <p className="muted">最新：{book.lastChapter}</p>}
        <h3>选择来源</h3>
        {sources.map(row => <button key={row.sourceId + row.bookUrl} className="sort-option" onClick={() => onOpen(row)}>
          {row.sourceName || row.sourceId}<Icon name="right" />
        </button>)}
        <h3>不感兴趣</h3>
        <button className="sort-option" onClick={() => onBlock('书名 ' + book.name)}>屏蔽此书</button>
        {book.author && <button className="sort-option" onClick={() => onBlock('作者 ' + book.author)}>屏蔽作者</button>}
        <button className="btn sheet-done" onClick={onClose}>取消</button>
      </div>
    </dialog>
  )
}
