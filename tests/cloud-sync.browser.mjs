import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { chromium, devices, webkit } from 'playwright-core'

const base = process.env.MOBILE_TEST_URL ?? 'http://127.0.0.1:4324'
const owner = '00000000-0000-4000-8000-000000000001'
const secondOwner = '00000000-0000-4000-8000-000000000002'
const db = new PGlite()

async function rpc(sql, parameters, account = owner) {
  return db.transaction(async tx => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: account, is_anonymous: false })])
    return (await tx.query(sql, parameters)).rows[0].value
  })
}

const write = ({ operation, requestId, payload }, account) =>
  rpc('select nectellar_api.sync_write($1,$2,$3) as value', [operation, requestId, JSON.stringify(payload)], account)
const read = (after = null, account) => rpc('select nectellar_api.sync_read($1) as value', [after], account)

async function setup() {
  await db.exec(String.raw`
    create role anon nologin;
    create role authenticated nologin;
    create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.jwt() returns jsonb language sql stable as
      'select nullif(current_setting(''request.jwt.claims'', true), '''')::jsonb';
    create function auth.uid() returns uuid language sql stable as
      'select (auth.jwt()->>''sub'')::uuid';
    grant usage on schema auth to authenticated;
  `)
  await db.query('insert into auth.users values ($1), ($2)', [owner, secondOwner])
  const root = new URL('../supabase/migrations/', import.meta.url)
  for (const file of (await readdir(root)).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, root), 'utf8'))
  }
  await db.query('insert into nectellar_private.sync_members values ($1), ($2)', [owner, secondOwner])
  await write({ operation: 'rush.replace', requestId: randomUUID(), payload: { revision: '0', value: [
    { id: 'a', name: 'Synthetic A', url: 'https://example.test/a', kind: 'link' },
    { id: 'b', name: 'Synthetic B', url: 'https://example.test/b', kind: 'webApp' },
  ] } })
}

async function device(browser, options) {
  const context = await browser.newContext(options)
  let disconnected = false
  let blockTaskList = false
  await context.route('**/*', async route => {
    if (disconnected) return route.abort('internetdisconnected')
    const url = new URL(route.request().url())
    if (url.origin !== new URL(base).origin) return route.abort()
    if (blockTaskList && /\/pages\/tasks\/index\.vue$/.test(url.pathname)) return route.abort('internetdisconnected')
    if (route.request().resourceType() !== 'document') return route.fallback()
    const response = await route.fetch()
    const html = await response.text()
    assert.ok(html.includes('syncWorkspace:false'))
    return route.fulfill({ response, body: html.replace('syncWorkspace:false', 'syncWorkspace:true') })
  })
  let offline = false
  let resumeNetwork
  let blackhole
  let account = owner
  const session = route => route.fulfill({ json: { user: account ? { id: account } : null } })
  await context.route('**/api/dev/auth/session', async route => {
    if (disconnected) return route.abort('internetdisconnected')
    if (blackhole) {
      await blackhole
      return route.abort('internetdisconnected')
    }
    return session(route)
  })
  await context.route('**/api/dev/auth/logout', route => {
    assert.equal(route.request().method(), 'POST')
    assert.equal(route.request().headers().accept, 'application/json')
    account = null
    return route.fulfill({ status: 204 })
  })
  await context.route('**/api/dev/auth/sync?*', handleSync)
  await context.route('**/api/dev/auth/sync', handleSync)

  async function handleSync(route) {
    if (disconnected) return route.abort('internetdisconnected')
    if (blackhole) {
      await blackhole
      return route.abort('internetdisconnected')
    }
    if (offline) return route.abort('internetdisconnected')
    if (!account) return route.fulfill({ status: 401, json: {} })
    if (route.request().headers()['x-nectellar-sync-owner'] !== account) return route.fulfill({ status: 403, json: {} })
    const requestOwner = account
    try {
      const json = route.request().method() === 'POST'
        ? await write(route.request().postDataJSON(), requestOwner)
        : await read(new URL(route.request().url()).searchParams.get('after'), requestOwner)
      return route.fulfill({ json })
    } catch (error) {
      if (error.code === 'PT409') return route.fulfill({ status: 409, json: {} })
      throw error
    }
  }
  const page = await context.newPage()
  return {
    context, page,
    online: value => { offline = !value },
    blockTaskList: value => { blockTaskList = value },
    async disconnect(value) {
      disconnected = value
      await context.setOffline(value)
    },
    stallNetwork() { blackhole = new Promise(resolve => { resumeNetwork = resolve }) },
    restoreNetwork() { blackhole = undefined; resumeNetwork?.() },
    signIn: value => { account = value },
  }
}

async function go(page, path) {
  await page.goto(new URL(path, base).href)
  await page.locator('.sync-workspace-status summary').first().waitFor()
}

async function refresh(page) {
  await page.locator('.sync-workspace-status > summary').click()
  await page.locator('.sync-workspace-status > button').click()
  await page.locator('.sync-workspace-status > summary').click()
}

let chrome
let safari
try {
  await setup()
  chrome = await chromium.launch({ channel: 'chrome' })
  safari = await webkit.launch()
  const pc = await device(chrome, { viewport: { width: 1280, height: 800 } })
  const phone = await device(safari, { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } })
  await Promise.all([go(pc.page, '/'), go(phone.page, '/')])
  await pc.page.locator('[data-rush-id="a"] .rush-handle').press('ArrowRight')
  await refresh(phone.page)
  await phone.page.locator('.rush-grid > li').first().and(phone.page.locator('[data-rush-id="b"]')).waitFor()
  await phone.page.locator('.language-control').click()
  await phone.page.locator('html[lang="en"]').waitFor()
  await refresh(pc.page)
  await pc.page.locator('html[lang="en"]').waitFor()

  await go(pc.page, '/orbit')
  await pc.page.locator('.orbit-add').click()
  const dialog = pc.page.locator('[aria-labelledby="orbit-dialog-heading"]')
  await dialog.locator('[name="title"]').fill('Two-device calendar')
  await dialog.locator('textarea').fill('Synthetic ORBiT note')
  await dialog.locator('[type="submit"]').click()
  await dialog.waitFor({ state: 'hidden' })
  await go(phone.page, '/orbit')
  await phone.page.getByText('Two-device calendar', { exact: true }).first().waitFor()

  async function orbitEditor(page) {
    const editor = page.locator('[aria-labelledby="orbit-dialog-heading"]')
    await page.getByText('Two-device calendar', { exact: true }).first().click()
    await editor.locator('summary').click()
    await editor.getByRole('button', { name: 'Edit', exact: true }).click()
    return editor
  }
  let phoneDialog = await orbitEditor(phone.page)
  await phone.disconnect(true)
  await phoneDialog.locator('[type="submit"]').click()
  await phoneDialog.waitFor({ state: 'hidden' })
  assert.equal(await phone.page.getByText('1 pending', { exact: true }).count(), 0)
  for (const [before, after] of [
    ['Synthetic ORBiT note', 'First offline ORBiT memo'],
    ['First offline ORBiT memo', 'Latest offline ORBiT memo'],
  ]) {
    phoneDialog = await orbitEditor(phone.page)
    assert.equal(await phoneDialog.locator('textarea').inputValue(), before)
    await phoneDialog.locator('textarea').fill(after)
    await phoneDialog.locator('[type="submit"]').click()
    await phoneDialog.waitFor({ state: 'hidden' })
    await phone.page.getByText('1 pending', { exact: true }).waitFor()
  }
  assert.equal((await read()).data.orbit.events[0].memo, 'Synthetic ORBiT note')
  await phone.disconnect(false)
  await phone.page.getByText('1 pending', { exact: true }).waitFor({ state: 'hidden' })
  assert.equal((await read()).data.orbit.events[0].memo, 'Latest offline ORBiT memo')
  await refresh(pc.page)
  const pcDialog = await orbitEditor(pc.page)
  assert.equal(await pcDialog.locator('textarea').inputValue(), 'Latest offline ORBiT memo')

  await go(phone.page, '/tasks')
  await phone.disconnect(true)
  await phone.page.locator('.shredder-quick-add input').fill('Offline two-device task')
  await phone.page.locator('.shredder-quick-add [type="submit"]').click()
  await phone.page.getByText('1 pending', { exact: true }).waitFor()
  await phone.page.locator('.shredder-quick-add input').filter({ visible: true }).evaluate(input => {
    if (input.value) throw new Error('Quick Add must clear after saving locally')
  })
  assert.equal((await read()).data.shredder.tasks.length, 0)
  const provisionalRow = phone.page.locator('.shredder-row').filter({ hasText: 'Offline two-device task' })
  await provisionalRow.waitFor()
  assert.equal(await provisionalRow.getByRole('link').count(), 0)
  await phone.disconnect(false)
  await provisionalRow.getByRole('link', { name: 'Offline two-device task' }).waitFor()
  await go(pc.page, '/tasks')
  await pc.page.getByText('Offline two-device task', { exact: true }).waitFor()
  assert.equal((await read()).data.shredder.tasks.length, 1)
  const taskTitle = 'Offline two-device task'
  const taskMemo = page => page.locator('[name="shredder-task-memo"]')
  // Direct entry means the list route has never been visited by this document.
  const taskPath = await phone.page.getByRole('link', { name: taskTitle }).getAttribute('href')
  phone.blockTaskList(true)
  await go(phone.page, taskPath)
  await taskMemo(phone.page).waitFor()
  await phone.disconnect(true)
  for (const [before, after] of [
    ['', 'First offline Shredder memo'],
    ['First offline Shredder memo', 'Latest offline Shredder memo'],
  ]) {
    assert.equal(await taskMemo(phone.page).inputValue(), before)
    await taskMemo(phone.page).fill(after)
    await phone.page.getByRole('button', { name: 'Save', exact: true }).click()
    await phone.page.getByText('1 pending', { exact: true }).waitFor()
    assert.equal(new URL(phone.page.url()).pathname, taskPath)
    await phone.page.waitForFunction(() => document.querySelector('.shredder-edit-form [type="submit"]')?.disabled)
  }
  assert.equal(await taskMemo(phone.page).inputValue(), 'Latest offline Shredder memo')
  assert.equal((await read()).data.shredder.tasks[0].memo ?? '', '')
  await phone.page.locator('select[name="status"]').selectOption('inProgress')
  await phone.page.getByRole('button', { name: 'Save', exact: true }).click()
  await phone.page.getByText('1 pending', { exact: true }).waitFor()
  assert.equal(new URL(phone.page.url()).pathname, taskPath)
  assert.equal(await phone.page.locator('select[name="status"]').inputValue(), 'inProgress')
  assert.equal((await read()).data.shredder.tasks[0].status, 'open')
  await phone.disconnect(false)
  await phone.page.getByText('Sync up to date', { exact: true }).waitFor()
  const savedTask = (await read()).data.shredder.tasks[0]
  assert.equal(savedTask.memo, 'Latest offline Shredder memo')
  assert.equal(savedTask.status, 'inProgress')
  phone.blockTaskList(false)
  await refresh(pc.page)
  await pc.page.getByText(taskTitle, { exact: true }).click()
  assert.equal(await taskMemo(pc.page).inputValue(), 'Latest offline Shredder memo')
  await go(pc.page, '/tasks')
  await go(phone.page, '/tasks')
  for (const { page } of [pc, phone]) {
    const source = await page.evaluate(async () => ({
      preferences: localStorage.getItem('nectellar.preferences.v1'),
      databases: typeof indexedDB.databases === 'function' ? (await indexedDB.databases()).map(info => info.name) : [],
    }))
    assert.equal(source.preferences, null)
    assert.ok(!source.databases.includes('nectellar'))
  }
  await go(phone.page, '/')
  const secondTab = await phone.context.newPage()
  await go(secondTab, '/tasks')
  await secondTab.getByText('Offline two-device task', { exact: true }).waitFor()

  phone.online(false)
  await secondTab.locator('.shredder-quick-add input').fill('Owner A private queued task')
  await secondTab.locator('.shredder-quick-add [type="submit"]').click()
  await secondTab.getByText('1 pending', { exact: true }).waitFor()
  await phone.page.getByRole('button', { name: 'Settings', exact: true }).click()
  await phone.page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await phone.page.getByRole('link', { name: /^(Sign in with Google|Googleでログイン)$/ }).waitFor()
  await secondTab.getByText('Offline two-device task', { exact: true }).waitFor({ state: 'hidden' })
  await secondTab.getByText('1 pending', { exact: true }).waitFor({ state: 'hidden' })
  phone.online(true)
  const signOutStatus = await secondTab.evaluate(async account => {
    const response = await fetch('/api/dev/auth/sync', { headers: { 'X-Nectellar-Sync-Owner': account } })
    return response.status
  }, owner)
  assert.equal(signOutStatus, 401)
  await secondTab.close()

  phone.signIn(secondOwner)
  await go(phone.page, '/tasks')
  await phone.page.getByText(/^(同期済み|Sync up to date)$/).waitFor()
  assert.equal(await phone.page.getByText('Offline two-device task', { exact: true }).count(), 0)
  assert.equal(await phone.page.getByText(/Owner A private queued task/).count(), 0)
  assert.deepEqual((await read(null, secondOwner)).data.shredder.tasks, [])
  assert.equal((await read()).data.shredder.tasks.length, 1)
  phone.signIn(owner)
  await refresh(phone.page)
  await phone.page.getByRole('link', { name: 'Owner A private queued task', exact: true }).waitFor()
  assert.equal((await read()).data.shredder.tasks.length, 2)

  const backupContext = await chrome.newContext()
  try {
    const page = await backupContext.newPage()
    await page.goto(new URL('/tasks', base).href)
    await page.locator('.shredder-quick-add input').fill('Preserved backup fixture')
    await page.locator('.shredder-quick-add [type="submit"]').click()
    await page.getByText('Preserved backup fixture', { exact: true }).waitFor()
    await page.goto(new URL('/backup', base).href)
    await page.getByLabel('端末名').fill('Synthetic device')
    await page.getByLabel('暗号化パスフレーズ').fill('synthetic-only-passphrase')
    const [download] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('button', { name: '暗号化バックアップを保存' }).click(),
    ])
    assert.match(download.suggestedFilename(), /^nectellar-.*\.json$/)
    await page.getByLabel('バックアップファイル').setInputFiles(await download.path())
    await page.getByLabel('暗号化パスフレーズ').fill('synthetic-only-passphrase')
    await page.getByRole('button', { name: '開いて比較の基準にする' }).click()
    await page.getByText('shredderTasks · 1', { exact: true }).waitFor()
    await page.goto(new URL('/tasks', base).href)
    await page.getByText('Preserved backup fixture', { exact: true }).waitFor()
  } finally {
    await backupContext.close()
  }
  console.log('Chrome ↔ iPhone WebKit: Rush order, language, ORBiT memo, complete network loss and repeated ORBiT/Shredder edits, session loss, local-data isolation, Settings logout, account switch, queue isolation and encrypted backup passed')
} finally {
  await Promise.all([chrome?.close(), safari?.close()])
  await db.close()
}
