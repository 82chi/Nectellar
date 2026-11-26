import assert from 'node:assert/strict'
import { devices, webkit } from 'playwright-core'

const origin = process.env.MOBILE_TEST_URL ?? 'http://127.0.0.1:3000'
const preferenceKey = 'nectellar.preferences.v1'
const manual = { name: 'Test place', latitude: 35.5, longitude: 139.5 }
const timestamp = '2026-11-25T23:00:00.000Z'
const stores = {
  orbitEvents: { id: 'weather-test-event', title: 'Saved event', startDate: '2026-11-26', endDate: '2026-11-26', allDay: true, startTime: null, endTime: null, memo: '', color: 'green', createdAt: timestamp, updatedAt: timestamp },
  shredderTasks: { id: 'weather-test-task', title: 'Saved task', status: 'completed', starred: true, due: null, currentCompletionId: 'weather-test-history', createdAt: timestamp, updatedAt: timestamp, deletedAt: null },
  shredderHistory: { id: 'weather-test-history', taskId: 'weather-test-task', kind: 'completed', from: 'open', title: 'Saved task', starred: true, occurredAt: timestamp },
  rushEntries: { id: 'weather-test-link', name: 'Saved link', url: 'https://example.test/', kind: 'link', position: 0 },
}

async function prepare(browser, language, theme) {
  const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width: 320, height: 568 }, deviceScaleFactor: 1, reducedMotion: 'reduce' })
  await context.addInitScript(({ preferenceKey, language, theme, manual }) => {
    if (!localStorage.getItem(preferenceKey)) {
      // Seed the original preference shape, without a weather mode.
      localStorage.setItem(preferenceKey, JSON.stringify({ language, theme, weatherLocation: manual }))
    }

    const permission = new EventTarget()
    let state = sessionStorage.getItem('test-location-permission') ?? 'prompt'
    Object.defineProperty(permission, 'state', { get: () => state })
    Object.defineProperty(navigator, 'permissions', { value: { query: async () => permission } })
    const calls = []
    const pending = []
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
      getCurrentPosition(success, error, options) {
        calls.push(options)
        pending.push({ success, error })
      },
    } })
    window.testLocation = {
      calls,
      allow(next) {
        state = next
        sessionStorage.setItem('test-location-permission', next)
        permission.dispatchEvent(new Event('change'))
      },
      success(coords) { pending.shift().success({ coords }) },
      fail(code) { pending.shift().error({ code }) },
    }
  }, { preferenceKey, language, theme, manual })

  let responseStatus = 200
  const forecasts = []
  await context.route('https://api.open-meteo.com/**', async route => {
    const url = new URL(route.request().url())
    const latitude = Number(url.searchParams.get('latitude'))
    forecasts.push({ latitude, longitude: Number(url.searchParams.get('longitude')) })
    await route.fulfill({
      status: responseStatus,
      headers: { 'access-control-allow-origin': '*' },
      json: { current: { temperature_2m: latitude === manual.latitude ? 12 : latitude === 36 ? 21 : 24, weather_code: 0 } },
    })
  })

  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.clock.setFixedTime(new Date(timestamp))
  await page.goto(origin)
  await page.locator('.weather-place').filter({ hasText: manual.name }).waitFor()

  const dialog = page.locator('.settings-dialog')
  const automatic = dialog.locator('.weather-mode-options button').first()
  const manualMode = dialog.locator('.weather-mode-options button').last()
  const open = () => page.locator('.header-actions button').last().click()
  const close = () => dialog.locator('.dialog-actions button').first().click()
  const state = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), preferenceKey)
  const calls = () => page.evaluate(() => window.testLocation.calls.length)
  const allow = value => page.evaluate(value => window.testLocation.allow(value), value)
  const position = (latitude, longitude) => page.evaluate(coords => window.testLocation.success(coords), { latitude, longitude })
  const currentPlace = language === 'ja' ? '現在地' : 'Current location'

  return { context, page, dialog, automatic, manualMode, open, close, state, calls, allow, position, forecasts, errors, currentPlace,
    setResponseStatus: status => { responseStatus = status } }
}

async function records(page, operation) {
  return page.evaluate(({ stores, operation }) => new Promise((resolve, reject) => {
    const open = indexedDB.open('nectellar')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction(Object.keys(stores), operation === 'seed' ? 'readwrite' : 'readonly')
      const requests = {}
      for (const [name, fixture] of Object.entries(stores)) {
        const store = tx.objectStore(name)
        if (operation === 'seed') store.add(fixture)
        else requests[name] = store.get(fixture.id)
      }
      tx.oncomplete = () => {
        resolve({ version: db.version, records: Object.fromEntries(Object.entries(requests).map(([name, req]) => [name, req.result])) })
        db.close()
      }
      tx.onabort = () => reject(tx.error)
    }
  }), { stores, operation })
}

async function automaticFlow(browser, language, theme, full) {
  const test = await prepare(browser, language, theme)
  const { context, page, dialog, automatic, manualMode, open, close, state, calls, allow, position, forecasts, errors, currentPlace } = test
  try {
    assert.equal(await calls(), 0)
    if (full) {
      await page.locator('.rush-add:enabled').waitFor()
      await records(page, 'seed')
    }
    await open()
    assert.equal(await manualMode.getAttribute('aria-pressed'), 'true')
    assert.equal(await dialog.locator('[name=weather-name]').inputValue(), manual.name)
    const geometry = await dialog.evaluate(el => {
      const buttons = [...el.querySelectorAll('.weather-mode-options button')].map(button => button.getBoundingClientRect().toJSON())
      return { buttons, bounds: el.getBoundingClientRect().toJSON(), scroll: el.scrollWidth, width: el.clientWidth, document: document.documentElement.clientWidth }
    })
    assert.ok(geometry.scroll <= geometry.width && geometry.bounds.right <= geometry.document && geometry.buttons[0].top === geometry.buttons[1].top)
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme)

    await automatic.click()
    await page.waitForFunction(() => window.testLocation.calls.length === 1)
    assert.ok(await automatic.isDisabled())
    await automatic.evaluate(el => el.click())
    assert.equal(await calls(), 1)
    await allow('granted')
    await position(36, 140)
    await page.locator('.weather-place').filter({ hasText: currentPlace }).waitFor()
    assert.equal(await page.locator('.weather-temperature').innerText(), '21°C')
    assert.deepEqual(forecasts.at(-1), { latitude: 36, longitude: 140 })
    assert.deepEqual(await state(), { language, theme, weatherLocation: manual, weatherMode: 'auto' })
    assert.equal(await dialog.locator('[name=weather-name]').count(), 0)
    await close()

    if (!full) return
    await page.reload()
    await page.waitForFunction(() => window.testLocation.calls.length === 1)
    await position(36, 140)
    await page.locator('.weather-temperature').filter({ hasText: '21°C' }).waitFor()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    assert.equal(await calls(), 1)

    await page.clock.setFixedTime(new Date(Date.parse(timestamp) + 6 * 60_000))
    await page.evaluate(() => window.dispatchEvent(new Event('pageshow')))
    await page.waitForFunction(() => window.testLocation.calls.length === 2)
    await position(37, 141)
    await page.locator('.weather-temperature').filter({ hasText: '24°C' }).waitFor()
    assert.deepEqual(forecasts.at(-1), { latitude: 37, longitude: 141 })

    await allow('denied')
    await page.locator('.weather-place').filter({ hasText: manual.name }).waitFor()
    assert.equal((await state()).weatherMode, 'auto')
    await open()
    await automatic.click()
    assert.equal(await calls(), 2)
    await manualMode.click()
    assert.equal(await dialog.locator('[name=weather-name]').inputValue(), manual.name)
    assert.equal(await dialog.locator('[name=latitude]').inputValue(), String(manual.latitude))
    assert.equal(await dialog.locator('[name=longitude]').inputValue(), String(manual.longitude))
    await allow('granted')
    await automatic.click()
    await page.waitForFunction(() => window.testLocation.calls.length === 3)
    await manualMode.click()
    await position(38, 142)
    assert.equal((await state()).weatherMode, 'manual')
    await dialog.locator('[name=weather-name]').fill('Retained manual place')
    await dialog.locator('button[type=submit]').click()
    await page.locator('.weather-place').filter({ hasText: 'Retained manual place' }).waitFor()
    assert.ok(forecasts.every(point => point.latitude !== 38))

    await page.reload()
    await page.locator('.weather-place').filter({ hasText: 'Retained manual place' }).waitFor()
    await page.clock.setFixedTime(new Date(Date.parse(timestamp) + 15 * 60_000))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    assert.equal(await calls(), 0)
    assert.equal((await state()).weatherMode, 'manual')
    assert.deepEqual(await records(page, 'read'), { version: 1, records: stores })
  } finally {
    await context.close()
  }
  assert.deepEqual(errors, [])
}

async function failures(browser) {
  const { context, page, dialog, automatic, open, state, calls, allow, position, forecasts, errors, setResponseStatus } = await prepare(browser, 'en', 'dark')
  try {
    await open()
    for (const [code, message] of [[3, /timed out/], [2, /location services/], [1, /Location access is denied/]]) {
      await automatic.click()
      await page.evaluate(code => window.testLocation.fail(code), code)
      await dialog.getByRole('status').filter({ hasText: message }).waitFor()
      assert.deepEqual((await state()).weatherLocation, manual)
      assert.equal(await dialog.locator('[name=weather-name]').inputValue(), manual.name)
    }
    await automatic.click()
    assert.equal(await calls(), 3)

    await allow('prompt')
    await allow('granted')
    await automatic.click()
    await position(91, 0)
    await dialog.getByRole('status').filter({ hasText: /location was invalid/ }).waitFor()
    assert.deepEqual(forecasts.at(-1), { latitude: manual.latitude, longitude: manual.longitude })
    assert.equal(await calls(), 4)

    await setResponseStatus(503)
    await automatic.click()
    await position(37, 141)
    await dialog.getByRole('status').filter({ hasText: /Could not load the weather/ }).waitFor()
    assert.deepEqual((await state()).weatherLocation, manual)
    await setResponseStatus(200)
    await dialog.getByRole('button', { name: 'Retry' }).click()
    await page.locator('.weather-temperature').filter({ hasText: '24°C' }).waitFor()

    await page.evaluate(() => Object.defineProperty(navigator, 'onLine', { configurable: true, value: false }))
    await automatic.click()
    await position(36, 140)
    await dialog.getByRole('status').filter({ hasText: /while you’re offline/ }).waitFor()
    await page.evaluate(() => {
      delete navigator.onLine
      window.dispatchEvent(new Event('online'))
    })
    await page.locator('.weather-temperature').filter({ hasText: '21°C' }).waitFor()

    await page.evaluate(() => Object.defineProperty(navigator, 'geolocation', { value: undefined }))
    await automatic.click()
    await dialog.getByRole('status').filter({ hasText: /unavailable in this environment/ }).waitFor()
    assert.deepEqual((await state()).weatherLocation, manual)
    assert.equal((await state()).weatherMode, 'auto')
    assert.deepEqual(errors, [])
  } finally {
    await context.close()
  }
}

const browser = await webkit.launch()
try {
  for (const language of ['ja', 'en']) {
    for (const theme of ['light', 'dark']) {
      await automaticFlow(browser, language, theme, language === 'ja' && theme === 'light')
      console.log('Weather 320px ' + language + ' ' + theme + ' passed')
    }
  }
  await failures(browser)
  console.log('Weather denial, timeout, unavailability, invalid data, retry and offline recovery passed')
} finally {
  await browser.close()
}
