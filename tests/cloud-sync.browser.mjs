import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { chromium, devices, webkit } from 'playwright-core'

const base = process.env.MOBILE_TEST_URL ?? 'http://127.0.0.1:4324'
const owner = '00000000-0000-4000-8000-000000000001'
const db = new PGlite()

async function rpc(sql, parameters) {
  return db.transaction(async tx => {
    await tx.exec('set local role authenticated')
    await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: owner, is_anonymous: false })])
    return (await tx.query(sql, parameters)).rows[0].value
  })
}

const write = ({ operation, requestId, payload }) =>
  rpc('select nectellar_api.sync_write($1,$2,$3) as value', [operation, requestId, JSON.stringify(payload)])
const read = (after = null) => rpc('select nectellar_api.sync_read($1) as value', [after])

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
  await db.query('insert into auth.users values ($1)', [owner])
  const root = new URL('../supabase/migrations/', import.meta.url)
  for (const file of (await readdir(root)).filter(name => name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file, root), 'utf8'))
  }
  await db.query('insert into nectellar_private.sync_members values ($1)', [owner])
  await write({ operation: 'rush.replace', requestId: randomUUID(), payload: { revision: '0', value: [
    { id: 'a', name: 'Synthetic A', url: 'https://example.test/a', kind: 'link' },
    { id: 'b', name: 'Synthetic B', url: 'https://example.test/b', kind: 'webApp' },
  ] } })
}

async function device(browser, options) {
  const context = await browser.newContext(options)
  await context.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== new URL(base).origin) return route.abort()
    if (route.request().resourceType() !== 'document') return route.fallback()
    const response = await route.fetch()
    const html = await response.text()
    assert.ok(html.includes('syncWorkspace:false'))
    return route.fulfill({ response, body: html.replace('syncWorkspace:false', 'syncWorkspace:true') })
  })
  let offline = false
  let authorized = true
  await context.route('**/api/dev/auth/session', route => route.fulfill({ json: { user: authorized ? { id: owner } : null } }))
  await context.route('**/api/dev/auth/sync?*', handleSync)
  await context.route('**/api/dev/auth/sync', handleSync)

  async function handleSync(route) {
    if (offline) return route.abort('internetdisconnected')
    if (!authorized) return route.fulfill({ status: 401, json: {} })
    assert.equal(route.request().headers()['x-nectellar-sync-owner'], owner)
    try {
      const json = route.request().method() === 'POST'
        ? await write(route.request().postDataJSON())
        : await read(new URL(route.request().url()).searchParams.get('after'))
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
    signOut: () => { authorized = false },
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

  await go(phone.page, '/tasks')
  phone.online(false)
  await phone.page.locator('.shredder-quick-add input').fill('Offline two-device task')
  await phone.page.locator('.shredder-quick-add [type="submit"]').click()
  await phone.page.getByText('1 pending', { exact: true }).waitFor()
  assert.equal((await read()).data.shredder.tasks.length, 0)
  phone.online(true)
  await phone.page.evaluate(() => window.dispatchEvent(new Event('online')))
  await phone.page.getByText('Offline two-device task', { exact: true }).waitFor()
  await go(pc.page, '/tasks')
  await pc.page.getByText('Offline two-device task', { exact: true }).waitFor()
  assert.equal((await read()).data.shredder.tasks.length, 1)
  assert.equal((await read()).data.orbit.events[0].memo, 'Synthetic ORBiT note')
  for (const { page } of [pc, phone]) {
    const source = await page.evaluate(async () => ({
      preferences: localStorage.getItem('nectellar.preferences.v1'),
      databases: typeof indexedDB.databases === 'function' ? (await indexedDB.databases()).map(info => info.name) : [],
    }))
    assert.equal(source.preferences, null)
    assert.ok(!source.databases.includes('nectellar'))
  }
  phone.signOut()
  await refresh(phone.page)
  await phone.page.getByText(/^(Sync session unavailable|同期用セッションを確認できません)$/).waitFor()
  await phone.page.getByText('Offline two-device task', { exact: true }).waitFor({ state: 'hidden' })

  const backupContext = await chrome.newContext()
  try {
    const page = await backupContext.newPage()
    await page.goto(new URL('/tasks', base).href)
    await page.locator('.shredder-quick-add input').fill('Preserved backup fixture')
    await page.locator('.shredder-quick-add [type="submit"]').click()
    await page.getByText('Preserved backup fixture', { exact: true }).waitFor()
    await page.goto(new URL('/dev-backup', base).href)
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
  console.log('Chrome ↔ iPhone WebKit: Rush order, language, ORBiT memo, offline Shredder retry, session loss, local-data isolation and encrypted backup passed')
} finally {
  await Promise.all([chrome?.close(), safari?.close()])
  await db.close()
}
