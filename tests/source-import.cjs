const assert = require('node:assert/strict')

module.exports = async function testSourceImport(page, source, packUrl, capture) {
  const btn = name => page.getByRole('button', { name, exact: true })
  const dialog = page.getByRole('dialog')
  const inside = name => dialog.getByRole('button', { name, exact: true })
  const saved = () => page.locator('.sm-name').allInnerTexts()
  const choose = async i => {
    await btn('导入书源').click()
    await dialog.locator('#import-title').waitFor()
    assert.equal(await dialog.locator('.si-choice').count(), 2)
    assert.equal(await dialog.locator('.si-close').evaluate(el => el === document.activeElement), false)
    assert.equal(await dialog.getByText(/使用云端|填入云端|粘贴导入/).count(), 0)
    await dialog.locator('.si-choice').nth(i).click()
  }
  const upload = async data => {
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'bookSources.json', mimeType: 'application/json',
      buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data))
    })
    await inside('预览书源').click()
  }
  const before = await saved()
  assert.equal(await page.getByText(/完整检测已启用书源|反馈书源问题|同步云端书源|强制恢复官方规则|内置锁定/).count(), 0)
  assert.equal(await btn('检测书源延迟').count(), 1)
  if (!before.length) assert.ok(await btn('检测书源延迟').isDisabled())

  await choose(0)
  assert.equal(await inside('填入云端链接').count(), 0)
  const input = dialog.locator('#si-link')
  assert.equal(await input.inputValue(), '')
  await input.fill('无效链接')
  await inside('预览书源').click()
  await dialog.getByRole('alert').waitFor()
  await input.fill(packUrl)
  await inside('预览书源').click()
  await dialog.locator('.si-review').waitFor()
  assert.deepEqual(await saved(), before)
  await inside('返回').click()
  assert.equal(await input.inputValue(), packUrl)
  await inside('预览书源').click()
  await inside('确认导入 1 个书源').click()
  await dialog.waitFor({ state: 'detached' })
  await page.locator('.sm-name').filter({ hasText: source.bookSourceName }).waitFor()
  const initial = await saved()
  assert.ok(initial.includes(source.bookSourceName))

  await choose(1)
  const extra = { ...source, id: 'new-test', bookSourceName: '新增测试源', bookSourceUrl: 'https://new-source.invalid' }
  await upload({ bookSources: [extra] })
  await inside('确认导入 1 个书源').waitFor()
  await inside('关闭导入').click()
  assert.deepEqual(await saved(), initial)

  await choose(1)
  await upload('{')
  await dialog.getByRole('alert').filter({ hasText: 'JSON 格式有误' }).waitFor()
  await upload([{ name: '测试', url: 'https://test.invalid/tts' }])
  await dialog.getByRole('alert').filter({ hasText: '朗读' }).waitFor()
  await upload([{ pattern: '示例', replacement: '' }])
  await dialog.getByRole('alert').filter({ hasText: '净化规则' }).waitFor()
  const pack = { sources: [extra, { ...source, bookSourceName: '本地更新' }, extra,
    { ...extra, id: 'invalid', bookSourceUrl: 'file:///wrong' }, null] }
  await upload('\ufeff' + JSON.stringify(pack))
  await dialog.locator('.si-review').waitFor()
  assert.deepEqual(await dialog.locator('.si-review b').allInnerTexts(), ['1', '1', '3'])
  assert.deepEqual(await saved(), initial)
  await capture('import-preview')
  await inside('返回').click()
  await dialog.getByText('bookSources.json', { exact: true }).waitFor()
  await inside('预览书源').click()
  await inside('确认导入 2 个书源').click()
  await dialog.waitFor({ state: 'detached' })
  await page.locator('.sm-name').filter({ hasText: '本地更新' }).waitFor()
  const final = await saved()
  assert.equal(final.length, initial.length + 1)
  assert.ok(final.includes('本地更新'))
  assert.equal(final.filter(v => v === extra.bookSourceName).length, 1)
  const added = page.locator('.sm-row').filter({ hasText: extra.bookSourceName })
  const toggle = added.locator('.source-switch')
  const on = await toggle.getAttribute('aria-pressed')
  await toggle.click()
  assert.notEqual(await toggle.getAttribute('aria-pressed'), on)
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-pressed'), on)

  await choose(1)
  await upload({ ...extra, bookSourceUrl:'file:///invalid' })
  assert.ok(await inside('确认导入 0 个书源').isDisabled())
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.deepEqual(await saved(), final)

  await choose(1)
  const many = Array.from({ length: 125 }, (_, i) => ({
    ...extra, id: 'batch-' + i, bookSourceName: '批量测试' + i, bookSourceUrl: 'https://batch-' + i + '.invalid'
  }))
  await upload(many)
  await inside('确认导入 125 个书源').waitFor()
  await dialog.getByText(/新增书源默认关闭/).waitFor()
  assert.equal(await dialog.locator('.si-names em').count(), 50)
  await dialog.getByRole('button', { name: /查看更多/ }).click()
  assert.equal(await dialog.locator('.si-names em').count(), 100)
  await inside('关闭导入').click()
  await added.locator('.sm-hint').click()
  await page.locator('.sm-open .sm-ops .danger').click()
  await page.locator('.shelf-dialog .danger').click()
  await added.waitFor({ state: 'detached' })
  assert.equal((await saved()).length, initial.length)

  // 检测中替换规则时，旧站点的失败结果不能用于批量删除新的条目。
  let finishProbe
  const pending = new Promise(resolve => { finishProbe = resolve })
  const probe = url => url.pathname === '/api/probe'
  const handler = async route => {
    const target = new URL(route.request().url()).searchParams.get('url')
    await pending
    const status = target.startsWith(extra.bookSourceUrl) ? 404 : 200
    return route.fulfill({ json: { status, ms: 50 }, headers: { 'access-control-allow-origin': '*' } })
  }
  await page.route(probe, handler)
  await btn('检测书源延迟').click()
  await page.locator('.sm-progress').waitFor()
  await choose(1)
  await upload(Array(101).fill(extra))
  await inside('确认导入 1 个书源').click()
  await added.waitFor()
  // 删除前的启用状态不应覆盖大包的默认关闭设置。
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
  await page.locator('.sm-progress').waitFor({ state: 'detached' })
  finishProbe()
  await btn('检测书源延迟').click()
  await btn('删除不可用书源').click()
  await added.waitFor({ state: 'detached' })
  assert.deepEqual(await saved(), initial.map(name => name === source.bookSourceName ? '本地更新' : name))
  await page.unroute(probe, handler)
  console.log('PASS URL/file import, preview, type validation, duplicates, local update, enable/disable and deletion')
}
