import assert from 'node:assert/strict'
import { devices, webkit } from 'playwright-core'

const url = process.env.MOBILE_TEST_URL ?? 'http://127.0.0.1:3000'
const browser = await webkit.launch()

async function checkHeader(page) {
  await page.locator('.header-actions button').last().waitFor()
  const layout = await page.evaluate(() => {
    const brand = document.querySelector('.wordmark')
    const word = brand.querySelector('span')
    const buttons = [...document.querySelectorAll('.header-actions button')]
    const rect = element => {
      const { left, right, top, bottom, width, height } = element.getBoundingClientRect()
      return { left, right, top, bottom, width, height }
    }
    return {
      brand: rect(brand), buttons: buttons.map(rect), wordClipped: word.scrollWidth > word.clientWidth,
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
  return { brand: layout.brand.width, buttonLine: center, buttonCount: layout.buttons.length }
}

async function checkForm(page) {
  const form = page.locator('.orbit-form')
  const fields = ['title', 'startDate', 'endDate', 'startTime', 'endTime', 'memo']
  const geometry = []
  for (const name of fields) {
    const field = form.locator(`[name="${name}"]`)
    await field.scrollIntoViewIfNeeded()
    const metrics = await field.evaluate(element => {
      const rect = element.getBoundingClientRect()
      const frame = element.closest('.orbit-form-scroll').getBoundingClientRect()
      const label = element.closest('label').getBoundingClientRect()
      return {
        x: rect.x, y: rect.y, width: rect.width, height: rect.height, frame: [frame.top, frame.bottom],
        inside: rect.left >= frame.left && rect.right <= frame.right
          && rect.top >= frame.top - 1 && rect.bottom <= frame.bottom + 1,
        fillsLabel: Math.abs(rect.width - label.width) < 1,
        textSize: Number.parseFloat(getComputedStyle(element).fontSize),
      }
    })
    assert.ok(metrics.inside && metrics.fillsLabel && metrics.width >= 200 && metrics.height >= 44 && metrics.textSize >= 16, `${name} ${JSON.stringify(metrics)}`)
    await field.focus()
    assert.equal(await field.evaluate(element => element === document.activeElement), true)
    geometry.push([name, Math.round(metrics.width), Math.round(metrics.height)])
  }
  const save = form.locator('button[type="submit"]')
  const actions = await save.evaluate(element => {
    const rect = element.getBoundingClientRect()
    const scroller = element.closest('form').querySelector('.orbit-form-scroll')
    const viewport = visualViewport ?? { offsetTop: 0, height: innerHeight }
    return {
      width: rect.width, height: rect.height, bottom: rect.bottom, visibleBottom: viewport.offsetTop + viewport.height,
      scrolls: scroller.scrollHeight > scroller.clientHeight, noHorizontalScroll: scroller.scrollWidth <= scroller.clientWidth,
      reachable: element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)),
    }
  })
  assert.ok(actions.height >= 44 && actions.scrolls && actions.noHorizontalScroll && actions.reachable
    && actions.bottom <= actions.visibleBottom, JSON.stringify(actions))
  return { geometry, save: [Math.round(actions.width), Math.round(actions.height)], bottom: Math.round(actions.bottom) }
}

try {
  for (const width of [320, 375, 390]) {
    for (const dark of [false, true]) {
      const context = await browser.newContext({ ...devices['iPhone 13'], viewport: { width, height: 568 } })
      try {
        const page = await context.newPage()
        await page.goto(new URL('/tasks', url).href)
        if (dark) {
          await page.locator('.header-actions button').nth(1).click()
          await page.waitForSelector('html[data-theme="dark"]')
        }
        const task = await checkHeader(page)
        await page.addStyleTag({ content: 'html { font-size: 150%; }' })
        await checkHeader(page)
        const taskSearch = page.locator('.header-actions [aria-controls="nectellar-search"]')
        await taskSearch.click()
        await page.locator('#nectellar-search input').waitFor({ state: 'visible' })
        await page.goto(new URL('/', url).href)
        const home = await checkHeader(page)
        assert.equal(await page.locator('.app-header input[type="search"]').count(), 0)
        const rush = page.locator('.rush-heading')
        await rush.locator('[aria-controls="rush-search"]').click()
        const search = rush.locator('input[type="search"]')
        await search.fill('Nectellar')
        assert.equal(await search.evaluate(element => element === document.activeElement), true)
        await search.press('Escape')
        await search.waitFor({ state: 'hidden' })

        await page.goto(new URL('/orbit', url).href)
        const orbit = await checkHeader(page)
        await page.locator('.orbit-add').click()
        assert.equal(await page.locator('#orbit-dialog-heading').evaluate(element => element === document.activeElement), true)
        await page.locator('.orbit-all-day input').uncheck()
        const normal = await checkForm(page)

        await page.setViewportSize({ width, height: 410 })
        const short = await checkForm(page)
        if (dark) await page.addStyleTag({ content: 'html { font-size: 125%; }' })
        await checkForm(page)

        if (width === 390 && dark) {
          // Emulate a keyboard shrinking the visual viewport without resizing the page.
          await page.evaluate(() => {
            Object.defineProperties(visualViewport, {
              height: { configurable: true, value: 300 },
              offsetTop: { configurable: true, value: 35 },
            })
            visualViewport.dispatchEvent(new Event('resize'))
          })
          const keyboard = await checkForm(page)
          assert.ok(keyboard.bottom <= 335)
          await page.evaluate(() => {
            delete visualViewport.height
            delete visualViewport.offsetTop
            visualViewport.dispatchEvent(new Event('resize'))
          })
        }
        const title = `ORBiT WebKit ${width}`
        await page.locator('.orbit-form [name="title"]').fill(title)
        await page.locator('.orbit-form [name="startTime"]').fill('09:15')
        await page.locator('.orbit-form [name="endTime"]').fill('10:45')
        await page.locator('.orbit-form [type="submit"]').click()
        await page.locator('.orbit-dialog').waitFor({ state: 'hidden' })
        await page.reload()
        await page.locator('.orbit-day-agenda').getByText(title, { exact: true }).click()
        await page.locator('.orbit-menu summary').click()
        await page.locator('.orbit-menu-panel button').nth(1).click()
        assert.equal(await page.locator('.orbit-form [name="startTime"]').inputValue(), '09:15')
        const edit = await checkForm(page)
        await page.locator('.orbit-form [name="title"]').fill(title + ' edited')
        await page.locator('.orbit-form-actions [type="submit"]').click()
        await page.locator('.orbit-dialog').waitFor({ state: 'hidden' })
        await page.locator('.orbit-day-agenda').getByText(title + ' edited', { exact: true }).waitFor()
        console.log(JSON.stringify({ width, theme: dark ? 'dark' : 'light', task, home, orbit, normal, short, edit }))
      } finally {
        await context.close()
      }
    }
  }
} finally {
  await browser.close()
}
