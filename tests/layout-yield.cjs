// Deterministic scheduler checks; execute only on GitHub Actions.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const source = fs.readFileSync('src/reader/LayoutYield.ts', 'utf8')
const code = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText

function fixture(hidden = false) {
  let next = 0
  const frames = new Map(), timers = new Map(), listeners = new Set()
  const document = {
    hidden,
    addEventListener(name, fn) { assert.equal(name, 'visibilitychange'); listeners.add(fn) },
    removeEventListener(name, fn) { assert.equal(name, 'visibilitychange'); listeners.delete(fn) }
  }
  const window = {
    requestAnimationFrame(fn) { frames.set(++next, fn); return next },
    cancelAnimationFrame(id) { frames.delete(id) },
    setTimeout(fn, ms) { assert.ok(ms > 0 && ms <= 100); timers.set(++next, fn); return next },
    clearTimeout(id) { timers.delete(id) }
  }
  const env = { exports: {}, document, window, Promise }
  vm.runInNewContext(code, env)
  return { document, frames, timers, listeners, yield: env.exports.yieldReaderLayout,
    visibility(hidden) { document.hidden = hidden; for (const fn of [...listeners]) fn() },
    clean() { assert.equal(frames.size + timers.size + listeners.size, 0) } }
}

async function run() {
  const hidden = fixture(true)
  await hidden.yield()
  hidden.clean()

  for (const source of ['frame', 'timer', 'visibility']) {
    const f = fixture()
    let completions = 0
    const pending = f.yield().then(() => completions++)
    assert.equal(f.frames.size, 1)
    assert.equal(f.timers.size, 1)
    assert.equal(f.listeners.size, 1)
    const staleFrame = [...f.frames.values()][0]
    const staleTimer = [...f.timers.values()][0]
    f.visibility(false)
    await Promise.resolve()
    assert.equal(completions, 0, 'visible events must not finish a pending frame')
    if (source === 'frame') staleFrame()
    else if (source === 'timer') staleTimer()
    else f.visibility(true)
    await pending
    f.clean()
    staleFrame()
    staleTimer()
    await Promise.resolve()
    assert.equal(completions, 1, 'late callbacks must not resume pagination twice')
  }
  console.log('PASS layout yielding: hidden bypass, foreground frames, suspended-frame fallback, lock during pending frame, callback cleanup')
}
run().catch(error => { console.error(error); process.exitCode = 1 })
