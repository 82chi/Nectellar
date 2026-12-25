import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { chromium, webkit, devices } from 'playwright-core'

const owner = '00000000-0000-4000-8000-000000000001'
const old = 'http://127.0.0.1:4396'
const current = 'http://127.0.0.1:4399'
const at = '2027-01-20T00:00:00.000Z'
const fixtures = {
  rush: [{ id: 'link', position: 0, name: 'Offline sample', kind: 'link', url: 'https://example.test' }],
  orbit: { events: [{ id: 'event', title: 'Event', allDay: true, startDate: '2027-01-20', endDate: '2027-01-20',
    startTime: null, endTime: null, memo: '', color: 'green', createdAt: at, updatedAt: at, revision: '1' }] },
  shredder: { tasks: [{ id: 'task', title: 'Existing task', memo: 'Persisted', status: 'open', starred: false,
    due: null, createdAt: at, updatedAt: at, deletedAt: null, currentCompletionId: null, revision: '1' }], history: [] },
}
let version = 0
let fail = false
const server = createServer(async (req,res) => {
  const path = new URL(req.url,'http://127.0.0.1').pathname
  if (path.startsWith('/api/')) {
    const data = path.endsWith('/session') ? {user:{id:owner}} :
      {owner,cursor:'0',revisions:{rush:'0'},data:fixtures}
    res.writeHead(200,{'content-type':'application/json'})
    res.end(JSON.stringify(data))
    return
  }
  if(fail && path==='/offline-assets.json') {res.writeHead(503);res.end();return}
  try {
    const response=await fetch((version===0?old:current)+req.url)
    let bytes=Buffer.from(await response.arrayBuffer())
    if (version===2 && ['/', '/tasks', '/offline-assets.json'].includes(path)) {
      bytes=Buffer.from(bytes.toString().replaceAll(buildId,'next-test-release'))
    }
    res.writeHead(response.status,{'content-type':response.headers.get('content-type')??'text/plain','cache-control':'no-store'})
    res.end(bytes)
  } catch {res.writeHead(502);res.end()}
})
const buildId=(await (await fetch(current+'/offline-assets.json')).json()).id
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
const base='http://127.0.0.1:'+server.address().port
try {
  for(const engine of [chromium,webkit]){
    version=0
    const browser=engine===chromium?await engine.launch({channel:'chrome'}):await engine.launch()
    try {
      const context=await browser.newContext({...devices['iPhone 13'],viewport:{width:320,height:568}})
      await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}))
      const page=await context.newPage()
      page.setDefaultTimeout(12000)
      await page.goto(base)
      await page.locator('[data-sync=ready]').waitFor()
      await page.waitForFunction(async()=>navigator.serviceWorker.controller && (await caches.open('nectellar-workspace-shell-v1')).match('/').then(Boolean))
      assert.equal(await page.locator('.app-update').count(),0)
      await page.locator('.language-control').click()
      await page.locator('.language-control + button').click()
      await page.waitForSelector('html[data-theme=dark]')
      await page.locator('.rush-card-name').filter({hasText:'Offline sample'}).waitFor()
      const original=await page.evaluate(()=>localStorage.getItem('nectellar.sync.owner.v1'))
      assert.equal(original,owner)
      await page.evaluate(()=>new Promise((resolve,reject)=>{
        const db=indexedDB.open('nectellar-cloud-v1-'+localStorage.getItem('nectellar.sync.owner.v1'))
        db.onsuccess=()=>{
          const tx=db.result.transaction('state','readwrite')
          const store=tx.objectStore('state')
          const get=store.get('current')
          get.onsuccess=()=>store.put({...get.result,pending:[{operation:'preference.language',blocked:409,requestId:'fixture'}]},'current')
          tx.oncomplete=()=>{db.result.close();resolve()}
          tx.onerror=reject
        }
      }))
      version=1
      await page.evaluate(async()=>{ const registration=await navigator.serviceWorker.ready; await registration.update() })
      await page.waitForFunction(async()=>{const cache=await caches.open('nectellar-workspace-shell-v1');return (await (await cache.match('/')).text()).includes('apple-mobile-web-app-capable')})
      await page.reload()
      await page.locator('.app-update button').waitFor()
      await page.waitForSelector('html[data-theme=dark][lang=en]')
      assert.equal(await page.evaluate(()=>localStorage.getItem('nectellar.sync.owner.v1')),owner)
      const normal=await browser.newPage({...devices['iPhone 13']})
      await normal.goto(base)
      await normal.locator('.rush-grid').waitFor()
      assert.equal(await normal.locator('.app-update').count(),0)
      await normal.close()
      const button=page.locator('.app-update button')
      for (const width of [320,375,390,430]) {
        await page.setViewportSize({width,height:720})
        assert.ok(await page.evaluate(()=>document.querySelector('.header-actions').getBoundingClientRect().right<=innerWidth && document.querySelector('.wordmark').getBoundingClientRect().right<=document.querySelector('.header-actions').getBoundingClientRect().left))
      }
      await button.click()
      await page.locator('[data-update=current]').waitFor()
      fail=true
      await button.click()
      await page.locator('[data-update=failed]').waitFor()
      fail=false
      await page.goto(base+'/tasks')
      await page.locator('.shredder-quick-add input').fill('Unsaved')
      version=2
      await button.click()
      await page.locator('[data-update=blocked]').waitFor()
      assert.equal(await page.locator('.shredder-quick-add input').inputValue(),'Unsaved')
      await page.locator('.shredder-quick-add input').fill('')
      let reloads=0
      page.on('request',r=>{if(r.isNavigationRequest() && r.resourceType()==='document')reloads++})
      await button.click()
      await page.waitForFunction(()=>performance.getEntriesByType('navigation')[0]?.type==='reload')
      await page.waitForSelector('html[data-theme=dark][lang=en]')
      await page.locator('[data-sync=ready]').waitFor()
      assert.equal(reloads,1)
      assert.equal(await page.evaluate(()=>window.__NUXT__.config.app.buildId),'next-test-release')
      assert.equal(await page.evaluate(()=>localStorage.getItem('nectellar.sync.owner.v1')),owner)
      await page.getByText('Existing task',{exact:true}).waitFor()
      await page.getByText('Existing task',{exact:true}).click()
      assert.equal(await page.locator('[name=shredder-task-memo]').inputValue(),'Persisted')
      const pending=await page.evaluate(()=>new Promise((resolve,reject)=>{
        const db=indexedDB.open('nectellar-cloud-v1-'+localStorage.getItem('nectellar.sync.owner.v1'))
        db.onsuccess=()=>{
          const get=db.result.transaction('state').objectStore('state').get('current')
          get.onsuccess=()=>{db.result.close();resolve(get.result.pending)}
          get.onerror=reject
        }
      }))
      assert.equal(pending[0].requestId,'fixture')
      const records=await page.evaluate(()=>new Promise((resolve,reject)=>{
        const db=indexedDB.open('nectellar-cloud-v1-'+localStorage.getItem('nectellar.sync.owner.v1'))
        db.onsuccess=()=>{
          const get=db.result.transaction('state').objectStore('state').get('records-v3')
          get.onsuccess=()=>{db.result.close();resolve(get.result.local)}
          get.onerror=reject
        }
      }))
      assert.equal(records['orbit:event'].event.title,'Event')
      assert.equal(records['task:task'].task.memo,'Persisted')
      console.log(engine.name(),'standalone upgrade, offline, dirty draft, settings and single reload passed')
    } finally {await browser.close()}
  }
} finally { server.closeAllConnections();server.close() }
