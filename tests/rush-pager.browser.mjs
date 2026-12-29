import assert from 'node:assert/strict'
import { chromium, webkit, devices } from 'playwright-core'

const base = process.env.MOBILE_TEST_URL ?? 'http://127.0.0.1:4380'
assert.equal(new URL(base).hostname, '127.0.0.1')
for (const engine of [webkit, chromium]) {
  const browser = engine === chromium ? await engine.launch({ channel:'chrome' }) : await engine.launch()
  const context = await browser.newContext({ ...devices['iPhone SE'], viewport:{width:320,height:568}, serviceWorkers:'block' })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const cards = page.locator('.rush-card')
  const dots = page.locator('.rush-pages button')
  const ids = () => cards.evaluateAll(rows => rows.map(x => +x.dataset.rushId))
  const active = i => dots.nth(i).and(page.locator('[aria-current=page]')).waitFor()
  const pick = async i => { await dots.nth(i).click(); await active(i); await page.waitForTimeout(160) }
  const box = async selector => {
    const r = await page.locator(selector).first().boundingBox()
    return { x:r.x+r.width/2, y:r.y+r.height/2, ...{left:r.x,top:r.y,width:r.width} }
  }
  async function seed(count) {
    await page.goto(base)
    await page.locator('.rush-add:enabled').waitFor()
    await page.evaluate(n=>new Promise((resolve,reject)=>{
      const req=indexedDB.open('nectellar')
      req.onerror=reject
      req.onsuccess=()=>{
        const db=req.result, tx=db.transaction(['rushEntries','shredderTasks','orbitEvents'],'readwrite'), store=tx.objectStore('rushEntries')
        store.clear()
        const at = new Date().toISOString()
        const date = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo'}).format(new Date())
        for(let i=0;i<5;i++){
          const common = {id:String(i),title:'Example with a long name '+i,createdAt:at,updatedAt:at}
          tx.objectStore('shredderTasks').put({...common,status:'open',starred:false,due:null,currentCompletionId:null,deletedAt:null})
          tx.objectStore('orbitEvents').put({...common,allDay:true,startDate:date,endDate:date,startTime:null,endTime:null,color:'blue',memo:''})
        }
        for(let i=1;i<=n;i++) store.put({id:String(i),name:i%3===0?'FC SOTOYAMA':'Test '+i,position:i-1,url:'https://example.test/'+i,kind:'webApp'})
        tx.oncomplete=()=>{db.close();resolve()}
        tx.onerror=reject
      }
    }),count)
    await page.reload()
    await cards.first().waitFor()
  }
  const touch = engine === chromium ? await context.newCDPSession(page) : undefined
  async function send(type,x,y) {
    if(touch) return touch.send('Input.dispatchTouchEvent',{type:'touch'+type,touchPoints:type==='End'||type==='Cancel'?[]:[{x,y}]})
    if(type==='Start') {await page.mouse.move(x,y);await page.mouse.down()}
    if(type==='Move') await page.mouse.move(x,y,{steps:5})
    if(type==='End') await page.mouse.up()
    if(type==='Cancel') {await page.keyboard.press('Escape');await page.mouse.up()}
  }
  async function swipe(dir,fromHandle=false) {
    const r=await box('.rush-grid')
    const h=await box('.rush-handle')
    const x=fromHandle?h.x:r.left+r.width*(dir>0?.8:.2)
    const y=fromHandle?h.y:r.top+24
    await send('Start',x,y)
    for(let i=1;i<=7;i++)await send('Move',x-dir*i*15,y)
    await send('End')
  }
  async function drag(id,dir,target) {
    await page.locator('.rush-pages').scrollIntoViewIfNeeded()
    const h=await box('[data-rush-id="'+id+'"] .rush-handle')
    const r=await box('.rush-page-window')
    const current=await dots.evaluateAll(btn=>btn.findIndex(b=>b.getAttribute('aria-current')==='page'))
    await send('Start',h.x,h.y)
    await page.locator('.rush-drag-label').waitFor()
    const edge = dir<0?r.left+49:r.left+r.width-49
    assert.ok(await page.locator(dir<0?'.can-go-left':'.can-go-right').count())
    await send('Move',edge,r.top+25)
    await page.waitForTimeout(120)
    await active(current)
    await active(current+dir)
    await page.waitForTimeout(550)
    await active(current+dir)
    if(target==='cancel') return send('Cancel')
    const d=target==='outside'?{x:60,y:24}:await box('[data-rush-id="'+target+'"]')
    await send('Move',d.x,d.y)
    if(target!=='outside') await page.locator('.rush-insert').waitFor()
    await send('End')
    await page.locator('.rush-drag-label').waitFor({state:'hidden'})
    await page.waitForTimeout(400)
  }
  async function layout() {
    await page.locator('.rush-pages').scrollIntoViewIfNeeded()
    const sizes=await page.evaluate(()=>{
      const panels = document.querySelectorAll('.summary-detail')
      const shown = [...panels].map(panel => [...panel.querySelectorAll('li')].filter(row => row.offsetHeight > 0).length)
      const visible = [...document.querySelectorAll('.summary-detail p, .orbit-agenda-content > span')].every(node => node.offsetHeight > 0)
      const grid=document.querySelector('.rush-grid')
      const bottom=(document.querySelector('.rush-pages')??grid).getBoundingClientRect().bottom
      const names=[...grid.querySelectorAll('.rush-card-name')]
      return {shown,visible,bottom:Math.round(bottom),height:innerHeight,scroll:document.documentElement.scrollHeight,
        cut:names.some(name=>name.getBoundingClientRect().bottom>name.closest('li').getBoundingClientRect().bottom+.5),
        rows:new Set([...grid.querySelectorAll('li')].map(c=>c.offsetTop)).size,
        cardHeight:grid.querySelector('li').offsetHeight}
    })
    console.log(engine.name(),page.viewportSize().width,sizes)
    assert.ok(sizes.bottom<=sizes.height && !sizes.cut)
    assert.deepEqual(sizes.shown,[5,3])
    assert.ok(sizes.visible)
    return sizes
  }
  try {
    await seed(9)
    assert.equal(await cards.count(),9)
    assert.equal(await dots.count(),0)
    await seed(10)
    assert.equal(await dots.count(),2)
    const first=await layout()
    let launched=0
    page.on('popup',async popup=>{launched++;await popup.close()})
    await swipe(1)
    await active(1)
    await page.waitForTimeout(160)
    assert.deepEqual(await ids(),[10])
    assert.equal((await layout()).cardHeight,first.cardHeight)
    await swipe(-1,true)
    await active(0)
    await page.waitForTimeout(200)
    assert.equal(launched,0)
    await pick(1)
    await drag(10,-1,3)
    assert.deepEqual(await ids(),[1,2,10,3,4,5,6,7,8])
    await pick(1)
    assert.deepEqual(await ids(),[9])
    await drag(9,-1,'cancel')
    assert.deepEqual(await ids(),[9])
    await drag(9,-1,'outside')
    assert.deepEqual(await ids(),[9])
    await pick(0)
    await drag(10,1,9)
    assert.deepEqual(await ids(),[10])
    await page.locator('.rush-handle').click()
    page.once('dialog',d=>d.accept())
    await page.locator('.rush-delete').click()
    await page.locator('.rush-editor').waitFor({state:'hidden'})
    assert.equal(await dots.count(),0)
    assert.equal(await cards.count(),9)
    await seed(19)
    assert.equal(await dots.count(),3)
    await drag(1,1,'cancel')
    assert.deepEqual(await ids(),[1,2,3,4,5,6,7,8,9])
    await pick(2)
    assert.deepEqual(await ids(),[19])
    await pick(0)
    for(const [width,height] of [[320,568],[375,667],[390,844],[430,932]]){
      await page.setViewportSize({width,height})
      assert.equal((await layout()).rows,3)
    }
    await page.locator('.rush-actions button').first().click()
    await page.locator('.rush-search input').fill('Test 19')
    await page.locator('[data-rush-id="19"]').waitFor()
    await page.locator('.rush-actions button').first().click()
    await page.setViewportSize({width:1280,height:820})
    await page.waitForFunction(()=>document.querySelectorAll('.rush-card').length===19)
    assert.equal(await dots.count(),0)
    console.log(engine.name(),'passed')
  } finally { await browser.close() }
}
