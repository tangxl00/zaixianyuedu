// 真实 Chromium IndexedDB，网络响应由本地夹具提供。
const { chromium } = require('playwright')
const { buildSync } = require('esbuild')
const { createHash } = require('node:crypto')
const assert = require('node:assert/strict')
const path = require('node:path')
const origin = 'https://reader.invalid/'
const version = (Number(require('../package.json').version.split('.')[0]) + 1) + '.0.0'
const name = 'zaixianyuedu-v' + version + '.apk'
const url = 'https://github.com/tangxl00/zaixianyuedu/releases/download/v' + version + '/' + name
const block = 2 * 1024 * 1024
const data = Buffer.alloc(block * 3 + 131071)
for (let i = 0; i < data.length; i++) data[i] = (i * 11 + (i >>> 16)) % 251
data.set([0x50, 0x4b, 3, 4])
const asset = {
  name, size: data.length, downloadUrl: url, contentType: 'application/vnd.android.package-archive',
  sha256: createHash('sha256').update(data).digest('hex')
}
const bundle = buildSync({
  entryPoints: [path.resolve(__dirname, '../src/update-download.ts')],
  globalName: 'testModule', write: false, bundle: true, platform: 'browser', format: 'iife',
  define: {'process.env.NODE_ENV': '"test"'}
}).outputFiles[0].text
const wait = ms => new Promise(r => setTimeout(r, ms))

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || undefined })
  try {
    async function scenario(label, test) {
      const page = await browser.newPage()
      page.setDefaultTimeout(15000)
      const calls = []
      const errors = []
      const flags = { hold: false, corrupt: false, badRange: '', offline: '' }
      const headers = {
        'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*',
        'Access-Control-Expose-Headers': 'Content-Range, Content-Length',
        'Content-Type': asset.contentType, 'Cache-Control': 'no-store'
      }
      page.on('pageerror', e => errors.push(e.message))
      await page.route('**/*', async route => {
        const req = route.request(), u = req.url()
        if (u === origin) return route.fulfill({contentType: 'text/html', body: '<!doctype html><body></body>'})
        const line = u === url ? 'github' : u === 'https://gh-proxy.com/' + url ? 'gh-proxy' :
          u === 'https://ghproxy.net/' + url ? 'ghproxy' : u === 'https://gh-proxy.org/' + url ? 'gh-org' : ''
        if (!line) return route.abort()
        if (req.method() === 'OPTIONS') return route.fulfill({status: 204, headers})
        const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers().range || '')
        if (!range) return route.abort()
        const start = +range[1], end = Math.min(+range[2], data.length - 1)
        const probe = end - start + 1 <= 96 * 1024
        calls.push({ line, start, end, probe })
        try {
          if (flags.slow === line && !probe) await wait(4100)
          if (flags.only && line !== flags.only) return await route.abort('failed')
          if (flags.limit && end + 1 - start > flags.limit) return await route.abort('failed')
          if (flags.once && !probe) { flags.once = false; return await route.abort('failed') }
          if (flags.offline === line || flags.offline === '*') return await route.abort('failed')
          await wait(flags.hold && start >= block ? 1200 : line === 'github' ? 10 : line === 'gh-proxy' ? 110 : 190)
          const body = Buffer.from(data.subarray(start, end + 1))
          if (flags.corrupt && !probe) body[127] ^= 0xff
          const pos = flags.badRange === line && !probe ? start + 1 : start
          const extra = { 'Content-Length': String(body.length), 'Content-Range': 'bytes ' + pos + '-' + end + '/' + data.length }
          await route.fulfill({ status: 206, body, headers: {...headers, ...extra} })
        } catch (e) {
          if (!page.isClosed() && !/canceled|aborted|closed|handled|interception/i.test(e.message)) throw e
        }
      })
      const boot = async () => {
        await page.goto(origin)
        await page.addScriptTag({ content: bundle })
        await page.evaluate(() => {
          window.d = testModule.download
          window.saved = 0
          HTMLAnchorElement.prototype.click = function() { window.saved++ }
        })
      }
      const state = () => page.evaluate(() => window.d.getState())
      const phase = v => page.waitForFunction(s => window.d.getState().phase === s, v)
      const start = (line = 'auto', override = {}) => page.evaluate(([file, l]) => window.d.start(file, l), [{...asset,...override}, line])
      const act = (fn, arg) => page.evaluate(([key, a]) => window.d[key](a), [fn, arg])
      const partial = () => page.waitForFunction(() => {
        const s = window.d.getState()
        return s.phase === 'downloading' && s.bytes >= 2097152 && s.bytes < s.total
      })
      try {
        await boot()
        await test({page, calls, flags, boot, state, phase, start, act, partial})
        assert.deepEqual(errors, [])
        console.log('PASS', label)
      } catch (e) {
        console.error('FAIL', label, await state().catch(() => null), calls.slice(-12))
        throw e
      } finally { await page.close() }
    }

    for (const platform of ['android', 'ios', 'web']) {
      await scenario(platform + ' startup cleans installed packages only', async t => {
        const ext = platform === 'ios' ? 'ipa' : 'apk'
        const current = 'zaixianyuedu-v' + require('../package.json').version + '.' + ext
        const old = 'zaixianyuedu-v0.1.0.' + ext
        const pending = 'zaixianyuedu-v' + version + '.' + ext
        const names = [old, current, current + '.part', pending, pending + '.part',
          old + '.bak', '../' + old, 'audio.mp3', 'zaixianyuedu-v0.2.0.' + (ext === 'ipa' ? 'apk' : 'ipa')]
        await t.page.addInitScript(({ platform, names }) => {
          if (platform === 'android') window.androidBridge = {}
          if (platform === 'ios') window.webkit = { messageHandlers: { bridge: {} } }
          window.fsCalls = []
          window.Capacitor = {
            PluginHeaders: [{ name: 'Filesystem', methods: ['readdir', 'deleteFile'].map(name => ({ name, rtype:'promise' })) }],
            nativePromise: async (plugin, method, options) => {
              fsCalls.push([plugin, method, options.directory, options.path])
              if (method === 'readdir') return { files: [
                ...names.map(name => ({ name, type: 'file' })),
                { name: names[0], type: 'directory' }
              ] }
              if (options.path.endsWith(names[0])) throw Error('already removed')
            }
          }
        }, { platform, names })
        await t.boot()
        const expected = platform === 'web' ? [] : [
          ['Filesystem', 'readdir', 'CACHE', 'reader-updates'],
          ...[old, current, current + '.part'].map(n => ['Filesystem', 'deleteFile', 'CACHE', 'reader-updates/' + n])
        ]
        assert.deepEqual(await t.page.evaluate(() => window.fsCalls), expected)
        assert.equal((await t.state()).phase, 'idle')
      })
    }
    await scenario('automatic selection, unknown size, verification and export', async t => {
      await t.start('auto', {size: 0})
      await t.phase('ready')
      assert.equal((await t.state()).bytes, data.length)
      assert.equal(new Set(t.calls.filter(c => c.probe).map(c => c.line)).size, 4)
      await t.act('save')
      assert.equal(await t.page.evaluate(() => window.saved), 1)
    })
    for (const reload of [false, true]) {
      await scenario(reload ? 'resume after reload' : 'pause and change lines', async t => {
        t.flags.hold = true
        await t.start('github')
        await t.partial()
        await t.act('pause')
        await t.phase('paused')
        const before = (await t.state()).bytes
        await wait(150)
        assert.equal((await t.state()).bytes, before)
        if (reload) await t.boot()
        const at = t.calls.length
        t.flags.hold = false
        if (reload) await t.start('gh-proxy')
        else {
          await t.act('switchLine', 'gh-proxy')
          await t.act('resume')
        }
        await t.phase('ready')
        const resumed = t.calls.slice(at)
        assert.ok(resumed.length && resumed.every(c => c.line === 'gh-proxy' && c.start >= before))
        assert.equal((await t.state()).bytes, data.length)
      })
    }
    await scenario('only one line works, 96 KB probe then larger ranges disconnect', async t => {
      t.flags.only = 'github'
      t.flags.limit = 128 * 1024
      await t.start()
      await t.phase('ready')
      const attempts = t.calls.filter(c => c.line === 'github' && c.start === 96 * 1024)
      assert.deepEqual(attempts.map(c => c.end - c.start + 1), [512 * 1024, 128 * 1024])
      assert.equal((await t.state()).bytes, data.length)
    })
    await scenario('slow sustained transfer switches lines and resumes after the last committed byte', async t => {
      t.flags.slow = 'github'
      await t.start()
      await t.phase('ready')
      assert.notEqual((await t.state()).line, 'github')
      assert.ok(t.calls.some(c => c.line !== 'github' && c.start === 98304 + 2 * 524288))
    })
    await scenario('only the 96 KB range works even after reducing block size', async t => {
      t.flags.only = 'github'
      t.flags.limit = 96 * 1024
      await t.start()
      await t.phase('ready')
      assert.equal((await t.state()).bytes, data.length)
    })
    await scenario('fixed line retries the same offset without switching', async t => {
      t.flags.once = true
      await t.start('github')
      await t.phase('ready')
      assert(t.calls.every(c => c.line === 'github'))
      assert.equal(t.calls.filter(c => c.start === 98304).length, 2)
    })
    await scenario('new mirror works when GitHub and both older mirrors are unreachable', async t => {
      t.flags.only = 'gh-org'
      await t.start()
      await t.phase('ready')
      assert.equal((await t.state()).line, 'gh-org')
    })
    await scenario('all lines offline stops after bounded retries', async t => {
      t.flags.offline = '*'
      await t.start()
      await t.phase('failed')
      assert.equal(t.calls.length, 8)
      assert.equal((await t.state()).bytes, 0)
    })
    await scenario('bad Content-Range triggers failover', async t => {
      t.flags.badRange = 'github'
      await t.start()
      await t.phase('ready')
      assert.ok(t.calls.some(c => !c.probe && c.line === 'github'))
      assert.ok(t.calls.some(c => !c.probe && c.line !== 'github'))
    })
    await scenario('manual failure, recover automatically on mirrors', async t => {
      t.flags.offline = 'github'
      await t.start('github')
      await t.phase('failed')
      assert.ok(t.calls.every(c => c.line === 'github'))
      await t.act('switchLine', 'auto')
      await t.phase('ready')
      assert.ok(t.calls.some(c => !c.probe && c.line !== 'github'))
    })
    await scenario('missing digest, untrusted URL and bad SHA-256 cannot export', async t => {
      for (const override of [{sha256: ''}, {downloadUrl: origin + name}]) {
        await t.start('auto', override)
        await t.phase('failed')
        assert.equal(t.calls.length, 0)
      }
      t.flags.corrupt = true
      await t.start()
      await t.phase('failed')
      await t.act('save')
      assert.equal(await t.page.evaluate(() => window.saved), 0)
      assert.match((await t.state()).message, /校验失败/)
      assert.equal((await t.state()).bytes, 0)
    })
    await scenario('cancel removes saved data and prevents stale writes', async t => {
      t.flags.hold = true
      await t.start('github')
      await t.partial()
      await t.act('cancel')
      await t.phase('idle')
      await wait(1350)
      assert.equal((await t.state()).bytes, 0)
      t.flags.hold = false
      const at = t.calls.length
      await t.start('github')
      await t.phase('ready')
      assert.equal(t.calls[at].start, 0)
    })
  } finally { await browser.close() }
}
run().catch(e => { console.error(e); process.exitCode = 1 })
