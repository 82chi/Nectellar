import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { chromium, devices, webkit } from 'playwright-core'

const offBase = process.env.CLOUD_STARTUP_OFF_URL ?? 'http://127.0.0.1:4342'
const owner = '00000000-0000-4000-8000-000000000001'
const storeName = 'nectellar-cloud-v1-' + owner
const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', dateStyle: 'short' }).format(new Date())
const parts = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date())
const key = ['year','month','day'].map(type => parts.find(part => part.type === type).value).join('-')
const at = key + 'T00:00:00.000Z'
const event = { id:'fixture-event',title:'Startup Orbit fixture',startDate:key,endDate:key,allDay:true,startTime:null,endTime:null,color:'blue',memo:'',createdAt:at,updatedAt:at,revision:'1' }
let task = { id:'fixture-task',title:'Startup Shredder fixture',memo:'initial',status:'open',due:null,starred:false,currentCompletionId:null,deletedAt:null,createdAt:at,updatedAt:at,revision:'1' }
const cursor = 1
const lastFixture = () => ({ owner,cursor:String(cursor),revisions:{orbit:'1',shredder:String(cursor),rush:'0',language:'0',theme:'0',weather:'0'},
  data:{ orbit:{events:[event]},shredder:{tasks:[task],history:[]},rush:[],language:'en',theme:null,weather:null } })
const sleep = ms => new Promise(resolve => setTimeout(resolve,ms))

const clients = new Map()
const respond = (response,status,value) => {
  if (response.destroyed) return
  response.writeHead(status,{'content-type':'application/json','cache-control':'no-store'})
  response.end(JSON.stringify(value))
}
const upstream = new URL(process.env.CLOUD_STARTUP_TEST_URL ?? 'http://127.0.0.1:4341')
const token = process.env.VERCEL_OIDC_TOKEN
if (upstream.protocol === 'https:') {
  assert.match(upstream.hostname,/^nectellar-[a-z0-9]+-82chis-projects\.vercel\.app$/)
  assert.ok(token)
} else {
  assert.equal(upstream.hostname,'127.0.0.1')
}
const bridge = createServer(async (request,response) => {
  try {
    const url = new URL(request.url,base)
    if (url.origin !== base) return respond(response,400,{})
    if (url.pathname.startsWith('/api/')) {
      const id = (request.headers.cookie ?? '').match(/(?:^|;\s*)startup_test=([a-z\d-]+)/)?.[1]
      const test = clients.get(id)
      if (!test) return respond(response,401,{})
      const current = test.mode
      if ((current === 'session-stalled' && url.pathname === '/api/account/session')
        || (current === 'sync-stalled' && url.pathname === '/api/account/sync')) {
        await test.pendingResponse
        return response.destroy()
      }
      if (current==='slow') await sleep(5000)
      if (response.destroyed) return
      if (url.pathname === '/api/account/session') {
        test.completed++
        return respond(response,200,{user:current==='expired'?null:{id:owner}})
      }
      if (url.pathname !== '/api/account/sync') return respond(response,404,{})
      if (request.method === 'POST') {
        test.sent++
        const chunks=[]
        for await (const chunk of request) chunks.push(chunk)
        const edit=JSON.parse(Buffer.concat(chunks).toString())
        assert.equal(edit.operation,'task.record')
        task=edit.payload.value.task
        return respond(response,200,{revision:'2'})
      }
      return respond(response,200,request.headers['x-nectellar-sync-scope']==='records-v3'
        ? lastFixture() : {...lastFixture(),data:{rush:[]}})
    }
    if (request.method !== 'GET') return respond(response,405,{})
    const headers=upstream.protocol==='https:'?{'x-vercel-trusted-oidc-idp-token':token}:{}
    const result=await fetch(new URL(url.pathname+url.search,upstream),{headers,redirect:'manual'})
    if(result.status>=300&&result.status<400)return respond(response,502,{})
    response.writeHead(result.status,{'content-type':result.headers.get('content-type') ?? 'application/octet-stream'})
    response.end(Buffer.from(await result.arrayBuffer()))
  } catch (error) {
    if(!response.headersSent) respond(response,502,{})
    else response.destroy()
  }
})
await new Promise((resolve,reject)=>{bridge.once('error',reject);bridge.listen(0,'127.0.0.1',resolve)})
const base='http://127.0.0.1:'+bridge.address().port

async function client(browser) {
  const context=await browser.newContext(devices['iPhone 13'])
  const id=randomUUID()
  const test={mode:'',completed:0,sent:0}
  clients.set(id,test)
  await context.addCookies([{name:'startup_test',value:id,url:base,httpOnly:true,sameSite:'Strict'}])
  const change=value=>{
    test.release?.()
    test.mode=value
    test.pendingResponse=new Promise(resolve=>{test.release=resolve})
  }
  return {context,change,completed:()=>test.completed,sent:()=>test.sent}
}
async function go(page,path,url=base) {
  const response=await page.goto(url+path,{waitUntil:'domcontentloaded',timeout:12000})
  assert.equal(response.status(),200)
}
async function pending(page) {
  return page.evaluate(dbName => new Promise((resolve,reject)=>{
    const open=indexedDB.open(dbName)
    open.onupgradeneeded=()=>open.transaction.abort()
    open.onerror=()=>reject(open.error)
    open.onsuccess=()=>{
      const db=open.result
      const request=db.transaction('state').objectStore('state').get('current')
      request.onsuccess=()=>{db.close();resolve(request.result?.pending ?? [])}
      request.onerror=()=>reject(request.error)
    }
  }),storeName)
}
async function memo(page,text) {
  const field=page.locator('[name="shredder-task-memo"]')
  await field.fill(text,{timeout:3000})
  await page.locator('.shredder-memo-status').filter({hasText:/Waiting to sync|同期待ち/}).waitFor({timeout:3000})
  const start=performance.now()
  while(performance.now()-start<3000){
    const saved=await page.evaluate(id=>new Promise((resolve,reject)=>{
      const db=indexedDB.open('nectellar-cloud-v1-'+id)
      db.onerror=()=>reject(db.error)
      db.onsuccess=()=>{
        const read=db.result.transaction('state').objectStore('state').get('records-v3')
        read.onsuccess=()=>{db.result.close();resolve(read.result?.local?.['task:fixture-task']?.task?.memo)}
        read.onerror=()=>reject(read.error)
      }
    }),owner)
    if(saved===text)return
    await sleep(25)
  }
  assert.fail('Expected local task memo')
}
async function openOrbit(page) {
  await page.getByText(event.title,{exact:true}).first().click({timeout:3500})
  await page.locator('dialog[open] #orbit-dialog-heading').waitFor({timeout:3500})
}
const browser=process.env.CLOUD_STARTUP_ENGINE==='webkit'
  ? await webkit.launch() : await chromium.launch({channel:'chrome'})
try {
  const phone=await client(browser)
  let page=await phone.context.newPage()
  const archived=[{ operation:'preference.language', blocked:409, requestId:randomUUID(), payload:{revision:'0',value:'ja'} }]
  await page.route(base+'/fixture',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Fixture</title>'}))
  await go(page,'/fixture')
  await page.evaluate(({name,snapshot,archived})=>new Promise((resolve,reject)=>{
    localStorage.setItem('nectellar.sync.owner.v1',snapshot.owner)
    const open=indexedDB.open(name,1)
    open.onupgradeneeded=()=>open.result.createObjectStore('state').put({snapshot,pending:archived},'current')
    open.onsuccess=()=>{open.result.close();resolve()}
    open.onerror=()=>reject(open.error)
  }),{name:storeName,snapshot:lastFixture(),archived})
  await page.unroute(base+'/fixture')
  await go(page,'/orbit')
  try { await page.getByText(event.title,{exact:true}).first().waitFor({timeout:12000}) }
  catch (error) {
    console.error(JSON.stringify({route:page.url(), status:await page.locator('.sync-workspace-status summary').textContent().catch(()=>null), online:await page.evaluate(()=>navigator.onLine), sessionReplies:phone.completed(), month:await page.locator('.orbit-month').count()}))
    throw error
  }
  await page.waitForFunction(async () => {
    const cache=await caches.open('nectellar-workspace-shell-v1')
    return navigator.serviceWorker.controller && await cache.match('/')
  },undefined,{timeout:12000})
  // Browser trace exercises one new document for each route with its auth/sync responses independently stalled.
  for(const mode of ['session-stalled','sync-stalled','slow','expired']){
    phone.change(mode)
    const before=phone.completed()
    await go(page,'/orbit')
    await openOrbit(page)
    await go(page,'/tasks/fixture-task')
    await memo(page,'offline '+mode)
    if(mode==='session-stalled') assert.equal(phone.completed(),before)
    if(mode==='expired') await page.locator('[data-sync=attention]').waitFor()
    console.log('browser failure mode passed: '+mode)
  }

  phone.change('')
  await phone.context.setOffline(true)
  await go(page,'/tasks/fixture-task')
  const field=page.locator('[name="shredder-task-memo"]')
  assert.equal(await field.inputValue(),'offline expired')
  await memo(page,'last offline edit')
  await page.close()
  page=await phone.context.newPage()
  await go(page,'/tasks/fixture-task')
  assert.equal(await page.locator('[name="shredder-task-memo"]').inputValue(),'last offline edit')
  assert.deepEqual(await pending(page),archived)
  await phone.context.setOffline(false)
  await page.evaluate(()=>window.dispatchEvent(new Event('online')))
  await page.locator('[data-sync=ready]').waitFor({timeout:20000})
  assert.ok(phone.sent() >= 1)
  await go(page,'/tasks/fixture-task')
  assert.equal(await page.locator('[name="shredder-task-memo"]').inputValue(),'last offline edit')
  assert.deepEqual(await pending(page),archived)

  const empty=await client(browser)
  empty.change('session-stalled')
  const cold=await empty.context.newPage()
  await go(cold,'/orbit')
  await cold.locator('.sync-workspace-status summary').waitFor()
  assert.equal(await cold.getByText('Sync up to date',{exact:true}).count(),0)
  assert.equal(await cold.getByText(event.title,{exact:true}).count(),0)
  empty.change('')
  await empty.context.close()

  const local=await browser.newContext(devices['iPhone 13'])
  const localPage=await local.newPage()
  await local.route(offBase+'/fixture',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><title>Fixture</title>'}))
  await go(localPage,'/fixture',offBase)
  await localPage.evaluate(({event,task})=>new Promise((resolve,reject)=>{
    const request=indexedDB.open('nectellar',1)
    request.onupgradeneeded=()=>{
      for(const name of ['orbitEvents','shredderTasks','shredderHistory','rushEntries'])request.result.createObjectStore(name,{keyPath:'id'})
    }
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result
      const tx=db.transaction(['orbitEvents','shredderTasks'],'readwrite')
      tx.objectStore('orbitEvents').put(event)
      tx.objectStore('shredderTasks').put(task)
      tx.oncomplete=()=>{db.close();resolve()}
      tx.onerror=()=>reject(tx.error)
    }
  }),{event,task})
  await go(localPage,'/orbit',offBase)
  await openOrbit(localPage)
  phone.change('session-stalled')
  const stats=[]
  for(const [name,item,url] of [['off',localPage,offBase],['on',page,base]]){
    const times=[]
    for(let i=0;i<12;i++){
      const start=performance.now()
      await go(item,'/orbit',url)
      await openOrbit(item)
      times.push(Math.round(performance.now()-start))
    }
    times.sort((a,b)=>a-b)
    stats.push({name,trials:times.length,medianMs:Math.round((times[5]+times[6])/2),p95Ms:times[Math.ceil(times.length*.95)-1],samples:times})
  }
  phone.change('')
  await phone.context.close()
  await local.close()
  console.log(JSON.stringify({date,stats,restartOffline:true,localTaskWrites:true,legacyQueuePreserved:true}))
} finally {
  for (const test of clients.values()) test.release?.()
  await browser.close()
  bridge.closeAllConnections()
  await new Promise(resolve=>bridge.close(resolve))
}
