import assert from 'node:assert/strict'
import { chromium, devices, webkit } from 'playwright-core'

const base = process.env.MOBILE_TEST_URL ?? 'http://127.0.0.1:4324'
const id = '00000000-0000-4000-8000-000000000001'
const labels = {
  ja: {
    settings: '設定', account: 'アカウント', signIn: 'Googleでログイン',
    signedIn: 'ログイン中（Googleアカウント）', signOut: 'ログアウト',
    signOutError: 'ログアウトを確認できません。接続を確認して再試行してください。',
    currentLocation: '現在地を使う', manual: '手動で設定',
  },
  en: {
    settings: 'Settings', account: 'Account', signIn: 'Sign in with Google',
    signedIn: 'Signed in with Google', signOut: 'Sign out',
    signOutError: 'Could not confirm sign-out. Check your connection and try again.',
    currentLocation: 'Use current location', manual: 'Set manually',
  },
}

async function check(browser, options, language, theme, exerciseError) {
  const context = await browser.newContext(options)
  const copy = labels[language]
  try {
    await context.addInitScript(({ language, theme }) => {
      if (!localStorage.getItem('nectellar.preferences.v1')) {
        localStorage.setItem('nectellar.preferences.v1', JSON.stringify({ language, theme }))
      }
    }, { language, theme })
    let owner = null
    let logoutCount = 0
    await context.route('**/api/dev/auth/session', route => route.fulfill({ json: { user: owner ? { id: owner } : null } }))
    await context.route('**/api/dev/auth/logout', route => {
      assert.equal(route.request().method(), 'POST')
      assert.equal(route.request().headers().accept, 'application/json')
      logoutCount++
      if (exerciseError && logoutCount === 1) return route.fulfill({ status: 503, json: {} })
      owner = null
      return route.fulfill({ status: 204 })
    })
    const page = await context.newPage()
    await page.goto(new URL('/', base).href)
    await page.getByRole('button', { name: copy.settings, exact: true }).click()
    const dialog = page.getByRole('dialog', { name: copy.settings })
    const section = dialog.getByRole('region', { name: copy.account })
    const signIn = section.getByRole('link', { name: copy.signIn })
    const signOut = section.getByRole('button', { name: copy.signOut, exact: true })
    await signIn.waitFor()
    assert.equal(await signIn.getAttribute('href'), '/auth/login')
    assert.equal(await signOut.count(), 0)

    owner = id
    await page.reload()
    await page.getByRole('button', { name: copy.settings, exact: true }).click()
    await section.getByText(copy.signedIn, { exact: true }).waitFor()
    assert.equal(await signIn.count(), 0)
    assert.equal(await page.locator('.header-actions button').filter({ hasText: copy.signOut }).count(), 0)
    assert.equal(await page.locator('html').getAttribute('lang'), language)
    assert.equal(await page.locator('html').getAttribute('data-theme'), theme)
    await dialog.getByRole('button', { name: copy.currentLocation }).waitFor()
    await dialog.getByRole('button', { name: copy.manual }).waitFor()
    const geometry = await dialog.evaluate(element => ({
      width: document.documentElement.scrollWidth,
      horizontalOverflow: element.scrollWidth > element.clientWidth,
      lastAction: element.querySelector('.settings-form')?.lastElementChild?.lastElementChild?.classList.contains('settings-logout'),
    }))
    assert.deepEqual(geometry, { width: options.viewport.width, horizontalOverflow: false, lastAction: true })
    await signOut.click()
    if (exerciseError) {
      await section.getByRole('alert').filter({ hasText: copy.signOutError }).waitFor()
      assert.equal(await section.getByText(copy.signedIn, { exact: true }).count(), 0)
      await signOut.click()
    }
    await signIn.waitFor()
    assert.equal(await signOut.count(), 0)
    assert.equal(logoutCount, exerciseError ? 2 : 1)
    await dialog.getByRole('button', { name: copy.manual }).waitFor()
    await signIn.click()
    await page.waitForURL(new URL('/auth/login', base).href)
  } finally {
    await context.close()
  }
}

const chrome = await chromium.launch({ channel: 'chrome' })
const safari = await webkit.launch()
try {
  for (const [browser, width, height] of [
    [safari, 320, 568], [safari, 375, 667], [safari, 390, 844], [safari, 430, 932], [chrome, 1280, 800],
  ]) {
    for (const language of ['ja', 'en']) {
      for (const theme of ['light', 'dark']) {
        const options = { ...(browser === safari ? devices['iPhone 13'] : {}), viewport: { width, height } }
        await check(browser, options, language, theme, browser === chrome && language === 'en' && theme === 'light')
      }
    }
    console.log(`${browser.browserType().name()} ${width}px: account, weather controls and sign-out passed`)
  }
} finally {
  await Promise.all([chrome.close(), safari.close()])
}
