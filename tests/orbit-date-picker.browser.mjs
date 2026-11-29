import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { devices, webkit } from 'playwright-core'

const url = process.env.MOBILE_TEST_URL ?? 'http://127.0.0.1:3000'
const artifacts = process.env.MOBILE_TEST_ARTIFACTS
const cases = [
  { width: 320, height: 568, language: 'ja', theme: 'light', start: '2026-01-11', end: '2026-01-13', between: '2026-01-12', nextStart: '2026-01-15' },
  { width: 375, height: 667, language: 'en', theme: 'dark', start: '2026-01-11', end: '2026-01-13', between: '2026-01-12', nextStart: '2026-01-15' },
  { width: 390, height: 844, language: 'ja', theme: 'dark', start: '2026-01-28', end: '2026-02-03', between: '2026-02-02' },
  { width: 430, height: 932, language: 'en', theme: 'light', start: '2026-12-30', end: '2027-01-07', between: '2027-01-06' },
]
const strings = {
  ja: { start: '開始日', end: '終了日', markers: ['開始', '終了', '両方'] },
  en: { start: 'Start date', end: 'End date', markers: ['Start', 'End', 'Both'] },
}

function storedEvents(page) {
  return page.evaluate(() => new Promise((resolve, reject) => {
    const open = indexedDB.open('nectellar', 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('orbitEvents', 'readonly')
      const read = tx.objectStore('orbitEvents').getAll()
      tx.oncomplete = () => { db.close(); resolve(read.result) }
      tx.onabort = () => { db.close(); reject(tx.error) }
    }
  }))
}

async function checkLayout(dialog) {
  const layout = await dialog.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const scroller = element.querySelector('.orbit-date-picker')
    const buttons = [...element.querySelectorAll('.orbit-form-actions button')]
    const { clientWidth, clientHeight, scrollWidth, scrollHeight } = document.documentElement
    return {
      fits: rect.left >= 0 && rect.right <= clientWidth && rect.top >= 0 && rect.bottom <= clientHeight,
      pageFits: scrollWidth <= clientWidth && scrollHeight <= clientHeight + 1 && scrollY === 0,
      pickerFits: scroller.scrollWidth <= scroller.clientWidth + 1,
      buttonsAccessible: buttons.every(button => {
        const bounds = button.getBoundingClientRect()
        return bounds.height >= 44 && bounds.bottom <= visualViewport.height + visualViewport.offsetTop
          && button.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2))
      }),
    }
  })
  assert.deepEqual(layout, { fits: true, pageFits: true, pickerFits: true, buttonsAccessible: true })
}

async function run(browser, { width, height, language, theme, start, end, between, nextStart }) {
  const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width, height }, locale: language, deviceScaleFactor: 1 })
  try {
    const page = await context.newPage()
    const labels = strings[language]
    const format = date => new Intl.DateTimeFormat(language === 'ja' ? 'ja-JP' : 'en-US', {
      year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'UTC',
    }).format(new Date(date))
    await page.clock.setFixedTime(new Date(start + 'T03:00:00Z'))
    await page.addInitScript(({ language, theme }) => {
      localStorage.setItem('nectellar.preferences.v1', JSON.stringify({ language, theme, weatherLocation: null }))
    }, { language, theme })
    await page.goto(new URL('/orbit', url).href)
    await page.waitForFunction(({ language, theme }) =>
      document.documentElement.lang === language && document.documentElement.dataset.theme === theme, { language, theme })

    const dialog = page.locator('.orbit-dialog--form')
    const eventDialog = page.locator('dialog[aria-labelledby="orbit-dialog-heading"]')
    const picker = dialog.locator('.orbit-date-picker')
    const form = dialog.locator('form')
    const startButton = form.locator('[name="startDate"]')
    const endButton = form.locator('[name="endDate"]')
    const save = form.locator('[type="submit"]')
    const cell = date => picker.locator('[data-orbit-date="' + date + '"]')
    const marker = date => cell(date).locator('small')
    const summary = form.locator('.orbit-date-range-summary dd')
    const nextMonth = picker.locator('.orbit-month-controls button').last()
    const previousMonth = picker.locator('.orbit-month-controls button').first()
    const cancelPicker = form.locator('.orbit-form-actions button').first()
    const applyDate = form.locator('.orbit-form-actions button').last()
    const goToEndMonth = start.slice(0, 7) !== end.slice(0, 7)
    const priorDay = new Date(Date.parse(start) - 86_400_000).toISOString().slice(0, 10)

    await page.locator('.orbit-add').tap()
    await form.locator('[name="title"]').fill('ORBiT range test')
    await endButton.tap()
    await checkLayout(dialog)
    assert.equal(await page.locator('dialog[open]').count(), 1)
    assert.deepEqual(await summary.allTextContents(), [format(start), format(start)])
    assert.equal(await cell(priorDay).isDisabled(), true)
    assert.equal(await cell(start).getAttribute('aria-pressed'), 'true')
    assert.ok((await cell(start).getAttribute('aria-label')).includes(labels.start))
    assert.ok((await cell(start).getAttribute('aria-label')).includes(labels.end))
    assert.equal((await marker(start).innerText()).trim(), labels.markers[2])

    if (goToEndMonth) await nextMonth.tap()
    await cell(end).tap()
    assert.deepEqual(await summary.allTextContents(), [format(start), format(end)])
    assert.equal(await cell(end).getAttribute('aria-pressed'), 'true')
    assert.ok((await cell(end).getAttribute('aria-label')).includes(labels.end))
    assert.equal((await marker(end).innerText()).trim(), labels.markers[1])
    assert.ok(await cell(between).evaluate(node => node.parentElement.classList.contains('orbit-in-range')))
    if (goToEndMonth) await previousMonth.tap()
    assert.deepEqual(await summary.allTextContents(), [format(start), format(end)])
    assert.equal((await marker(start).innerText()).trim(), labels.markers[0])
    assert.equal(await cell(start).getAttribute('aria-pressed'), 'false')
    assert.ok((await cell(start).getAttribute('aria-label')).includes(labels.start))
    if (goToEndMonth) await nextMonth.tap()

    if (artifacts) {
      await mkdir(artifacts, { recursive: true })
      await page.screenshot({ path: join(artifacts, 'orbit-range-' + width + '-' + language + '-' + theme + '.png') })
    }
    await cancelPicker.tap()
    assert.equal(await endButton.innerText(), format(start))
    assert.equal(await endButton.evaluate(element => document.activeElement === element), true)
    assert.deepEqual(await storedEvents(page), [])

    if (width === 320) {
      await page.setViewportSize({ width, height: 410 })
      await endButton.tap()
      await checkLayout(dialog)
      const headerBefore = await summary.first().boundingBox()
      assert.ok(await picker.evaluate(body => {
        body.scrollTop = body.scrollHeight
        return body.scrollTop > 0
      }), 'the calendar scrolls on a short screen')
      assert.deepEqual(await summary.first().boundingBox(), headerBefore, 'both dates remain above the scroll area')
      await cancelPicker.tap()
      await page.setViewportSize({ width, height })
    }

    await endButton.tap()
    if (goToEndMonth) await nextMonth.tap()
    await cell(end).press('Enter')
    await applyDate.tap()
    assert.equal(await endButton.innerText(), format(end))
    assert.deepEqual(await storedEvents(page), [])
    await save.tap()
    await eventDialog.waitFor({ state: 'hidden' })
    const original = (await storedEvents(page))[0]
    assert.equal(original.startDate, start)
    assert.equal(original.endDate, end)
    assert.equal(original.allDay, true)
    assert.equal(original.startTime, null)
    assert.equal(original.endTime, null)
    await page.reload()
    const row = page.locator('.orbit-day-agenda').getByRole('button', { name: /ORBiT range test/ })
    await row.tap()
    await eventDialog.locator('.orbit-menu summary').tap()
    await eventDialog.locator('.orbit-menu-panel button').nth(1).tap()
    assert.equal(await startButton.innerText(), format(start))
    assert.equal(await endButton.innerText(), format(end))
    await endButton.tap()
    assert.deepEqual(await summary.allTextContents(), [format(start), format(end)])
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'hidden' })
    assert.equal(await eventDialog.isVisible(), true)
    assert.equal(await endButton.innerText(), format(end))

    if (nextStart) {
      await startButton.tap()
      await cell(nextStart).tap()
      await applyDate.tap()
      assert.equal(await startButton.innerText(), format(nextStart))
      assert.ok(await form.locator('#orbit-end-date-error').isVisible())
      assert.equal(await endButton.evaluate(element => document.activeElement === element), true)
      assert.equal(await save.isDisabled(), true)
      assert.deepEqual(await storedEvents(page), [original])

      await endButton.tap()
      assert.equal(await applyDate.isDisabled(), true)
      assert.equal(await cell(end).isDisabled(), true)
      await cell(nextStart).tap()
      assert.equal((await marker(nextStart).innerText()).trim(), labels.markers[2])
      await applyDate.tap()
      assert.equal(await endButton.innerText(), format(nextStart))
      assert.equal(await form.locator('#orbit-end-date-error').count(), 0)
      await save.tap()
      await eventDialog.waitFor({ state: 'hidden' })
      await page.reload()
      await page.locator('.orbit-add:enabled').waitFor()
      const records = await storedEvents(page)
      assert.equal(records.length, 1)
      assert.equal(records[0].id, original.id)
      assert.equal(records[0].startDate, nextStart)
      assert.equal(records[0].endDate, nextStart)
    }
    console.log('ORBiT date picker', width, language, theme, start, end, 'PASS')
  } finally {
    await context.close()
  }
}

const browser = await webkit.launch()
try {
  for (const scenario of cases) await run(browser, scenario)
} finally {
  await browser.close()
}
