import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, devices, webkit } from 'playwright-core'

const baseURL = process.env.MOBILE_TEST_URL ?? 'http://127.0.0.1:3000'
const artifacts = process.env.SHREDDER_TEST_ARTIFACTS
const chromePath = process.env.CHROME_PATH
const dateValue = '2027-02-13'
const timeValue = '09:25'
const tasks = '/tasks'
const sizeOptions = [[320, 568], [375, 667], [390, 844], [430, 932]]
const preferences = [['ja', 'light'], ['ja', 'dark'], ['en', 'light'], ['en', 'dark']]

async function checkDueFields(fields, width, expectRow) {
  const date = fields.locator('input[type="date"]')
  const time = fields.locator('input[type="time"]')
  const { grid, day, clock, overflow } = await fields.evaluate(element => {
    const rect = node => {
      const { left, right, top, bottom, height } = node.getBoundingClientRect()
      return { left, right, top, bottom, height }
    }
    return {
      grid: rect(element),
      day: rect(element.querySelector('input[type="date"]')),
      clock: rect(element.querySelector('input[type="time"]')),
      overflow: document.documentElement.scrollWidth > innerWidth
        || element.closest('form').scrollWidth > element.closest('form').clientWidth,
    }
  })
  assert.equal(overflow, false, 'form and page fit horizontally')
  assert.ok(grid.left >= 0 && grid.right <= width, JSON.stringify(grid))
  for (const rect of [day, clock]) {
    assert.ok(rect.left >= grid.left - 1 && rect.right <= grid.right + 1, JSON.stringify({ grid, rect }))
    assert.ok(rect.height >= 43)
  }
  assert.ok(Math.abs(day.height - clock.height) < 1, 'inputs have a consistent height')
  if (expectRow) {
    assert.ok(day.right + 4 <= clock.left && Math.abs(day.top - clock.top) < 1, JSON.stringify({ day, clock }))
  } else {
    assert.ok(day.bottom + 4 <= clock.top && Math.abs(day.right - clock.right) < 1, JSON.stringify({ day, clock }))
  }
  return { date, time }
}

async function confirmJapaneseCandidate(field, candidate, enterOrder) {
  assert.equal(await field.getAttribute('autocomplete'), 'off')
  assert.equal(await field.getAttribute('inputmode'), 'text')
  const eventsUncancelled = await field.evaluate(async (input, { candidate, enterOrder }) => {
    function composition(type, data) {
      input.dispatchEvent(new CompositionEvent(type, { bubbles: true, data }))
    }
    function update(data) {
      input.value = data
      input.dispatchEvent(new InputEvent('input', { bubbles: true, data, inputType: 'insertCompositionText', isComposing: true }))
    }

    composition('compositionstart', '')
    update('きゅうよ')
    composition('compositionupdate', 'きゅうよ')
    update(candidate)
    composition('compositionupdate', candidate)

    if (enterOrder !== 'standard') composition('compositionend', candidate)
    if (enterOrder === 'legacy') await new Promise(resolve => setTimeout(resolve, 110))
    const enter = new KeyboardEvent('keydown', {
      key: 'Enter', code: 'Enter', bubbles: true, cancelable: true, isComposing: enterOrder === 'standard',
    })
    if (enterOrder === 'legacy') Object.defineProperty(enter, 'keyCode', { value: 229 })
    const uncancelled = input.dispatchEvent(enter)
    if (enterOrder === 'standard') composition('compositionend', candidate)
    // Simulate implicit submission after the confirm key. Synthetic key events do not have a native default action.
    input.form.requestSubmit()
    return uncancelled
  }, { candidate, enterOrder })
  assert.equal(eventsUncancelled, true, 'the IME confirm key remains available to the keyboard')
  assert.equal(await field.inputValue(), candidate, 'the candidate remains exact')
}

async function shrinkVisualViewport(page, height) {
  await page.evaluate(height => {
    Object.defineProperties(visualViewport, {
      height: { configurable: true, value: height },
      offsetTop: { configurable: true, value: 0 },
    })
    visualViewport.dispatchEvent(new Event('resize'))
  }, height)
}

async function restoreVisualViewport(page) {
  await page.evaluate(() => {
    delete visualViewport.height
    delete visualViewport.offsetTop
    visualViewport.dispatchEvent(new Event('resize'))
  })
}

async function capture(page, name, suffix) {
  if (!artifacts) return
  await mkdir(artifacts, { recursive: true })
  await page.screenshot({ path: join(artifacts, name + '-' + suffix + '.png'), animations: 'disabled' })
}

async function run(browser, engine, [width, height], [language, theme]) {
  const context = await browser.newContext({
    ...devices['iPhone 13'], viewport: { width, height }, deviceScaleFactor: 1, locale: language === 'ja' ? 'ja-JP' : 'en-US',
  })
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(8000)
    await page.addInitScript(({ language, theme }) => {
      const key = 'nectellar.preferences.v1'
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ language, theme, weatherLocation: null }))
    }, { language, theme })
    await page.goto(new URL(tasks, baseURL).href)
    await page.waitForFunction(({ language, theme }) =>
      document.documentElement.lang === language && document.documentElement.dataset.theme === theme, { language, theme })
    const quick = page.locator('.shredder-quick-add')
    const input = quick.locator('input')
    const add = quick.locator('button[type="submit"]')
    assert.equal(await input.getAttribute('type'), 'text')
    assert.equal(await input.getAttribute('name'), 'shredder-quick-entry')
    assert.equal(await quick.getAttribute('autocomplete'), 'off')
    assert.equal(await quick.getByRole('textbox', { name: language === 'ja' ? 'タスクを追加' : 'Add task', exact: true }).count(), 1)
    const dueDialog = page.locator('.shredder-quick-due-dialog')
    await quick.locator('.shredder-due-button').click()
    const dueFields = dueDialog.locator('.shredder-due-fields')
    const quickDue = await checkDueFields(dueFields, width, width >= 430)
    assert.equal(await quickDue.time.isDisabled(), true)
    await quickDue.date.fill(dateValue)
    await quickDue.time.fill(timeValue)
    await checkDueFields(dueFields, width, width >= 430)
    if (engine === 'webkit' && width === 320 && language === 'ja' && theme === 'dark') {
      await capture(page, 'quick-due', 'webkit-320-ja-dark')
    }
    if (width === 320) {
      await shrinkVisualViewport(page, 300)
      await page.waitForFunction(() => {
        const dialog = document.querySelector('.shredder-quick-due-dialog')
        return dialog.getBoundingClientRect().bottom <= visualViewport.height
      })
    }
    await dueDialog.locator('button[type="submit"]').click()
    if (width === 320) await restoreVisualViewport(page)
    await dueDialog.waitFor({ state: 'hidden' })

    await input.fill('ひらがな')
    if (width === 320) {
      await shrinkVisualViewport(page, 300)
      await page.waitForFunction(() => document.querySelector('.shredder-add-button').getBoundingClientRect().bottom <= visualViewport.height)
    }
    const enterOrder = { 320: 'standard', 375: 'legacy', 390: 'webkit', 430: 'webkit' }[width]
    await confirmJapaneseCandidate(input, '給与', enterOrder)
    await page.waitForFunction(() => document.querySelector('.shredder-add-button:not(:disabled)'))
    // Wait for any incorrectly submitted operation to surface before performing a deliberate submit.
    await page.waitForTimeout(140)
    assert.equal(await page.locator('a.shredder-title').count(), 0)
    assert.equal(await input.inputValue(), '給与')
    if (width === 320) await add.click()
    else await input.press('Enter')
    const row = page.locator('a.shredder-title').filter({ hasText: /^給与$/ })
    await row.waitFor()
    assert.equal(await page.locator('a.shredder-title').count(), 1)
    if (width === 320) await restoreVisualViewport(page)

    await row.click()
    await page.waitForURL(url => url.pathname.startsWith('/tasks/'))
    const detailsURL = page.url()
    const editForm = page.locator('.shredder-edit-form')
    const title = editForm.locator('[name="shredder-task-title"]')
    const memo = editForm.locator('[name="shredder-task-memo"]')
    const text = '明細を確認する。\n\n経理へ連絡する。'
    assert.equal(await memo.inputValue(), '')
    const due = await checkDueFields(editForm.locator('.shredder-due-fields'), width, width >= 390)
    assert.equal(await title.inputValue(), '給与')
    assert.equal(await due.date.inputValue(), dateValue)
    assert.equal(await due.time.inputValue(), timeValue)


    await title.fill('つうち')
    await confirmJapaneseCandidate(title, '給与通知', enterOrder)
    await page.waitForTimeout(140)
    assert.equal(page.url(), detailsURL)
    assert.equal(await title.inputValue(), '給与通知')
    await memo.fill(text)
    await editForm.locator('select[name="status"]').selectOption('inProgress')
    await editForm.locator('input[type="checkbox"]').check()
    if (width === 390 && language === 'en' && theme === 'light') await capture(page, 'task-details', engine + '-390-en-light')
    await due.date.fill('2027-02-14')
    await due.time.fill('16:40')
    const save = editForm.locator('button[type="submit"]')
    if (width === 320) {
      await memo.focus()
      await shrinkVisualViewport(page, 300)
      await page.waitForFunction(() => getComputedStyle(document.querySelector('.shredder-detail-page')).getPropertyValue('--shredder-keyboard-inset') !== '0px')
      await page.waitForFunction(() => {
        window.scrollTo(0, document.scrollingElement.scrollHeight)
        const { top, bottom } = document.querySelector('.shredder-edit-form button[type="submit"]').getBoundingClientRect()
        return top >= 0 && bottom <= visualViewport.height
      })
    }
    await save.click()
    await page.waitForURL(url => url.pathname === tasks)
    assert.equal(await page.locator('a.shredder-title').count(), 1)
    assert.doesNotMatch(await page.locator('.shredder-list').innerText(), /明細を確認/)

    await page.goto(detailsURL)
    await title.waitFor()
    assert.equal(await title.inputValue(), '給与通知')
    assert.equal(await due.date.inputValue(), '2027-02-14')
    assert.equal(await due.time.inputValue(), '16:40')
    assert.equal(await memo.inputValue(), text)
    assert.equal(await editForm.locator('select[name="status"]').inputValue(), 'inProgress')
    assert.equal(await editForm.locator('input[type="checkbox"]').isChecked(), true)
    const editedMemo = text + '\n更新済み'
    await memo.fill(editedMemo)
    await due.date.fill('')
    assert.equal(await due.time.isDisabled(), true)
    await save.click()
    await page.waitForURL(url => url.pathname === tasks)
    await page.goto(detailsURL)
    await title.waitFor()
    assert.equal(await title.inputValue(), '給与通知')
    assert.equal(await due.date.inputValue(), '')
    assert.equal(await due.time.inputValue(), '')
    assert.equal(await memo.inputValue(), editedMemo)
    await memo.fill('')
    await page.locator('.shredder-memo-status').filter({hasText:/Saved on this device|端末に保存済み/}).waitFor()
    await page.locator('.shredder-cancel').click()
    await page.waitForURL(url => url.pathname === tasks)
    await page.goto(detailsURL)
    await title.waitFor()
    assert.equal(await memo.inputValue(), '')
    assert.equal(await title.inputValue(), '給与通知')
    console.log(engine, width + '×' + height, language, theme, enterOrder, 'PASS')
  } finally {
    await context.close()
  }
}

for (const [engine, launch] of [
  ['chrome', () => chromium.launch(chromePath ? { executablePath: chromePath } : { channel: 'chrome' })],
  ['webkit', () => webkit.launch()],
]) {
  const browser = await launch()
  try {
    for (const size of sizeOptions) {
      for (const preference of preferences) await run(browser, engine, size, preference)
    }
  } finally {
    await browser.close()
  }
}
