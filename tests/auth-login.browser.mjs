import assert from 'node:assert/strict'
import { chromium, devices, webkit } from 'playwright-core'

const base = process.env.MOBILE_TEST_URL ?? 'http://127.0.0.1:4324'
const login = new URL('/auth/login', base).href
const labels = {
  ja: {
    checking: 'ログイン状態を確認中…', signedIn: 'ログイン中（Googleアカウント）',
    google: 'Googleで続ける', open: 'Nectellarを開く', logout: 'ログアウト',
    profile: 'プロフィール設定をプレビュー',
  },
  en: {
    checking: 'Checking sign-in status…', signedIn: 'Signed in with Google',
    google: 'Continue with Google', open: 'Open Nectellar', logout: 'Sign out',
    profile: 'Preview profile setup',
  },
}

async function checkLayout(page, control, otherControl, width, height) {
  const box = await control.boundingBox()
  assert.ok(box && box.x >= 12 && box.x + box.width <= width - 12 && box.width <= 360)
  assert.equal(box.height, height)
  assert.ok(Math.abs(box.x + box.width / 2 - width / 2) <= 1)
  if (otherControl) {
    const other = await otherControl.boundingBox()
    assert.ok(other && other.width === box.width && other.y > box.y + box.height)
    assert.equal(other.height, height)
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
}

async function checkLogin(browser, options, language, theme, exerciseNavigation) {
  const context = await browser.newContext(options)
  const page = await context.newPage()
  const copy = labels[language]
  const google = page.getByRole('button', { name: copy.google })
  const open = page.getByRole('link', { name: copy.open })
  const logout = page.getByRole('button', { name: copy.logout })
  const status = page.getByRole('status').filter({ hasText: copy.signedIn })
  const profile = page.getByRole('link', { name: copy.profile })
  const width = options.viewport.width
  const valid = { json: { user: { id: 'test-user' } } }
  let response = { json: { user: null } }
  let pendingResponse
  let logoutCount = 0

  try {
    await context.addInitScript(({ language, theme }) => {
      localStorage.setItem('nectellar.preferences.v1', JSON.stringify({ language, theme }))
    }, { language, theme })
    await context.route('**/api/dev/auth/session', async route => {
      await pendingResponse
      await route.fulfill(response)
    })
    await context.route('**/api/dev/auth/logout', async route => {
      assert.equal(route.request().method(), 'POST')
      logoutCount++
      response = { json: { user: null } }
      await route.fulfill({ status: 303, headers: { location: '/auth/login' } })
    })

    await page.goto(login)
    await google.waitFor()
    assert.equal(await google.isEnabled(), true)
    assert.equal(await google.locator('..').getAttribute('action'), '/api/dev/auth/start')
    assert.equal(await open.count(), 0)
    assert.equal(await logout.count(), 0)
    assert.equal(await status.count(), 0)
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
    await checkLayout(page, google, null, width, 50)

    response = valid
    await page.reload()
    await status.waitFor()
    assert.equal(await google.count(), 0)
    assert.equal(await open.getAttribute('href'), '/')
    assert.equal(await profile.getAttribute('href'), '/auth/profile')
    const expectedOrder = ['.auth-signed-in', '.auth-open', 'form', '.auth-preview-link']
    assert.deepEqual(await page.locator('.auth-login-actions > *').evaluateAll((elements, selectors) =>
      elements.map(element => selectors.find(selector => element.matches(selector))), expectedOrder), expectedOrder)
    await checkLayout(page, open, logout, width, 52)
    if (!exerciseNavigation) return

    await open.press('Tab')
    assert.equal(await logout.evaluate(element => element === document.activeElement), true)
    await logout.press('Shift+Tab')
    assert.equal(await open.evaluate(element => getComputedStyle(element).outlineStyle), 'solid')
    await open.press('Enter')
    await page.waitForURL(new URL('/', base).href)
    await page.locator('.desktop-workspace').waitFor()
    await page.goBack()
    await status.waitFor()

    // A restored page must recheck even when it previously showed a valid session.
    let release
    pendingResponse = new Promise(resolve => { release = resolve })
    const recheck = page.waitForRequest('**/api/dev/auth/session')
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))
    await recheck
    await page.getByRole('status').filter({ hasText: copy.checking }).waitFor()
    assert.equal(await open.count(), 0)
    assert.equal(await logout.count(), 0)
    pendingResponse = undefined
    release()
    await status.waitFor()

    for (const failure of [{ json: { user: null } }, { status: 401 }, { status: 503 }]) {
      response = failure
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
      await google.waitFor()
      assert.equal(await status.count(), 0)
      assert.equal(await open.count(), 0)
      response = valid
      await page.reload()
      await status.waitFor()
    }

    await logout.click()
    await page.waitForURL(login)
    await google.waitFor()
    assert.equal(logoutCount, 1)
    assert.equal(await status.count(), 0)
    assert.equal(await open.count(), 0)

    response = { status: 404 }
    await page.reload()
    await google.waitFor()
    assert.equal(await google.isDisabled(), true)
    assert.equal(await open.count(), 0)
    await profile.click()
    await page.waitForURL(new URL('/auth/profile', base).href)
  } finally {
    await context.close()
  }
}

const chrome = await chromium.launch({ channel: 'chrome' })
try {
  const safari = await webkit.launch()
  try {
    for (const [browser, width, height] of [
      [safari, 320, 568], [safari, 375, 667], [safari, 390, 844], [safari, 430, 932],
      [chrome, 1280, 800],
    ]) {
      const options = { ...(browser === safari ? devices['iPhone 13'] : {}), viewport: { width, height } }
      for (const language of ['ja', 'en']) {
        for (const theme of ['light', 'dark']) {
          await checkLogin(browser, options, language, theme, browser === chrome && language === 'en' && theme === 'light')
        }
      }
      console.log(`${browser.browserType().name()} ${width}×${height}: guest and signed-in states passed in both languages and themes`)
    }
    console.log('HOME, keyboard focus, reload, revalidation, expiry, refresh failure, logout and profile preview passed')
  } finally {
    await safari.close()
  }
} finally {
  await chrome.close()
}
