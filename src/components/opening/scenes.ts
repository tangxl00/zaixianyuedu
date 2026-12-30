const scenes = ['classic', 'ink', 'moon', 'seal', 'flight'] as const
export type Opening = typeof scenes[number]
const key = 'reader.opening.rotation'
const isScene = (value: unknown): value is Opening => scenes.some(id => id === value)

// At launch the account is still unknown. This device-wide queue contains only artwork IDs.
export function nextOpening(): Opening {
  let remaining: Opening[] = []
  let last: Opening | undefined
  try {
    const saved = JSON.parse(localStorage.getItem(key) || 'null')
    if (isScene(saved?.last)) {
      last = saved.last
      const pool = saved.remaining
      if (Array.isArray(pool) && pool.length < scenes.length && pool.every(isScene) &&
        !pool.includes(saved.last) && new Set(pool).size === pool.length) remaining = pool
    }
  } catch { /* A missing or invalid queue starts a fresh round. */ }

  // Draw without replacement. At a round boundary keep the last item for a later draw.
  if (!remaining.length) remaining = [...scenes]
  const choices = remaining.filter(id => id !== last)
  const chosen = choices[Math.floor(Math.random() * choices.length)]
  try {
    localStorage.setItem(key, JSON.stringify({last:chosen, remaining:remaining.filter(id => id !== chosen)}))
  } catch { /* A read-only device can still show an animation. */ }
  return chosen
}
