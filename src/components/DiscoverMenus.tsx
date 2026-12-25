import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Icon } from './Icon'

type Menu = {
  label: string
  value: string
  items: { id: string; name: string }[]
  select: (id: string) => void
}

export default function DiscoverMenus({ menus }: { menus: Menu[] }) {
  const [open, setOpen] = useState<number | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const dropdown = useRef<HTMLDivElement>(null)
  const triggers = useRef<(HTMLButtonElement | null)[]>([])
  const keyboardOpen = useRef(false)

  function close(index: number) {
    setOpen(null)
    triggers.current[index]?.focus({preventScroll:true})
  }

  useLayoutEffect(() => {
    const panel = dropdown.current
    if (!panel) return
    const selected = panel.querySelector('button[aria-pressed="true"]') || panel.querySelector('button')
    if (selected instanceof HTMLButtonElement) {
      if (selected.offsetTop + selected.offsetHeight > panel.clientHeight) {
        panel.scrollTop = selected.offsetTop - (panel.clientHeight - selected.offsetHeight) / 2
      }
      if (keyboardOpen.current) selected.focus({preventScroll:true})
    }
    keyboardOpen.current = false
  }, [open])

  useEffect(() => {
    if (open === null) return
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(null)
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && open !== null) close(open)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  function navigate(event: ReactKeyboardEvent, index: number) {
    const key = event.key
    if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return
    if (index !== open) {
      if (key === 'Home' || key === 'End') return
      event.preventDefault()
      keyboardOpen.current = true
      setOpen(index)
      return
    }
    event.preventDefault()
    const options = Array.from(dropdown.current?.querySelectorAll('button') || [])
    const at = options.findIndex(button => button === document.activeElement)
    const last = options.length - 1
    const next = key === 'Home' ? 0 : key === 'End' ? last
      : key === 'ArrowUp' ? (at <= 0 ? last : at - 1) : (at === last ? 0 : at + 1)
    options[next]?.focus()
  }

  return (
    <div className="discover-menus" ref={root}>
      {open !== null && <div aria-hidden="true" className="discover-dismiss" onClick={() => close(open)} />}
      <div className="discover-triggers" role="group" aria-label="找书">
        {menus.map((menu, index) => {
          const expanded = open === index
          const value = menu.items.find(item => item.id === menu.value)?.name
          return (
            <div className="discover-picker" key={menu.label} onKeyDown={event => navigate(event, index)}>
              <button className="discover-trigger" type="button" ref={node => { triggers.current[index] = node }}
                aria-label={menu.label} aria-describedby={'current-' + index}
                aria-expanded={expanded}
                aria-controls={expanded ? 'discover-options' : undefined}
                onClick={() => setOpen(expanded ? null : index)}>
                <span id={'current-' + index}>{value}</span>
                <Icon name="right" />
              </button>
              {expanded && (
                <div id="discover-options" className="discover-dropdown" ref={dropdown}
                  role="group" aria-label={menu.label + '选项'}>
                  {menu.items.map(item => (
                    <button key={item.id} type="button" aria-pressed={item.id === menu.value}
                      onClick={() => {
                        menu.select(item.id)
                        close(index)
                      }}>
                      <span>{item.name}</span>
                      {item.id === menu.value && <Icon name="check" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
