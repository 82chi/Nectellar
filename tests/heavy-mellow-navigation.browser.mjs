import assert from 'node:assert/strict'
import { chromium, devices, webkit } from 'playwright-core'

const base = process.env.MOBILE_TEST_URL ?? 'http://127.0.0.1:3000'
const home = '/'
const expandedHome = '/?heavyMellow=open'
const now = '2026-01-11T03:00:00.000Z'
const event = {
  id: 'navigation-event', title: 'Saved calendar event', startDate: '2026-01-11', endDate: '2026-01-12',
  allDay: true, startTime: null, endTime: null, color: 'green', memo: 'Keep this memo',
  createdAt: now, updatedAt: now,
}
const task = {
  id: 'navigation-task', title: 'Saved task', status: 'inProgress', starred: true,
  due: { date: '2026-01-12', time: '13:30' }, currentCompletionId: null,
  createdAt: now, updatedAt: now, deletedAt: null,
}

async function readOrSeed(page, seed = false) {
  return page.evaluate(({ event, task, seed }) => new Promise((resolve, reject) => {
    const open = indexedDB.open('nectellar', 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['orbitEvents', 'shredderTasks'], seed ? 'readwrite' : 'readonly')
      const events = tx.objectStore('orbitEvents')
      const tasks = tx.objectStore('shredderTasks')
      if (seed) {
        events.add(event)
        tasks.add(task)
      }
      const savedEvents = events.getAll()
      const savedTasks = tasks.getAll()
      tx.oncomplete = () => { db.close(); resolve([savedEvents.result, savedTasks.result]) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }), { event, task, seed })
}

async function checkHome(page, open) {
  await page.waitForURL(new URL(open ? expandedHome : home, base).href)
  if (!await page.evaluate(() => matchMedia('(min-width: 640px) and (pointer: fine)').matches)) {
    await page.locator('#summary-content').waitFor()
    assert.equal(await page.locator('.summary-toggle, .summary-chevron, .summary-card button').count(), 0)
    for (const path of ['/orbit', '/tasks']) {
      await page.locator('#summary-content a[href="' + path + '"]').waitFor()
    }
  } else {
    await page.locator('.desktop-workspace').waitFor()
    assert.equal(await page.locator('.summary-card').count(), 0)
  }
}

async function checkTitle(page, name, mobile) {
  const heading = page.getByRole('heading', { level: 1, name, exact: true })
  const link = heading.getByRole('link', { name, exact: true })
  assert.equal(await link.getAttribute('href'), expandedHome)
  const metrics = await link.evaluate(element => {
    const style = getComputedStyle(element)
    const parent = getComputedStyle(element.parentElement)
    const rect = element.getBoundingClientRect()
    const { clientWidth, scrollWidth, clientHeight, scrollHeight } = document.documentElement
    return {
      legible: rect.width > 0 && rect.height > 0 && rect.left >= 0 && rect.right <= clientWidth,
      horizontalFit: scrollWidth <= clientWidth,
      verticalFit: scrollHeight <= clientHeight + 1 && scrollY === 0,
      inherits: style.font === parent.font && style.color === parent.color && style.textDecorationLine === 'none',
    }
  })
  assert.ok(metrics.legible && metrics.horizontalFit && metrics.inherits, JSON.stringify(metrics))
  if (name === 'ORBiT' && mobile) assert.equal(metrics.verticalFit, true)
  return link
}

async function run(browser, viewport, language, theme, mobile) {
  const context = await browser.newContext({
    ...(mobile ? devices['iPhone 13'] : {}), viewport, locale: language, deviceScaleFactor: 1,
  })
  try {
    const page = await context.newPage()
    await page.clock.setFixedTime(new Date(now))
    await page.addInitScript(({ language, theme }) => {
      localStorage.setItem('nectellar.preferences.v1', JSON.stringify({ language, theme, weatherLocation: null }))
    }, { language, theme })
    const activate = locator => mobile ? locator.tap() : locator.click()
    await page.goto(new URL(home, base).href)
    await checkHome(page, false)
    await page.goto(new URL('/orbit', base).href)
    await page.locator('.orbit-add:enabled').waitFor()
    await page.waitForFunction(({ language, theme }) =>
      document.documentElement.lang === language && document.documentElement.dataset.theme === theme, { language, theme })
    assert.deepEqual(await readOrSeed(page, true), [[event], [task]])
    await page.reload()

    await activate(await checkTitle(page, 'ORBiT', mobile))
    await checkHome(page, true)
    if (mobile) {
      await page.locator('#summary-content').getByText(event.title, { exact: true }).waitFor()
      await page.locator('#summary-content').getByText(task.title, { exact: true }).waitFor()
      await page.locator('#summary-content .shredder-due').waitFor()
    }

    await page.goBack()
    await page.waitForURL(new URL('/orbit', base).href)
    await checkTitle(page, 'ORBiT', mobile)
    await page.goForward()
    await checkHome(page, true)

    if (mobile) {
      await activate(page.locator('#summary-content a[href="/orbit"]'))
      await page.waitForURL(new URL('/orbit', base).href)
      await page.locator('.orbit-add:enabled').waitFor()
      const entry = page.locator('.orbit-day-agenda .orbit-agenda-row').filter({hasText:event.title})
      await activate(entry)
      const dialog = page.locator('.orbit-dialog[open]')
      await activate(dialog.locator('.orbit-dialog-header > button'))
      await dialog.waitFor({state:'hidden'})
      await activate(page.locator('.wordmark'))
      await checkHome(page, false)
      await activate(page.locator('#summary-content a[href="/tasks"]'))
      await activate(page.locator('.shredder-title'))
      await page.locator('.shredder-edit-form').waitFor()
      await activate(page.locator('.shredder-cancel'))
      await page.locator('.shredder-title').waitFor()
    } else {
      await page.goto(new URL('/tasks', base).href)
    }
    const shredder = await checkTitle(page, 'Shredder', mobile)
    if (mobile) await shredder.tap()
    else {
      await page.keyboard.press('Tab')
      await shredder.focus()
      const hasFocusRing = await shredder.evaluate(element =>
        element.matches(':focus-visible') && getComputedStyle(element).outlineStyle === 'solid')
      assert.equal(hasFocusRing, true)
      await page.keyboard.press('Enter')
    }
    await checkHome(page, true)

    const logo = page.locator('.wordmark')
    assert.equal(await logo.getAttribute('href'), home)
    await activate(logo)
    await checkHome(page, false)
    await page.goBack()
    await checkHome(page, true)
    await page.goForward()
    await checkHome(page, false)

    for (const open of [true, false]) {
      await page.goto(new URL(open ? expandedHome : home, base).href)
      await checkHome(page, open)
      await page.reload()
      await checkHome(page, open)
    }
    assert.deepEqual(await readOrSeed(page), [[event], [task]])
    console.log(mobile ? 'WebKit' : 'Chrome', viewport.width, language, theme, 'PASS')
  } finally {
    await context.close()
  }
}

const mobile = await webkit.launch()
try {
  for (const [width, height, language, theme] of [
    [320, 568, 'ja', 'light'], [375, 667, 'en', 'dark'],
    [390, 844, 'ja', 'dark'], [430, 932, 'en', 'light'],
  ]) {
    await run(mobile, { width, height }, language, theme, true)
  }
} finally {
  await mobile.close()
}

const desktop = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
try {
  await run(desktop, { width: 1280, height: 900 }, 'en', 'dark', false)
} finally {
  await desktop.close()
}
