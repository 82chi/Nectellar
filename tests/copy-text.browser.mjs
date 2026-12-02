import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, devices, webkit } from 'playwright-core'

const url = process.env.MOBILE_TEST_URL ?? 'http://127.0.0.1:3000'
const artifacts = process.env.MOBILE_TEST_ARTIFACTS
const now = '2026-11-24T03:00:00.000Z'
const stamp = { createdAt: now, updatedAt: now }
const allDay = { allDay: true, startTime: null, endTime: null, color: 'green', memo: '' }
const noDeadline = { due: null, starred: false, currentCompletionId: null, deletedAt: null }
const stores = ['orbitEvents', 'shredderTasks', 'shredderHistory']
const fixtures = [
  [
    { ...stamp, ...allDay, id: 'anchor', title: 'Long overlap', startDate: '2026-10-15', endDate: '2026-12-02' },
    { ...stamp, ...allDay, id: 'midnight', title: 'Midnight boundary', startDate: '2026-10-31', endDate: '2026-11-01',
      allDay: false, startTime: '20:00', endTime: '00:00' },
    { ...stamp, ...allDay, id: 'night', title: '夜勤', startDate: '2026-11-24', endDate: '2026-11-25',
      allDay: false, startTime: '17:00', endTime: '10:30', memo: '引き継ぎ\n二行目' },
    { ...stamp, ...allDay, id: 'single', title: 'Single day', startDate: '2026-11-30', endDate: '2026-11-30' },
    { ...stamp, ...allDay, id: 'year', title: 'Year bridge', startDate: '2026-12-31', endDate: '2027-01-03' },
  ],
  [
    { ...stamp, ...noDeadline, id: 'open', title: 'Open task', status: 'open', due: { date: '2026-12-01', time: '09:25' } },
    { ...stamp, ...noDeadline, id: 'started', title: 'Started task', status: 'inProgress', starred: true, memo: 'First note\n\nSecond note' },
    { ...stamp, ...noDeadline, id: 'finished', title: 'Completed task', status: 'completed', currentCompletionId: 'completion' },
    { ...stamp, ...noDeadline, id: 'deleted', title: 'Deleted task', status: 'open', deletedAt: now },
  ],
  [{ id: 'completion', taskId: 'finished', kind: 'completed', occurredAt: now, from: 'open', title: 'Completed task', starred: false }],
]

function savedData(page, seed = false) {
  return page.evaluate(({ stores, fixtures, seed }) => new Promise((resolve, reject) => {
    const open = indexedDB.open('nectellar', 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(stores, seed ? 'readwrite' : 'readonly')
      const reads = stores.map((name, index) => {
        const store = tx.objectStore(name)
        if (seed) for (const record of fixtures[index]) store.add(record)
        return store.getAll()
      })
      tx.oncomplete = () => { db.close(); resolve(reads.map(read => read.result)) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }), { stores, fixtures, seed })
}

async function layout(page, mobile) {
  const metrics = await page.evaluate(() => {
    const { clientWidth, scrollWidth, clientHeight, scrollHeight } = document.documentElement
    const month = document.querySelector('.orbit-page > .orbit-month')
    const panel = document.querySelector('dialog.copy-panel[open]')
    const info = rect => rect && { x: rect.x, y: rect.y, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom }
    return {
      width: clientWidth, scrollWidth, height: clientHeight, scrollHeight, scrollY,
      month: info(month?.getBoundingClientRect()), panel: info(panel?.getBoundingClientRect()),
      panelOverflow: panel ? panel.scrollWidth > panel.clientWidth + 1 : false,
      action: info(document.querySelector('.copy-trigger').getBoundingClientRect()),
    }
  })
  assert.ok(metrics.scrollWidth <= metrics.width, JSON.stringify(metrics))
  assert.ok(metrics.action.width >= 44 && metrics.action.height >= 44)
  if (mobile && metrics.month) assert.ok(metrics.scrollHeight <= metrics.height + 1 && metrics.scrollY === 0, JSON.stringify(metrics))
  if (metrics.panel) {
    assert.ok(!metrics.panelOverflow && metrics.panel.x >= 0 && metrics.panel.y >= 0
      && metrics.panel.right <= metrics.width && metrics.panel.bottom <= metrics.height + 1, JSON.stringify(metrics))
  }
  return metrics
}

async function testCopy(browser, { width, height, language, theme, mobile, clipboard }) {
  const context = await browser.newContext({
    ...(mobile ? devices['iPhone 13'] : {}), viewport: { width, height }, deviceScaleFactor: 1, locale: language,
  })
  try {
    if (clipboard === 'native') await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    const activate = control => mobile ? control.tap() : control.click()
    await page.clock.setFixedTime(new Date(now))
    await page.addInitScript(({ language, theme, clipboard }) => {
      localStorage.setItem('nectellar.preferences.v1', JSON.stringify({ language, theme, weatherLocation: null }))
      if (clipboard === 'native') return
      window.clipboardWrites = []
      window.clipboardFailure = null
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        get() {
          if (window.clipboardFailure === 'unavailable') return undefined
          return { async writeText(text) {
            window.clipboardWrites.push({ text, gesture: navigator.userActivation.isActive })
            if (window.clipboardFailure === 'denied') throw new DOMException('Denied', 'NotAllowedError')
          } }
        },
      })
    }, { language, theme, clipboard })
    const copy = page.locator('.copy-trigger')
    const panel = page.locator('.copy-panel')
    const submit = panel.locator('button[type="submit"]')
    const toast = page.locator('.copy-status')
    const fallback = panel.locator('textarea[readonly]')
    const close = panel.locator('.copy-panel-header button')
    const scope = value => panel.locator('input[name="copyScope"][value="' + value + '"]')
    const monthControls = page.locator('.orbit-page > .orbit-month .orbit-month-controls button')
    const chooseDay = day => panel.locator('[data-orbit-date="' + day + '"]')
    let previousWrites = 0

    async function readCopied() {
      await page.waitForFunction(() => document.querySelector('.copy-status')?.textContent.trim())
      await panel.waitFor({ state: 'hidden' })
      if (clipboard === 'native') return page.evaluate(() => navigator.clipboard.readText())
      const records = await page.evaluate(() => clipboardWrites)
      assert.equal(records.length, ++previousWrites)
      assert.equal(records.at(-1).gesture, true)
      return records.at(-1).text
    }

    async function monthCopy() {
      await activate(copy)
      await panel.waitFor()
      assert.equal(await scope('month').isChecked(), true)
      await activate(submit)
      return readCopied()
    }

    async function failAndSelect(mode) {
      await page.evaluate(mode => { window.clipboardFailure = mode }, mode)
      await activate(copy)
      if (new URL(page.url()).pathname === '/orbit') await activate(submit)
      await fallback.waitFor()
      assert.equal(await panel.getByRole('alert').count(), 1)
      await layout(page, mobile)
      await activate(panel.locator('button.primary-control'))
      const selection = await fallback.evaluate(field => ({
        start: field.selectionStart, end: field.selectionEnd, length: field.value.length,
      }))
      assert.equal(selection.start, 0)
      assert.equal(selection.end, selection.length)
      assert.ok(selection.length > 0)
      await activate(close)
      await panel.waitFor({ state: 'hidden' })
      assert.equal(await copy.evaluate(control => document.activeElement === control), true)
      await page.evaluate(() => { window.clipboardFailure = null })
    }

    await page.goto(new URL('/tasks', url).href)
    await copy.waitFor()
    await page.locator('.copy-trigger:enabled').waitFor()
    await activate(copy)
    assert.match(await readCopied(), /対象タスクなし|No tasks in scope/)

    await page.goto(new URL('/orbit', url).href)
    previousWrites = 0
    await page.locator('.orbit-add:enabled').waitFor()
    assert.match(await monthCopy(), /対象予定なし|No events in scope/)
    const original = await savedData(page, true)
    await page.reload()
    previousWrites = 0
    await page.locator('.orbit-add:enabled').waitFor()
    await page.waitForFunction(({ language, theme }) =>
      document.documentElement.lang === language && document.documentElement.dataset.theme === theme, { language, theme })

    const before = await layout(page, mobile)
    await activate(copy)
    await panel.waitFor()
    assert.equal(await copy.getAttribute('aria-expanded'), 'true')
    assert.equal(await scope('month').isChecked(), true)
    const during = await layout(page, mobile)
    assert.deepEqual(before.month, during.month)
    if (artifacts && (width === 320 || width === 390)) {
      await mkdir(artifacts, { recursive: true })
      await page.screenshot({ path: join(artifacts, 'orbit-copy-' + width + '-' + theme + '.png') })
    }
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await activate(copy)
    await panel.waitFor()
    if (mobile) await page.touchscreen.tap(2, 2)
    else await page.mouse.click(2, 2)
    await panel.waitFor({ state: 'hidden' })

    const november = await monthCopy()
    assert.match(november, /2026-11-01[〜–]2026-11-30/)
    assert.match(november, /Long overlap/)
    assert.match(november, /Single day/)
    assert.match(november, /引き継ぎ\r?\n {2}二行目/)
    assert.equal(november.match(/夜勤/g).length, 1)
    assert.doesNotMatch(november, /Midnight boundary|Year bridge/)

    await activate(monthControls.nth(1))
    const december = await monthCopy()
    assert.match(december, /2026-12-01[〜–]2026-12-31/)
    assert.match(december, /Year bridge/)
    assert.doesNotMatch(december, /夜勤/)
    await activate(monthControls.first())
    assert.equal(await monthCopy(), november)

    await activate(copy)
    await scope('range').check()
    const start = panel.locator('.orbit-date-input').first()
    const end = panel.locator('.orbit-date-input').last()
    assert.equal((await start.innerText()).trim(), '2026-11-01')
    assert.equal((await end.innerText()).trim(), '2026-11-30')
    await activate(start)
    await activate(panel.locator('.orbit-month-controls button').last())
    await activate(chooseDay('2026-12-05'))
    assert.equal(await submit.isDisabled(), true)
    assert.equal(await panel.getByRole('alert').count(), 1)
    await activate(end)
    await activate(panel.locator('.orbit-month-controls button').last())
    await activate(chooseDay('2027-01-03'))
    assert.equal(await submit.isEnabled(), true)
    await activate(submit)
    const range = await readCopied()
    assert.match(range, /2026-12-05[〜–]2027-01-03/)
    assert.match(range, /Year bridge/)
    assert.doesNotMatch(range, /Long overlap|夜勤/)

    await activate(copy)
    await scope('all').check()
    await activate(submit)
    const all = await readCopied()
    assert.match(all, /Midnight boundary/)
    assert.match(all, /Year bridge/)
    assert.match(all, /夜勤/)
    if (clipboard !== 'native') await failAndSelect(width === 375 ? 'unavailable' : 'denied')
    assert.equal(new URL(page.url()).pathname, '/orbit')
    await activate(page.getByRole('heading', { level: 1 }).getByRole('link'))
    await page.waitForURL(new URL('/?heavyMellow=open', url).href)
    await page.locator('.summary-toggle[aria-expanded="true"]').waitFor()
    await page.locator('.summary-detail-link[href="/tasks"]').click()
    if (clipboard !== 'native') previousWrites = (await page.evaluate(() => clipboardWrites)).length
    await page.locator('.copy-trigger:enabled').waitFor()
    const { action: initialCopyButton } = await layout(page, mobile)
    const originalColor = await copy.evaluate(button => getComputedStyle(button).backgroundColor)
    await activate(copy)
    const tasks = await readCopied()
    assert.match(tasks, /Started task[\s\S]+Open task/)
    assert.match(tasks, /2026-12-01 09:25/)
    assert.match(tasks, /未設定|Not set/)
    assert.match(tasks, /Star：あり|Star: Yes/)
    assert.doesNotMatch(tasks, /Completed task|Deleted task/)
    assert.match(tasks, /(?:メモ：|Notes:)\r?\nFirst note\r?\n\r?\nSecond note/)
    assert.equal([...tasks.matchAll(/メモ：|Notes:/g)].length, 1)
    assert.equal(await toast.evaluate(status => status.classList.contains('sr-only')), true)
    assert.equal(await copy.evaluate(button => button.classList.contains('copy-trigger--copied')), true)
    assert.equal(await copy.locator('.lucide-check').isVisible(), true)
    assert.notEqual(await copy.evaluate(button => getComputedStyle(button).backgroundColor), originalColor)
    assert.deepEqual((await layout(page, mobile)).action, initialCopyButton)

    if (width === 320 || !mobile) {
      const copiedButton = page.locator('.copy-trigger--copied')
      await page.waitForTimeout(850)
      await activate(copy)
      assert.equal(await readCopied(), tasks)
      const copiedAt = await page.evaluate(() => performance.now())
      await page.waitForTimeout(850)
      assert.equal(await copiedButton.isVisible(), true, 'second success lasts beyond the first timer')
      await copiedButton.waitFor({ state: 'hidden', timeout: 2500 })
      assert.equal(await copy.locator('.lucide-copy').isVisible(), true)
      const elapsed = await page.evaluate(start => performance.now() - start, copiedAt)
      assert.ok(elapsed >= 1400 && elapsed < 2200, 'copy feedback lasts about 1.5 seconds: ' + elapsed)
    }
    if (clipboard !== 'native') {
      await failAndSelect(width === 375 ? 'denied' : 'unavailable')
      assert.equal(await copy.locator('.lucide-check').count(), 0)
    }
    assert.deepEqual(await savedData(page), original)
    await activate(page.getByRole('heading', { level: 1 }).getByRole('link'))
    await page.waitForURL(new URL('/?heavyMellow=open', url).href)
    console.log(mobile ? 'WebKit' : 'Chrome', width, language, theme, clipboard, 'PASS')
  } finally {
    await context.close()
  }
}

const ios = await webkit.launch()
try {
  for (const [width, height, language, theme] of [
    [320, 568, 'ja', 'light'], [375, 667, 'en', 'dark'],
    [390, 844, 'ja', 'dark'], [430, 932, 'en', 'light'],
  ]) await testCopy(ios, { width, height, language, theme, mobile: true, clipboard: 'mocked' })
} finally {
  await ios.close()
}

const desktop = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
try {
  await testCopy(desktop, { width: 1280, height: 900, language: 'en', theme: 'dark', mobile: false, clipboard: 'native' })
} finally {
  await desktop.close()
}
