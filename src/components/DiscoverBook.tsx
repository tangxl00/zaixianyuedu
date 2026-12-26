import { useEffect, useRef, useState } from 'react'
import type { SearchBook } from '../api'
import { status } from '../discovery'
import { CoverImage } from './CoverImage'
import { Icon } from './Icon'

interface Props {
  book: SearchBook
  onOpen: (book: SearchBook) => void
  sources?: SearchBook[]
}

export default function DiscoverBook({ book, onOpen, sources }: Props) {
  const [showOptions, setShowOptions] = useState(false)
  const state = status(book)
  const author = book.author || '佚名'
  const source = sources && sources.length > 1 ? sources.length + ' 个书源' : book.sourceName || book.sourceId

  return (
    <div className="book-cell discover-cell">
      <button className="book-open" onClick={() => onOpen(book)}>
        <span className="book-cover">
          <span aria-hidden="true"><CoverImage name={book.name} url={book.coverUrl} /></span>
          {!sources && state !== '状态未知' && <span className="discover-status">{state}</span>}
        </span>
        <span className="book-info">
          <strong>{book.name}</strong>
          <small>{sources
            ? [author, book.kind, book.wordCount, state !== '状态未知' && state].filter(Boolean).join(' · ')
            : author}</small>
          {sources && book.lastChapter && <span className="result-chapter">{book.lastChapter}</span>}
        </span>
      </button>
      {sources && (
        <>
          <button className="discover-options" aria-haspopup="dialog"
            aria-label={book.name + '，' + source + '，选择书源'} onClick={() => setShowOptions(true)}>
            <span>{source}</span><Icon name="more" />
          </button>
          {showOptions && <SourceOptions book={book} sources={sources} onOpen={onOpen}
            onClose={() => setShowOptions(false)} />}
        </>
      )}
    </div>
  )
}

function SourceOptions({ book, sources, onOpen, onClose }: Required<Props> & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    if (el.showModal) el.showModal()
    else el.setAttribute('open', '')
    return () => el.close?.()
  }, [])

  return (
    <dialog ref={dialog} className="discover-sheet" aria-label={book.name + '的可选书源'}
      onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
      <div className="bottom-sheet">
        <div className="sheet-title">{book.name}</div>
        <p className="muted">{[book.author || '佚名', book.kind, book.wordCount, status(book), book.updateTime].filter(Boolean).join(' · ')}</p>
        {book.lastChapter && <p className="muted">最新：{book.lastChapter}</p>}
        <h3>选择来源</h3>
        {sources.map(row => <button key={row.sourceId + row.bookUrl} className="sort-option" onClick={() => onOpen(row)}>
          {row.sourceName || row.sourceId}<Icon name="right" />
        </button>)}
        <button className="btn sheet-done" onClick={onClose}>取消</button>
      </div>
    </dialog>
  )
}
