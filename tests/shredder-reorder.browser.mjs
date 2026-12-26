import assert from 'node:assert/strict'
import { chromium, devices } from 'playwright-core'

const base = process.env.MOBILE_TEST_URL ?? 'http://127.0.0.1:4413'
assert.equal(new URL(base).hostname, '127.0.0.1')
const browser = await chromium.launch({channel:'chrome'})
try {
  const context = await browser.newContext({...devices['iPhone 13'], viewport:{width:390,height:720}, serviceWorkers:'block'})
  const page = await context.newPage()
  page.setDefaultTimeout(6000)
  await page.goto(base+'/tasks')
  await page.locator('.shredder-quick-add input:enabled').waitFor()
  await page.evaluate(()=>new Promise((resolve,reject)=>{
    const open=indexedDB.open('nectellar')
    open.onsuccess=()=>{
      const db=open.result
      const tx=db.transaction('shredderTasks','readwrite')
      for(let i=1;i<=24;i++) {
        const at=new Date(1700000000000+i).toISOString()
        tx.objectStore('shredderTasks').add({id:String(i),title:'Check '+i,status:'open',due:null,starred:false,
          createdAt:at,updatedAt:at,currentCompletionId:null,deletedAt:null})
      }
      tx.oncomplete=()=>{db.close();resolve()}
      tx.onerror=reject
    }
  }))
  await page.reload()
  const rows=page.locator('.shredder-row')
  await rows.nth(23).waitFor()
  const list=()=>rows.evaluateAll(els=>els.map(e=>e.dataset.taskId))
  const initial=await list()
  const session=await context.newCDPSession(page)
  const send=async(type,point)=>session.send('Input.dispatchTouchEvent',{type:'touch'+type,touchPoints:point?[point]:[]})
  async function pos(index,selector='.shredder-title') {
    const box=await rows.nth(index).locator(selector).boundingBox()
    return {x:box.x+box.width/2,y:box.y+box.height/2}
  }
  async function drag(from,to) {
    const source=await pos(from)
    const dest=await pos(to)
    await send('Start',source)
    await page.locator('.task-drag-preview').waitFor()
    for(let i=1;i<=5;i++)await send('Move',{x:source.x,y:source.y+(dest.y-source.y)*i/5})
    await page.locator('.task-insert').waitFor()
    await send('End')
    await page.locator('.task-drag-preview').waitFor({state:'hidden'})
    await page.waitForTimeout(500)
    assert.equal(new URL(page.url()).pathname,'/tasks')
  }
  await drag(0,3)
  assert.deepEqual((await list()).slice(0,4),['2','3','4','1'])
  await page.reload()
  await rows.nth(23).waitFor()
  assert.deepEqual((await list()).slice(0,4),['2','3','4','1'])
  await drag(3,0)
  assert.deepEqual(await list(),initial)
  const p=await pos(5)
  await send('Start',p)
  for(let i=1;i<=7;i++) await send('Move',{x:p.x,y:p.y-i*30})
  await send('End')
  await page.waitForFunction(()=>window.scrollY>0)
  assert.equal(await page.locator('.task-drag-preview').count(),0)
  assert.deepEqual(await list(),initial)
  await page.waitForTimeout(500)
  await page.evaluate(()=>window.scrollTo(0,0))
  const star=await pos(0,'.shredder-star')
  await send('Start',star)
  await page.waitForTimeout(420)
  assert.equal(await page.locator('.task-drag-preview').count(),0)
  await send('Cancel')
  await rows.first().locator('.shredder-icon-button').first().tap()
  await rows.first().locator('[data-state=inProgress]').waitFor()
  await rows.first().locator('.shredder-title').tap()
  await page.locator('[name=shredder-task-memo]').waitFor()
  // Use a desktop context to exercise the Home task pane.
  const pc = await browser.newPage({viewport:{width:1280,height:800}, serviceWorkers:'block'})
  await pc.goto(base+'/tasks')
  await pc.locator('.shredder-quick-add input:enabled').waitFor()
  for (const name of ['One','Two','Three']) {
    await pc.locator('.shredder-quick-add input').fill(name)
    await pc.locator('.shredder-quick-add button[type=submit]').click()
    await pc.getByText(name,{exact:true}).waitFor()
  }
  await pc.goto(base)
  const buttons=pc.locator('.desk-task-list [data-task-select]')
  await buttons.nth(2).waitFor()
  const titles=()=>buttons.locator('strong').allTextContents()
  async function mouseDrag(from,to) {
    const a=await buttons.nth(from).boundingBox()
    const b=await buttons.nth(to).boundingBox()
    await pc.mouse.move(a.x+30,a.y+a.height/2)
    await pc.mouse.down()
    await pc.locator('.task-drag-preview').waitFor()
    await pc.mouse.move(b.x+30,b.y+b.height/2,{steps:6})
    await pc.locator('.task-insert').waitFor()
    await pc.mouse.up()
    await pc.waitForTimeout(500)
  }
  await mouseDrag(2,0)
  assert.deepEqual(await titles(),['Three','One','Two'])
  await pc.reload()
  await buttons.nth(2).waitFor()
  assert.deepEqual(await titles(),['Three','One','Two'])
  await mouseDrag(0,2)
  assert.deepEqual(await titles(),['One','Two','Three'])
  await buttons.nth(1).click()
  assert.equal(await pc.locator('.desk-task-detail h3').innerText(),'Two')
  const checkbox=pc.locator('.desk-task-list input').nth(1)
  await checkbox.hover()
  await pc.mouse.down()
  await pc.waitForTimeout(420)
  assert.equal(await pc.locator('.task-drag-preview').count(),0)
  await pc.mouse.up()
  await pc.locator('.desk-task-list input:checked').waitFor()
  console.log('PC mouse up/down, reload, selection and completion passed')
  console.log('Chrome touch down/up, reload, scrolling, controls and edit passed')
} finally {await browser.close()}
