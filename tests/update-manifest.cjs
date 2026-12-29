// 独立运行：node tests/update-manifest.cjs。只使用临时密钥和内存中的 HTTP 响应。
const assert = require('node:assert/strict')
const { generateKeyPairSync, webcrypto, sign, createHash } = require('node:crypto')
const { spawnSync, execFileSync } = require('node:child_process')
const fs = require('node:fs')
const { zipSync } = require('fflate')
const path = require('node:path')
const vm = require('node:vm')
const { build } = require('esbuild')
const { p256 } = require('@noble/curves/nist.js')

async function test() {
  const dir = fs.mkdtempSync(path.join(__dirname, 'reader-release-'))
  const script = path.join(dir, 'scripts', 'sign-update.mjs')
  const pinned = path.join(dir, 'src', 'update-key.json')
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  const current = require('../package.json').version
  const tag = 'v' + (Number(current.split('.')[0]) + 1) + '.0.0'
  const names = ['apk', 'ipa'].map(ext => 'zaixianyuedu-' + tag + '.' + ext)
  const hash = bytes => createHash('sha256').update(bytes).digest('hex')
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: __dirname, encoding: 'utf8' }).trim()
  const run = { path: '.github/workflows/mobile-preview.yml', head_branch: 'release/' + tag,
    head_sha: commit, head_repository: { full_name: 'tangxl00/zaixianyuedu' },
    status: 'completed', conclusion: 'success', run_number: 12 }
  const jobs = Object.entries({ web: 'Test the mobile reader', android: 'Build Android APK', ios: 'Build unsigned IPA' })
    .map(([name, step]) => ({ name, head_sha: commit, conclusion: 'success', steps: [{ name: step, conclusion: 'success' }] }))
  const contents = { 'AndroidManifest.xml': Buffer.from('manifest'), 'classes.dex': Buffer.from('native') }
  const packages = [zipSync({ ...contents, 'META-INF/APP.RSA': Buffer.from('signature') }), Buffer.from(names[1])]
  const artifacts = []
  function runScript(key) {
    const env = { ...process.env, READER_UPDATE_PRIVATE_JWK: JSON.stringify(key.export({ format: 'jwk' })) }
    fs.writeFileSync(path.join(dir, 'mock.mjs'), 'const data = ' + JSON.stringify({ 42: run, jobs: { jobs }, artifacts: { artifacts } }) +
      '; globalThis.fetch = async url => Response.json(data[url.split("/").pop()])')
    return spawnSync(process.execPath, ['--import', './mock.mjs', script, dir, tag, path.join(dir, 'notes.txt'), '42', dir],
      { cwd: dir, env, encoding: 'utf8' })
  }
  try {
    fs.mkdirSync(path.dirname(script))
    fs.mkdirSync(path.dirname(pinned))
    fs.copyFileSync(path.resolve(__dirname, '../scripts/sign-update.mjs'), script)
    fs.copyFileSync(path.resolve(__dirname, '../scripts/verify-mobile-build.mjs'), path.join(dir, 'scripts/verify-mobile-build.mjs'))
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ version: tag.slice(1) }))
    for (const [id, name, ext, bytes] of [[1, 'Android-APK-12', 'apk', zipSync(contents)], [2, 'iOS-unsigned-IPA-12', 'ipa', packages[1]]]) {
      const zip = zipSync({ ['reader-unsigned.' + ext]: bytes })
      fs.writeFileSync(path.join(dir, id + '.zip'), zip)
      artifacts.push({ id, name, digest: 'sha256:' + hash(zip), workflow_run: { head_sha: commit } })
    }
    fs.writeFileSync(pinned, JSON.stringify({ ...publicKey.export({ format: 'jwk' }), ext: true }))
    fs.writeFileSync(path.join(dir, 'notes.txt'), '支持镜像📖\n')
    names.forEach((name, i) => fs.writeFileSync(path.join(dir, name), packages[i]))
    const wrong = runScript(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey)
    assert.equal(wrong.status, 1)
    assert.match(wrong.stderr, /公钥不匹配/)
    jobs[2].conclusion = 'cancelled'
    assert.match(runScript(privateKey).stderr, /ios 未完成/)
    jobs[2].conclusion = 'success'
    run.head_sha = 'old'
    assert.match(runScript(privateKey).stderr, /成功双端发布构建/)
    run.head_sha = commit
    fs.writeFileSync(path.join(dir, names[1]), 'repacked')
    assert.match(runScript(privateKey).stderr, /Xcode 构建原件/)
    fs.writeFileSync(path.join(dir, names[1]), packages[1])
    fs.writeFileSync(path.join(dir, names[0]), zipSync({ ...contents, 'classes.dex': Buffer.from('old') }))
    assert.match(runScript(privateKey).stderr, /Android 构建不一致/)
    fs.writeFileSync(path.join(dir, names[0]), packages[0])
    assert(!fs.existsSync(path.join(dir, 'update.json')))
    // Test the external signer with a temporary key. No access to a real Windows key.
    fs.writeFileSync(path.join(dir, 'external.mjs'), `
      import { signUpdate } from './scripts/sign-update.mjs'
      import { createPrivateKey, sign } from 'node:crypto'
      import { readFileSync, existsSync } from 'node:fs'
      import assert from 'node:assert/strict'
      const pub = JSON.parse(readFileSync('./src/update-key.json'))
      const args = ['.', process.argv[2], 'external sign test', pub, '42', '.']
      await assert.rejects(signUpdate(...args, () => Buffer.alloc(64)), /公钥不匹配/)
      assert(!existsSync('update.json') && !existsSync('SHA256SUMS.txt'))
      const key = createPrivateKey({ key: JSON.parse(process.env.TEST_JWK), format: 'jwk' })
      await signUpdate(...args, data => sign('sha256', data, {key, dsaEncoding: 'ieee-p1363'}))
      assert(existsSync('update.json') && existsSync('SHA256SUMS.txt'))
    `)
    const external = spawnSync(process.execPath, ['--import', './mock.mjs', './external.mjs', tag],
      { cwd: dir, env: { ...process.env, READER_UPDATE_PRIVATE_JWK: '', TEST_JWK: JSON.stringify(privateKey.export({ format: 'jwk' })) }, encoding: 'utf8' })
    assert.equal(external.status, 0, external.stderr)
    console.log('PASS external signer and rejection of invalid signatures before writing')
    const result = runScript(privateKey)
    assert.equal(result.status, 0, result.stderr)
    const signed = fs.readFileSync(path.join(dir, 'update.json'), 'utf8')
    const sums = fs.readFileSync(path.join(dir, 'SHA256SUMS.txt'), 'utf8')
    const digest = name => hash(packages[names.indexOf(name)])
    assert.equal(sums, names.map(name => digest(name) + '  ' + name + '\n').join(''))

    const bundled = await build({
      entryPoints: [path.resolve(__dirname, '../src/update.ts')],
      bundle: true, write: false, platform: 'browser', format: 'cjs', external: ['react', '@capacitor/core'],
      plugins: [{ name: 'temporary-verification-key', setup(b) {
        b.onResolve({ filter: /update-key\.json$/ }, () => ({ path: pinned }))
      } }]
    })
    const api = 'https://api.github.com/repos/tangxl00/zaixianyuedu/releases/latest'
    const releases = 'https://github.com/tangxl00/zaixianyuedu/releases'
    const fallback = releases + '/latest/download/'
    const mirrors = ['https://gh-proxy.com/', 'https://ghproxy.net/', 'https://gh-proxy.org/'].map(prefix => prefix + fallback + 'update.json')
    const files = names.map(name => ({
      name, size: packages[names.indexOf(name)].length, state: 'uploaded', digest: 'sha256:' + digest(name),
      browser_download_url: releases + '/download/' + tag + '/' + name
    }))
    const apiReply = JSON.stringify({ tag_name: tag, assets: files })
    function fixture(routes = {}, platform = 'ios', crypto = webcrypto, memory = new Map()) {
      const calls = []
      const module = { exports: {} }
      const ctx = {
        module, URL, TextEncoder, TextDecoder, atob, AbortController, crypto, setTimeout, clearTimeout,
        location: new URL('capacitor://localhost/'), window: new EventTarget(), Event,
        localStorage: { getItem: k => memory.get(k), setItem: (k, v) => memory.set(k, v) },
        require: id => id === '@capacitor/core' ? { Capacitor: { getPlatform: () => platform } } : require(id),
        fetch: async (url, init) => {
          calls.push(url)
          assert.equal(init.credentials, 'omit')
          const route = routes[url]
          if (!route) throw new Error('offline')
          if (typeof route === 'number') return new Response('', { status: route })
          if (typeof route === 'function') return route(init)
          const res = new Response(route)
          Object.defineProperty(res, 'url', { value: 'capacitor://localhost/_capacitor_https_interceptor_/' + url.slice(8) })
          return res
        }
      }
      vm.runInNewContext(bundled.outputFiles[0].text, ctx)
      return { ...module.exports, calls, memory }
    }
    function signedVariant(edit) {
      const v = JSON.parse(JSON.parse(signed).payload)
      edit(v)
      const payload = JSON.stringify(v)
      const signature = sign('sha256', Buffer.from(payload), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64')
      return JSON.stringify({ payload, signature })
    }
    function version(v) {
      return signedVariant(info => {
        info.tag = 'v' + v
        for (const file of info.files) file.name = file.name.replace(tag, info.tag)
      })
    }

    for (const platform of ['ios', 'android']) {
      const app = fixture({ [api]: apiReply }, platform)
      const [auto, manual] = await Promise.all([app.autoCheckUpdate(), app.manualCheckUpdate()])
      assert.equal(auto, manual)
      assert.equal(await app.autoCheckUpdate(), auto)
      assert.equal(app.pickPlatformAsset(manual.release).sha256, digest(names[platform === 'ios' ? 1 : 0]))
      assert.equal(app.calls[0], api)
      assert.equal(app.calls.filter(url => url === api).length, 1)
      assert.equal(app.requiredUpdate(), null)
    }
    const policy = signedVariant(info => { info.minimumReaderVersion = tag.slice(1) })
    const url = releases + '/download/' + tag + '/update.json'
    for (const platform of ['ios', 'android']) {
      const routes = { [api]: apiReply, [url]: policy }
      const app = fixture(routes, platform)
      await app.autoCheckUpdate()
      assert.equal(app.requiredUpdate()?.release.version, tag.slice(1))
      delete routes[api]
      delete routes[url]
      await assert.rejects(app.manualCheckUpdate())
      assert.equal(app.getCachedUpdate(), app.requiredUpdate())
      const restarted = fixture({}, platform, webcrypto, app.memory)
      await restarted.restoreRequiredUpdate()
      assert.equal(restarted.requiredUpdate()?.release.version, tag.slice(1))
      for (const doc of [policy.replace('支持镜像','篡改'),signed,
        signedVariant(info => { info.minimumReaderVersion = current }),
        signedVariant(info => { info.minimumReaderVersion = '9999.1.1' })]) {
        const other = fixture({ [api]: apiReply, [url]: doc }, platform)
        await other.manualCheckUpdate()
        assert.equal(other.requiredUpdate(), null)
      }
    }
    console.log('PASS signed mandatory update, platform, restart, offline, optional, tamper and version bounds')
    const direct = fixture({ [api]: 403, [fallback + 'SHA256SUMS.txt']: sums })
    const oldAsset = direct.pickPlatformAsset((await direct.manualCheckUpdate()).release)
    assert.equal(oldAsset.size, 0)
    assert.equal(oldAsset.sha256, digest(names[1]))
    assert((await direct.manualCheckUpdate()).hasUpdate)
    assert.equal(direct.calls.filter(x => x === api).length, 1)
    assert(direct.calls.includes(mirrors[2]))
    const noDigest = JSON.stringify({ tag_name: tag, assets: files.map(a => ({ ...a, digest: null })) })
    const exact = fixture({ [api]: noDigest, [releases + '/download/' + tag + '/SHA256SUMS.txt']: sums })
    assert.equal(exact.pickPlatformAsset((await exact.checkUpdate()).release).sha256, digest(names[1]))
    const externalOnly = fixture({ [api]: noDigest })
    assert.equal(externalOnly.pickPlatformAsset((await externalOnly.checkUpdate()).release).sha256, undefined)
    const missing = fixture({ [api]: JSON.stringify({ tag_name: tag, assets: files.slice(0, 1) }), [mirrors[0]]: signed })
    await assert.rejects(missing.checkUpdate(), /安装包尚未发布/)
    assert.deepEqual(missing.calls, [api])
    const conflict = fixture({ [fallback + 'update.json']: signed, [fallback + 'SHA256SUMS.txt']: sums.replace(digest(names[0]), '0'.repeat(64)) })
    await assert.rejects(conflict.checkUpdate(), /不一致/)
    const same = fixture({ [fallback + 'SHA256SUMS.txt']: sums.replaceAll(tag, 'v' + current) })
    assert.equal((await same.checkUpdate()).hasUpdate, false)
    const stale = fixture({ [api]: JSON.stringify({ tag_name: 'v0.0.1', assets: [] }), [fallback + 'update.json']: signed })
    assert.equal((await stale.checkUpdate()).hasUpdate, true)
    const latest = fixture({ [api]: 429, [fallback + 'update.json']: signed, [fallback + 'SHA256SUMS.txt']: sums })
    assert.equal((await latest.checkUpdate()).release.body, '支持镜像📖')
    assert(latest.calls.includes(mirrors[2]))
    const org = fixture({ [mirrors[2]]: policy })
    assert.equal((await org.manualCheckUpdate()).release.version, tag.slice(1))
    assert.equal(org.requiredUpdate().release.version, tag.slice(1))
    console.log('PASS release signing, direct digest, API coalescing, rate limits and official checksums')

    // Node 发布工具生成的两种 P-256 签名在 WebCrypto 和无 subtle 的 WKWebView 中应有一致结果。
    const variants = new Map()
    for (let i = 0; i < 64 && variants.size < 2; i++) {
      const doc = signedVariant(() => {})
      const signature = Buffer.from(JSON.parse(doc).signature, 'base64')
      variants.set(p256.Signature.fromBytes(signature, 'compact').hasHighS(), doc)
    }
    assert.equal(variants.size, 2)
    for (const crypto of [webcrypto, {}]) {
      for (const doc of variants.values()) {
        const routes = { [mirrors[0]]: doc }
        const app = fixture(routes, 'ios', crypto)
        assert.equal((await app.checkUpdate()).release.body, '支持镜像📖')
        routes[mirrors[0]] = doc.replace('支持镜像', '内容已改')
        await assert.rejects(app.checkUpdate(), /无法确认最新版本/)
        const corrupt = JSON.parse(doc)
        corrupt.signature = Buffer.alloc(64).toString('base64')
        routes[mirrors[0]] = JSON.stringify(corrupt)
        await assert.rejects(app.checkUpdate(), /无法确认最新版本/)
      }
    }
    console.log('PASS WebCrypto and Capacitor without subtle accept Node signatures and reject tampering')

    const routes = { [mirrors[0]]: version(current), [mirrors[1]]: signed }
    const mirror = fixture(routes)
    const verified = await mirror.manualCheckUpdate()
    assert.equal(verified.hasUpdate, true)
    assert.equal(verified.release.body, '支持镜像📖')
    const ipa = mirror.pickPlatformAsset(verified.release)
    assert.equal(ipa.downloadUrl, files[1].browser_download_url)
    assert.equal(ipa.sha256, digest(ipa.name))
    assert.equal(ipa.size, files[1].size)
    routes[mirrors[1]] = version(current.split('.').slice(0, 2).join('.') + '.100')
    await assert.rejects(mirror.manualCheckUpdate(), /无法确认最新版本/)
    assert.equal(mirror.getCachedUpdate(), null)

    for (const bad of [
      sums, signed.replace('支持镜像', '修改内容'), version(current), version('0.0.1'), signed + ' '.repeat(262144),
      signedVariant(v => { v.repository = 'other/project' }),
      signedVariant(v => { v.files.pop() }),
      signedVariant(v => { v.files[0].name = '../not-the-package.apk' }),
      signedVariant(v => { v.files[0].sha256 = 'xyz' }),
      signedVariant(v => { v.files[1].size = -1 }),
      signedVariant(v => { v.tag += '-rc1' })
    ]) {
      const app = fixture({ [mirrors[0]]: bad })
      await assert.rejects(app.checkUpdate(), /无法确认最新版本/)
      assert(!app.calls.some(x => x.includes('gh-proxy.com') && x.endsWith('SHA256SUMS.txt')))
    }
    const redirect = fixture({ [fallback + 'SHA256SUMS.txt']: () => {
      const response = new Response(sums)
      Object.defineProperty(response, 'url', { value: 'https://other.invalid/SHA256SUMS.txt' })
      return response
    } })
    await assert.rejects(redirect.checkUpdate(), /无法确认最新版本/)
    console.log('PASS signed mirror fallback, wrong signature, replay, redirect and malformed package rejection')
  } finally {
    for (const file of [script, pinned, ...[...names, 'notes.txt', 'SHA256SUMS.txt', 'update.json',
      'mock.mjs', 'external.mjs', '1.zip', '2.zip', 'package.json', 'scripts/verify-mobile-build.mjs'].map(name => path.join(dir, name))]) {
      fs.rmSync(file, { force: true })
    }
    fs.rmdirSync(path.dirname(script))
    fs.rmdirSync(path.dirname(pinned))
    fs.rmdirSync(dir)
  }
}

if (require.main === module) test().catch(error => { console.error(error); process.exitCode = 1 })
module.exports = test
