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
  const context = await browser.newContext({ ...options, serviceWorkers: 'block' })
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
  await context.route('**/api/**/session', async route => {
    if (disconnected) return route.abort('internetdisconnected')
    if (blackhole) {
      await blackhole
      return route.abort('internetdisconnected')
    }
    return session(route)
  })
  await context.route('**/api/**/logout', route => {
    assert.equal(route.request().method(), 'POST')
    assert.equal(route.request().headers().accept, 'application/json')
    account = null
    return route.fulfill({ status: 204 })
  })
  await context.route('**/api/**/sync?*', handleSync)
  await context.route('**/api/**/sync', handleSync)

  async function handleSync(route) {
    if (disconnected) return route.abort('internetdisconnected')
    if (blackhole) {
      await blackhole
      return route.abort('internetdisconnected')
    }
    if (offline) return route.abort('internetdisconnected')
    if (!account) return route.fulfill({ status: 401, json: {} })
    if (route.request().headers()['x-nectellar-sync-owner'] !== account) return route.fulfill({ status: 403, json: {} })
    const scope=route.request().headers()['x-nectellar-sync-scope']; assert.ok(['rush-v2','records-v3'].includes(scope))
    const requestOwner = account
    try {
      const json = route.request().method() === 'POST'
        ? await write(route.request().postDataJSON(), requestOwner)
        : await read(new URL(route.request().url()).searchParams.get('after'), requestOwner)
      if(json.data && scope==='records-v3') json.data={orbit:json.data.orbit,shredder:json.data.shredder}
      else if (json.data) json.data = json.data.rush ? { rush: json.data.rush } : {}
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
  await page.locator('.sync-workspace-status .sync-panel > button').click()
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
  for (const page of [phone.page, pc.page]) {
    const icon = page.locator('.header-actions > :first-child > summary[data-sync="ready"]')
    await icon.waitFor()
    const panel = page.locator('.sync-panel')
    assert.equal(await panel.isVisible(), false)
    await icon.press('Enter')
    await panel.waitFor()
    await icon.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await icon.click()
    await panel.waitFor()
    await page.locator('.wordmark').click()
    await panel.waitFor({ state: 'hidden' })
  }
  const page = phone.page
  page.setDefaultTimeout(9000)
  const requests = []
  await page.route('**/api/**/**', async route => {
    requests.push(route.request().method())
    await new Promise(resolve => setTimeout(resolve, 200))
    return route.fallback()
  })
  const times = {}
  async function measure(name, selector, condition, arg) {
    const elapsed = await page.evaluate(async ({ selector, source, arg }) => {
      const el = document.querySelector(selector)
      if (!el || el.disabled) throw new Error('Not operable: ' + selector)
      const observed = new Function('arg', 'return (' + source + ')(arg)')
      const start = performance.now()
      if (selector === '.rush-handle') el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
      else el.click()
      while (!observed(arg)) {
        if (performance.now() - start > 3000) throw new Error('Not reflected: ' + selector)
        await new Promise(requestAnimationFrame)
      }
      return Math.round(performance.now() - start)
    }, { selector, source: String(condition), arg })
    ;(times[name] ??= []).push(elapsed)
  }
  for (let i = 0; i < 5; i++) {
    await measure('language', '.language-control', lang => document.documentElement.lang === lang, i%2 ? 'ja' : 'en')
    await measure('theme', '.language-control + button', theme => document.documentElement.dataset.theme === theme, i%2 ? 'light' : 'dark')
  }
  assert.equal(await pc.page.locator('html').getAttribute('lang'), 'ja')
  assert.deepEqual(requests, [])
  const list = p => p.locator('.rush-card-name').allTextContents()
  async function add(name) {
    await page.locator('.rush-add').click()
    await page.locator('.rush-editor input[name=url]').fill('https://' + name + '.example.test')
    await page.locator('.rush-editor input[name=name]').fill(name)
    await measure('add', '.rush-editor [type=submit]', name =>
      [...document.querySelectorAll('.rush-card-name')].some(e => e.textContent === name), name)
  }
  await phone.disconnect(true)
  for (let i=0; i<5; i++) await add('test' + i)
  for (let i=0; i<5; i++) {
    await page.locator('.rush-handle').last().click()
    await page.locator('.rush-editor input[name=name]').fill('edited' + i)
    await measure('edit', '.rush-editor [type=submit]', name =>
      [...document.querySelectorAll('.rush-card-name')].at(-1)?.textContent === name, 'edited' + i)
    await measure('reorder', '.rush-handle', id => document.querySelector('.rush-card').dataset.rushId === id, i%2 ? 'a' : 'b')
  }
  await page.locator('.rush-handle').last().click()
  page.once('dialog', d => d.accept())
  await page.locator('.rush-delete').click()
  await page.locator('.rush-editor').waitFor({state:'hidden'})
  const expected = ['Synthetic B','Synthetic A','test0','test1','test2','test3']
  assert.deepEqual(await list(page), expected)
  assert.equal((await read()).data.rush.length, 2)
  await phone.disconnect(false)
  await page.locator('[data-sync="ready"]').waitFor()
  assert.deepEqual((await read()).data.rush.map(r => r.name), expected)
  await refresh(pc.page)
  await pc.page.locator('.desktop-launcher button').click()
  await pc.page.locator('.rush-card-name').filter({hasText:'test3'}).waitFor()
  assert.deepEqual(await list(pc.page), expected)
  await go(page, '/orbit')
  await page.locator('[data-sync="ready"]').waitFor()
  requests.length = 0
  await phone.disconnect(true)
  for (let i=0; i<5; i++) {
    await page.locator('.orbit-add').click()
    await page.locator('.orbit-form [name=title]').fill('Local event ' + i)
    await measure('orbit', '.orbit-form [type=submit]', n => document.querySelector('main').textContent.includes(n), 'Local event ' + i)
  }
  assert.deepEqual(requests, [])
  await phone.disconnect(false)
  await go(page,'/tasks')
  await page.locator('[data-sync="ready"]').waitFor()
  requests.length = 0
  await phone.disconnect(true)
  for (let i=0; i<5; i++) {
    await page.locator('.shredder-quick-add input').fill('Local task ' + i)
    await measure('task', '.shredder-quick-add [type=submit]', n => document.querySelector('main').textContent.includes(n), 'Local task ' + i)
  }
  await phone.disconnect(false)
  console.log('Local action to DOM update (ms)', times)
  await page.waitForTimeout(2200)
  const idle = requests.length
  await page.waitForTimeout(5500)
  assert.equal(requests.length, idle)
  assert.ok(requests.includes('POST'))
  assert.equal((await read()).data.shredder.tasks.length, 5)
  assert.equal((await read()).data.orbit.events.length, 5)
  await go(pc.page,'/tasks')
  await pc.page.getByText('Local task 4',{exact:true}).waitFor()
  await pc.page.locator('.shredder-quick-add input').fill('PC task')
  await pc.page.locator('.shredder-quick-add [type="submit"]').click()
  await pc.page.getByText('PC task',{exact:true}).waitFor()
  await pc.page.waitForTimeout(1200)
  await go(page,'/tasks')
  await page.getByText('PC task',{exact:true}).waitFor()
  await page.getByText('Local task 4',{exact:true}).waitFor()
  assert.equal(await page.locator('html').getAttribute('data-theme'),'dark')
  await go(page,'/')
  await page.locator('[data-sync="ready"]').waitFor()
  await add('onlineone')
  await add('onlinetwo')
  await page.locator('[data-sync="ready"]').waitFor()
  assert.deepEqual((await read()).data.rush.map(r=>r.name), [...expected,'onlineone','onlinetwo'])
  await go(pc.page,'/?heavyMellow=open')
  await go(page,'/?heavyMellow=open')
  await pc.page.locator('[data-sync="ready"]').waitFor()
  await page.locator('[data-sync="ready"]').waitFor()
  await pc.page.locator('.desk-task-list [data-task-select]').filter({hasText:'PC task'}).waitFor()
  assert.equal(await pc.page.locator('.desk-task-list [data-task-select]').count(), 6)
  assert.equal(await pc.page.locator('.desk-day .desk-event, .desk-all-day .desk-event').count(), 5)
  assert.equal(await page.locator('.summary-card').count(), 1)
  // Verify the same order through both real UI paths and the simulated authenticated DB.
  const desktop = pc.page
  const order = p => p.locator('[data-task-id]').evaluateAll(rows => rows.map(row => row.dataset.taskId))
  const original = await order(desktop)
  const target = async (p, id) => {
    const el = p.locator('[data-task-id="' + id + '"]')
    const box = await el.boundingBox()
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  async function drag(p, from, to, touch = false, cancel = false) {
    const start = await target(p, from)
    const end = await target(p, to)
    const send = (type, point) => p.evaluate(({ type, point }) => {
      const node = document.elementFromPoint(point.x, point.y)
      const finger = { identifier: 12, target: node, clientX: point.x, clientY: point.y }
      const touches = type === 'touchend' || type === 'touchcancel' ? [] : [finger]
      const event = new Event(type,{bubbles:true,cancelable:true})
      Object.defineProperties(event,{touches:{value:touches},changedTouches:{value:[finger]}})
      node.dispatchEvent(event)
    }, {type, point})
    if (touch) await send('touchstart',start)
    else { await p.mouse.move(start.x,start.y); await p.mouse.down() }
    await p.locator('.task-drag-preview').waitFor()
    if (touch) await send('touchmove',end)
    else await p.mouse.move(end.x,end.y,{steps:6})
    await p.locator('.task-dragging [data-task-id][style*="translateY"]').first().waitFor()
    assert.equal(await p.locator('.task-insert').count(), 0)
    assert.deepEqual(await order(p),touch ? expectedOrder : original)
    if (touch) await send(cancel?'touchcancel':'touchend',end)
    else { if (cancel) await p.keyboard.press('Escape'); await p.mouse.up() }
    await p.locator('.task-drag-preview').waitFor({state:'hidden'})
    const expected = [...(touch ? expectedOrder : original)]
    if (!cancel) {
      const targetIndex = expected.indexOf(to)
      expected.splice(targetIndex, 0, ...expected.splice(expected.indexOf(from), 1))
    }
    assert.deepEqual(await order(p), expected)
  }
  await drag(desktop,original[0],original[2],false,true)
  assert.deepEqual(await order(desktop),original)
  assert.equal((await read()).data.shredder.order,undefined)
  await drag(desktop,original[0],original[2])
  const expectedOrder = [original[1],original[2],original[0],...original.slice(3)]
  assert.deepEqual(await order(desktop),expectedOrder)
  await desktop.waitForResponse(response => response.request().method() === 'POST'
    && response.url().endsWith('/sync') && response.request().postDataJSON().operation === 'task.order')
  await desktop.reload()
  await desktop.locator('.desk-task-list [data-task-select]').first().waitFor()
  assert.deepEqual(await order(desktop),expectedOrder)
  await go(page,'/tasks')
  await page.locator('[data-sync=ready]').waitFor()
  assert.deepEqual(await order(page),expectedOrder)
  await phone.disconnect(true)
  await drag(page,original[0],original[1],true)
  assert.deepEqual(await order(page),original)
  assert.deepEqual((await read()).data.shredder.order.ids,expectedOrder)
  await phone.disconnect(false)
  await page.locator('[data-sync=ready]').waitFor()
  await page.reload()
  await page.locator('[data-sync=ready]').waitFor()
  assert.deepEqual(await order(page),original)
  await refresh(desktop)
  await desktop.waitForFunction(id=>document.querySelector('[data-task-id]')?.dataset.taskId===id,original[0])
  assert.deepEqual(await order(desktop),original)
  console.log('Desktop and touch reorder, cancellation, offline retry and reload passed')
  const noteId = original[0]
  await page.locator('[data-task-id="' + noteId + '"] .shredder-title').click()
  const field = page.locator('[name=shredder-task-memo]')
  const feedback = page.locator('.shredder-memo-status')
  const waiting = /Waiting to sync|同期待ち/
  const saved = /^(Saved|保存されました)$/
  await feedback.filter({hasText:saved}).waitFor()
  await phone.disconnect(true)
  await field.fill('Offline memo')
  await field.press('End')
  await field.press('!')
  await feedback.filter({hasText:waiting}).waitFor()
  assert.equal((await read()).data.shredder.tasks.find(t => t.id === noteId).memo, '')
  await phone.disconnect(false)
  await feedback.filter({hasText:saved}).waitFor()
  assert.equal((await read()).data.shredder.tasks.find(t => t.id === noteId).memo, 'Offline memo!')
  await refresh(desktop)
  await desktop.locator('[data-task-id="' + noteId + '"] [data-task-select]').click()
  await desktop.waitForFunction(() => document.querySelector('#desktop-notes')?.value === 'Offline memo!')
  await desktop.locator('#desktop-notes').fill('PC edit')
  await desktop.locator('.shredder-memo-status').filter({hasText:saved}).waitFor()
  assert.equal((await read()).data.shredder.tasks.find(t => t.id === noteId).memo, 'PC edit')
  await refresh(page)
  await page.waitForFunction(() => document.querySelector('[name=shredder-task-memo]')?.value === 'PC edit')
  await go(page,'/tasks')
  console.log('Memo offline, acknowledgement and two-way sync passed')
  await page.locator('[data-task-id="' + noteId + '"] .shredder-title').click()
  await page.locator('.shred-add button').click()
  await page.locator('.shred-add input').fill('Phone check')
  await page.locator('.shred-add button').click()
  await page.locator('.shreds [role=checkbox]').click()
  await page.locator('.confetti [role=checkbox]').waitFor()
  await feedback.filter({hasText:saved}).waitFor()
  await page.reload()
  await page.locator('.confetti [role=checkbox]').waitFor()
  await refresh(desktop)
  await desktop.locator('.confetti [role=checkbox]').click()
  await desktop.locator('.shreds [role=checkbox]').waitFor()
  await desktop.locator('.shredder-memo-status').filter({hasText:saved}).waitFor()
  await refresh(page)
  await page.locator('.shreds [role=checkbox]').waitFor()
  assert.equal(await field.inputValue(),'PC edit')
  await go(page,'/tasks')
  console.log('SHREDS and CONFETTI sync passed')
  // A dated W task uses one record even when the calendar is opened from another device.
  await page.locator('.shredder-quick-add input').fill('W1900-2300')
  await page.locator('.shredder-quick-add [type=submit]').click()
  await page.getByText('W1900-2300',{exact:true}).click()
  const today = await page.evaluate(()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10))
  await page.locator('[name=dueDate]').fill(today)
  await page.locator('.shredder-edit-form [type=submit]').click()
  await page.waitForURL('**/tasks')
  await page.waitForTimeout(1200)
  await refresh(desktop)
  const work = desktop.locator('.desk-event[title*="W1900-2300"]')
  await work.waitFor()
  assert.equal(await work.count(),1)
  await work.click()
  const modal = desktop.locator('.orbit-dialog--work')
  await modal.locator('.shred-add button').click()
  await modal.locator('.shred-add input').fill('Study')
  await modal.locator('.shred-times select').first().selectOption('19:00')
  await modal.locator('.shred-times select').last().selectOption('20:00')
  await modal.locator('.shred-add button').click()
  await modal.locator('.shreds [role=checkbox]').click()
  await modal.locator('.shreds [data-state=inProgress]').waitFor()
  await desktop.locator('.desk-task-detail .shredder-memo-status').filter({hasText:saved}).waitFor()
  assert.equal((await read()).data.shredder.tasks.find(task=>task.title === 'W1900-2300').shreds[0].inProgress,true)
  await modal.locator('.shred-label').click()
  await modal.locator('.shred-rename input').fill('Updated study')
  await modal.locator('.shred-rename input').press('Enter')
  await modal.locator('.shreds [data-state=inProgress]').waitFor()
  await modal.locator('.shreds [role=checkbox]').click()
  await modal.locator('.confetti [role=checkbox]').waitFor()
  await desktop.locator('.desk-task-detail .shredder-memo-status').filter({hasText:saved}).waitFor()
  const cloud = (await read()).data
  assert.equal(cloud.orbit.events.filter(event=>event.title === 'W1900-2300').length,0)
  const linked = cloud.shredder.tasks.find(task=>task.title === 'W1900-2300')
  assert.equal(linked.shreds[0].completed,true)
  assert.equal(linked.shreds[0].title,'Updated study')
  assert.equal(linked.shreds[0].startTime,'19:00')
  assert.equal(linked.status,'open')
  await refresh(page)
  await page.getByText('W1900-2300',{exact:true}).click()
  await page.locator('.confetti [role=checkbox]').waitFor()
  assert.match(await page.locator('.confetti .shred-label').innerText(),/Updated study/)
  await go(page,'/tasks')
  console.log('W projection and linked checks passed')
  const secondTab = await phone.context.newPage()
  await go(secondTab, '/tasks')
  await secondTab.getByText('Local task 4', {exact:true}).waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await page.getByRole('link', { name: /^(Sign in with Google|Googleでログイン)$/ }).waitFor()
  await secondTab.getByText('Local task 4', {exact:true}).waitFor({state:'hidden'})
  await secondTab.close()
  phone.signIn(secondOwner)
  await go(page,'/tasks')
  await page.locator('[data-sync="ready"]').waitFor()
  assert.equal(await page.locator('.shredder-row').count(),0)
  assert.equal(await page.locator('html').getAttribute('lang'),'ja')
  phone.signIn(owner)
  await go(page,'/tasks')
  await page.getByText('Local task 4',{exact:true}).waitFor()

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
  console.log('Rush and workspace sync, offline local writes, logout, owner isolation and backup passed')
} finally {
  await Promise.all([chrome?.close(), safari?.close()])
  await db.close()
}
