import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { devices, webkit } from 'playwright-core'

const url = process.env.MOBILE_TEST_URL ?? 'http://127.0.0.1:3000'
const artifacts = process.env.MOBILE_TEST_ARTIFACTS
const browser = await webkit.launch()
const when = new Date('2026-01-20T03:00:00Z')
const today = '2026-01-20'
const dimensions = [[320, 568], [375, 667], [390, 844], [430, 932]]
const monthSelector = '.orbit-page > .orbit-month'

async function measure(page) {
  return page.evaluate(monthSelector => {
    const { clientWidth, scrollWidth, clientHeight, scrollHeight } = document.documentElement
    const month = document.querySelector(monthSelector).getBoundingClientRect()
    const agenda = document.querySelector('.orbit-day-agenda').getBoundingClientRect()
    const add = document.querySelector('.orbit-add').getBoundingClientRect()
    return {
      clientWidth, scrollWidth, clientHeight, scrollHeight,
      available: Math.min(innerHeight, visualViewport.height),
      month: Math.round(month.height * 100) / 100,
      agendaBottom: agenda.bottom, addBottom: add.bottom, windowScroll: scrollY,
      weeks: document.querySelectorAll(monthSelector + ' .orbit-week').length,
    }
  }, monthSelector)
}

function fits(metrics) {
  assert.ok(metrics.scrollWidth <= metrics.clientWidth, JSON.stringify(metrics))
  assert.ok(metrics.scrollHeight <= metrics.clientHeight + 1 && metrics.windowScroll === 0, JSON.stringify(metrics))
  assert.ok(metrics.agendaBottom <= metrics.available + 1 && metrics.addBottom <= metrics.available, JSON.stringify(metrics))
}

async function seed(page) {
  await page.evaluate(({ now, today }) => new Promise((resolve, reject) => {
    const open = indexedDB.open('nectellar', 1)
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(['orbitEvents', 'shredderTasks'], 'readwrite')
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => { db.close(); reject(tx.error) }

      for (const [i, title] of ['Long calendar entry '.repeat(10), 'Second event', 'Third event', 'Fourth event'].entries()) {
        tx.objectStore('orbitEvents').add({
          id: 'fixture-' + i, title, startDate: i === 0 ? '2026-01-19' : today,
          endDate: i === 0 ? '2026-01-26' : today, allDay: i !== 3,
          startTime: i === 3 ? '09:07' : null, endTime: i === 3 ? '10:32' : null,
          color: ['blue', 'orange', 'green'][i % 3],
          memo: '', createdAt: now, updatedAt: now,
        })
      }

      tx.objectStore('shredderTasks').add({
        id: 'fixture-task', title: 'Long task title '.repeat(8), status: 'open', starred: true,
        due: null, currentCompletionId: null, createdAt: now, updatedAt: now, deletedAt: null,
      })
    }
  }), { now: when.toISOString(), today })
}

async function checkHeader(page) {
  await page.locator('.header-actions button').last().waitFor()
  const layout = await page.evaluate(() => {
    const brand = document.querySelector('.wordmark')
    const word = brand.querySelector('span')
    return {
      brand: brand.getBoundingClientRect().toJSON(), wordClipped: word.scrollWidth > word.clientWidth,
      buttons: [...document.querySelectorAll('.header-actions button')].map(el => el.getBoundingClientRect().toJSON()),
      viewport: document.documentElement.clientWidth, documentWidth: document.documentElement.scrollWidth,
    }
  })
  const center = (layout.brand.top + layout.brand.bottom) / 2
  assert.ok(!layout.wordClipped && layout.documentWidth <= layout.viewport, JSON.stringify(layout))
  for (const button of layout.buttons) {
    assert.ok(button.left >= layout.brand.right && button.right <= layout.viewport, JSON.stringify(layout))
    assert.ok(Math.abs(center - (button.top + button.bottom) / 2) < 1, JSON.stringify(layout))
    assert.ok(button.width >= 44 && button.height >= 44, JSON.stringify(layout))
  }
}

async function checkForm(form, language, { scrolls = false } = {}) {
  const palette = form.locator('.orbit-color-choice')
  assert.deepEqual(await palette.evaluateAll(chips => chips.map(chip => chip.dataset.color)), ['blue', 'green', 'orange'])
  assert.deepEqual((await palette.allTextContents()).map(text => text.trim()), ['', '', ''])
  assert.equal(await form.locator('.orbit-colors input[aria-label]').count(), 3)
  assert.equal(await form.locator('.orbit-color-choice input:checked').count(), 1)
  const { frame, segments } = await form.locator('.orbit-color-options').evaluate(strip => ({
    frame: strip.getBoundingClientRect().toJSON(),
    segments: [...strip.children].map(chip => chip.getBoundingClientRect().toJSON()),
  }))
  assert.ok(segments.every(segment => Math.abs(segment.width - segments[0].width) < 1 && segment.top === segments[0].top))
  assert.ok(segments.every((segment, i) => i === 0 || Math.abs(segments[i - 1].right - segment.left) < 1))

  assert.ok(Math.abs(segments[0].left - frame.left) <= 1.5 && Math.abs(segments[2].right - frame.right) <= 1.5, JSON.stringify({ frame, segments }))
  const layout = await form.evaluate(element => {
    const scroller = element.querySelector('.orbit-form-scroll')
    const viewport = visualViewport ?? { offsetTop: 0, height: innerHeight }
    const actions = [...element.querySelectorAll('.orbit-form-actions button')].map(button => {
      const r = button.getBoundingClientRect()
      return { width: r.width, height: r.height, bottom: r.bottom, reachable: button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)) }
    })
    const widths = [...element.querySelectorAll('.orbit-field input, .orbit-field select, .orbit-field textarea, .orbit-date-input')].map(field => {
      const bounds = field.getBoundingClientRect()
      const label = field.closest('.orbit-field').getBoundingClientRect()
      return { width: bounds.width, height: bounds.height, inLabel: bounds.left >= label.left && bounds.right <= label.right + 1 }
    })
    return {
      actions, widths, visibleBottom: viewport.offsetTop + viewport.height,
      scrolls: scroller.scrollHeight > scroller.clientHeight + 1, noHorizontalScroll: scroller.scrollWidth <= scroller.clientWidth + 1,
    }
  })
  assert.ok(layout.noHorizontalScroll && layout.scrolls === scrolls, JSON.stringify(layout))
  assert.ok(layout.widths.every(field => field.inLabel && field.width >= 110 && field.height >= 43), JSON.stringify(layout))
  assert.ok(layout.actions.every(action => action.width >= 110 && action.height >= 44 && action.reachable
    && action.bottom <= layout.visibleBottom + 1), JSON.stringify(layout))
  const value = await form.locator('.orbit-date-input > span').first().innerText()
  assert.equal(value.trim(), language === 'ja' ? '2026/01/20' : '01/20/2026')
}

async function capture(page, name, width, language, theme) {
  if (artifacts && ((width === 320 && language === 'ja' && theme === 'light')
    || (width === 390 && language === 'en' && theme === 'dark'))) {
    await mkdir(artifacts, { recursive: true })
    await page.screenshot({ path: artifacts + '/mobile-' + name + '-' + width + '-' + language + '-' + theme + '.png' })
  }
}

async function scenario(width, height, language, theme) {
  const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width, height }, locale: language, deviceScaleFactor: 1 })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    await page.clock.setFixedTime(when)
    await page.addInitScript(({ language, theme }) => {
      const key = 'nectellar.preferences.v1'
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ language, theme, weatherLocation: null }))
    }, { language, theme })
    await page.goto(new URL('/orbit', url).href)
    await page.locator('.orbit-add:enabled').waitFor()
    await seed(page)
    await page.reload()
    await page.locator('.orbit-overflow').first().waitFor()
    await checkHeader(page)
    await page.waitForFunction(({ language, theme }) => document.documentElement.lang === language && document.documentElement.dataset.theme === theme, { language, theme })
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme)

    const january = await measure(page)
    assert.equal(january.weeks, 5)
    fits(january)
    const colors = await page.locator(monthSelector).evaluate(month => {
      const weekdays = month.querySelectorAll('.orbit-weekdays > span')
      const cells = month.querySelectorAll('.orbit-week:nth-of-type(3) .orbit-day span')
      return [weekdays, cells].map(elements => [0, 1, 6].map(i => getComputedStyle(elements[i]).color))
    })
    const [[sun, weekday, sat], [sunDate, weekdayDate, satDate]] = colors
    const rgb = color => color.match(/\d+/g).map(Number)
    const [sunR, sunG, sunB] = rgb(sun)
    const [satR, satG, satB] = rgb(sat)
    assert.ok(sunR > sunG && sunR > sunB && satB > satG && satG > satR)
    assert.equal(sun, sunDate)
    assert.equal(sat, satDate)
    assert.ok(weekday !== sun && weekday !== sat && weekdayDate !== sun && weekdayDate !== sat)
    const date = page.locator('[data-orbit-date="2026-01-21"]')
    const rect = await date.boundingBox()
    await page.touchscreen.tap(rect.x + 3, rect.y + rect.height - 4)
    assert.equal(await date.getAttribute('aria-pressed'), 'true')
    const month = page.locator(monthSelector)
    for (let i = 0; i < 4; i++) await month.locator('.orbit-month-controls button').nth(1).click()
    const may = await measure(page)
    assert.equal(may.weeks, 6)
    fits(may)
    assert.ok(Math.abs(january.month - may.month) <= 1, JSON.stringify({ january, may }))
    await month.locator('.orbit-today').click()
    await capture(page, 'orbit', width, language, theme)

    const fullDay = page.locator('dialog[aria-labelledby="orbit-full-day-heading"]')
    await page.locator('.orbit-agenda-more').click()
    await fullDay.waitFor()
    assert.equal(await fullDay.locator('.orbit-agenda-row').count(), 4)
    await fullDay.locator('.orbit-dialog-header button').click()
    await page.locator('.orbit-overflow').first().click()
    await fullDay.waitFor()
    await fullDay.locator('.orbit-agenda-row').first().click()
    const dialog = page.locator('dialog[aria-labelledby="orbit-dialog-heading"]')
    await dialog.waitFor()
    assert.ok(await dialog.locator('.orbit-event-title').innerText().then(title => title.length > 180))
    await dialog.locator('.orbit-dialog-header > button').click()
    await fullDay.locator('.orbit-dialog-header button').click()
    await fullDay.waitFor({ state: 'hidden' })
    fits(await measure(page))

    await page.locator('.orbit-add').click()
    const form = dialog.locator('.orbit-form')
    await checkForm(form, language)
    assert.equal(await form.locator('.orbit-time-input').count(), 0)
    await capture(page, 'form', width, language, theme)
    await form.locator('.orbit-all-day').click()
    await checkForm(form, language)
    for (const name of ['startTime', 'endTime']) {
      const slots = await form.locator(`[name="${name}"] option`).evaluateAll(options => options.map(option => option.value))
      assert.equal(slots.length, 97)
      assert.deepEqual([slots[0], slots[1], slots.at(-1)], ['', '00:00', '23:45'])
      assert.deepEqual([...new Set(slots.slice(1).map(value => value.slice(-2)))], ['00', '15', '30', '45'])
    }

    if (width === 320 && language === 'ja' && theme === 'light') {
      await page.setViewportSize({ width, height: 410 })
      const short = await measure(page)
      fits(short)
      console.log(JSON.stringify({ short }))
      await checkForm(form, language, { scrolls: true })
      await page.setViewportSize({ width, height })
    }

    if (width === 390 && language === 'en' && theme === 'dark') {
      await form.locator('[name="title"]').focus()
      await page.evaluate(() => {
        Object.defineProperties(visualViewport, {
          height: { configurable: true, value: 300 },
          offsetTop: { configurable: true, value: 35 },
        })
        visualViewport.dispatchEvent(new Event('resize'))
      })
      await checkForm(form, language, { scrolls: true })
      await capture(page, 'keyboard', width, language, theme)
      page.once('dialog', message => message.accept())
      await form.locator('.orbit-form-actions button').first().click()
      await dialog.waitFor({ state: 'hidden' })
      await page.evaluate(() => {
        delete visualViewport.height
        delete visualViewport.offsetTop
        visualViewport.dispatchEvent(new Event('resize'))
      })
      fits(await measure(page))
      await page.locator('.orbit-add').click()
      await form.locator('.orbit-all-day').click()
    }

    await form.locator('[name="title"]').fill('Mobile event')
    await form.locator('[name="startTime"]').selectOption('09:15')
    await form.locator('[name="endTime"]').selectOption('10:45')
    const palette = form.locator('.orbit-color-choice')
    const before = await palette.evaluateAll(chips => chips.map(chip => chip.getBoundingClientRect().toJSON()))
    await form.locator('.orbit-color-choice[data-color="green"]').click()
    assert.equal(await form.locator('[value="green"]').isChecked(), true)
    assert.deepEqual(await palette.evaluateAll(chips => chips.map(chip => chip.getBoundingClientRect().toJSON())), before)
    await form.locator('[type="submit"]').click()
    await dialog.waitFor({ state: 'hidden' })
    await page.reload()
    await page.locator('.orbit-agenda-more').click()
    const saved = fullDay.getByRole('button', { name: /Mobile event/ })
    await saved.click()

    const choose = async index => {
      await dialog.locator('.orbit-menu summary').click()
      await dialog.locator('.orbit-menu-panel button').nth(index).click()
    }
    await choose(1)
    assert.equal(await form.locator('[name="startTime"]').inputValue(), '09:15')
    assert.equal(await form.locator('[value="green"]').isChecked(), true)
    await form.locator('[name="title"]').fill('Edited event')
    await form.locator('[type="submit"]').click()
    await fullDay.getByRole('button', { name: /Edited event/ }).click()
    const sourceDetails = await dialog.locator('.orbit-detail').innerText()
    await choose(0)
    await dialog.locator('[data-orbit-date="2026-01-22"]').click()
    await dialog.locator('.dialog-actions button').first().click()
    assert.equal(await dialog.locator('.orbit-detail').innerText(),sourceDetails)
    const events = () => page.evaluate(() => new Promise((resolve,reject) => {
      const db = indexedDB.open('nectellar')
      db.onsuccess = () => {
        const query = db.result.transaction('orbitEvents').objectStore('orbitEvents').getAll()
        query.onsuccess = () => { db.result.close(); resolve(query.result.filter(row => row.title === 'Edited event')) }
        query.onerror = reject
      }
      db.onerror = reject
    }))
    const original = await events()
    assert.equal(original.length, 1)
    await choose(0)
    await dialog.locator('[data-orbit-date="2026-01-22"]').click()
    await dialog.locator('.dialog-actions button').last().click()
    await fullDay.getByRole('button', { name: /Edited event/ }).click()
    const copies = await events()
    assert.equal(copies.length, 2)
    assert.deepEqual(copies.find(row => row.id === original[0].id), original[0])
    const copied = copies.find(row => row.id !== original[0].id)
    assert.equal(copied.startDate, '2026-01-22')
    for (const key of ['title','startTime','endTime','memo','color','allDay']) assert.equal(copied[key], original[0][key])
    await choose(2)
    await dialog.locator('.dialog-actions button').last().click()
    await dialog.waitFor({ state: 'hidden' })
    await fullDay.waitFor()
    assert.equal(await fullDay.getByRole('button', { name: /Edited event/ }).count(), 0)
    await fullDay.locator('.orbit-dialog-header button').click()
    await fullDay.waitFor({ state: 'hidden' })
    await page.locator('[data-orbit-date="2026-01-22"] span').click()
    const agenda = page.locator('.orbit-day-agenda')
    if (!await agenda.getByRole('button', { name: /Edited event/ }).count()) {
      await agenda.locator('.orbit-agenda-more').click()
      await fullDay.getByRole('button', { name: /Edited event/ }).waitFor()
      await fullDay.locator('.orbit-dialog-header button').click()
    }
    fits(await measure(page))

    if (width === 320 && language === 'ja' && theme === 'light') {
      await month.locator('.orbit-today').click()
      await page.locator('.orbit-agenda-more').click()
      await fullDay.getByRole('button', { name: /Fourth event/ }).click()
      await choose(1)
      const start = form.locator('[name="startTime"]')
      const end = form.locator('[name="endTime"]')
      assert.equal(await start.inputValue(), '09:07')
      assert.equal(await end.inputValue(), '10:32')
      assert.equal(await start.locator('option[value="10:32"]').count(), 0)
      assert.equal(await end.locator('option[value="09:07"]').count(), 0)
      await form.locator('[name="title"]').fill('Saved legacy event')
      await form.locator('[type="submit"]').click()
      await dialog.waitFor({ state: 'hidden' })
      await page.reload()
      await page.locator('.orbit-agenda-more').click()
      const legacy = fullDay.getByRole('button', { name: /Saved legacy event/ })
      assert.match(await legacy.innerText(), /09:07–10:32/)
      await fullDay.locator('.orbit-dialog-header button').click()
      await fullDay.waitFor({ state: 'hidden' })
    }

    await page.locator('.wordmark').click()
    await checkHeader(page)
    const toggle = page.locator('.summary-toggle')
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    await toggle.click()
    // Wait for the expanding summary to stop moving the Rush controls below it.
    await page.locator('.summary-expansion.is-open').evaluate(panel =>
      Promise.all(panel.getAnimations().map(animation => animation.finished)))
    const links = page.locator('.summary-detail-link')
    const left = await links.nth(0).boundingBox()
    const right = await links.nth(1).boundingBox()
    assert.ok(left.x + left.width <= right.x + 1 && Math.abs(left.y - right.y) < 1 && Math.abs(left.height - right.height) < 1
      && Math.abs(left.width - right.width) <= 1, JSON.stringify({ left, right }))
    assert.deepEqual(await links.evaluateAll(elements => elements.map(el => el.getAttribute('href'))), ['/orbit', '/tasks'])
    assert.equal(await page.locator('.app-header input[type="search"]').count(), 0)
    await page.locator('[aria-controls="rush-search"]').click()
    const search = page.locator('#rush-search input')
    await search.fill('Nectellar')
    await search.press('Escape')
    await search.waitFor({ state: 'hidden' })
    await capture(page, 'home', width, language, theme)
    await links.nth(language === 'ja' ? 0 : 1).click()
    await page.waitForURL(new URL(language === 'ja' ? '/orbit' : '/tasks', url).href)
    if (language === 'en') {
      const taskSearch = page.locator('.header-actions [aria-controls="nectellar-search"]')
      await taskSearch.click()
      await page.locator('#nectellar-search input').waitFor({ state: 'visible' })
    }
    console.log(JSON.stringify({ width, height, language, theme, document: january.scrollHeight, viewport: january.clientHeight, fiveWeeks: january.month, sixWeeks: may.month }))
  } finally {
    await context.close()
  }
}

try {
  for (const [width, height] of dimensions) {
    for (const language of ['ja', 'en']) {
      for (const theme of ['light', 'dark']) await scenario(width, height, language, theme)
    }
  }
} finally {
  await browser.close()
}
