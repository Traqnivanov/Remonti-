// Run with Playwright available on NODE_PATH and a local HTTP server.
// Example: node prototypes/tests/property-diary-storage.cjs http://127.0.0.1:4180
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const base = process.argv[2] || 'http://127.0.0.1:4180';
(async () => {
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE,args:['--no-sandbox']});
  const context = await browser.newContext({viewport:{width:390,height:844}});
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('https://ivanov-remonti.com/**',route=>route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500"><rect width="800" height="500" fill="#687c83"/></svg>'}));
  const url=base+'/prototypes/property-diary-lab.html';
  const settled=()=>page.waitForFunction(()=>!document.getElementById('load-example').disabled);
  const dump=()=>page.evaluate(async()=>{const db=await new Promise((ok,no)=>{const r=indexedDB.open('ivanov-property-diary-lab-v1',1);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error);});return await new Promise((ok,no)=>{const tx=db.transaction('state'),r=tx.objectStore('state').get('all');r.onsuccess=()=>ok(r.result||null);r.onerror=()=>no(r.error);tx.oncomplete=()=>db.close();});});
  const fail=mode=>page.evaluate(mode=>{const original=IDBObjectStore.prototype.put;IDBObjectStore.prototype.put=function(...args){IDBObjectStore.prototype.put=original;if(mode==='quota')throw new DOMException('Simulated quota','QuotaExceededError');const req=original.apply(this,args);queueMicrotask(()=>this.transaction.abort());return req;};},mode);
  const submit=id=>page.evaluate(id=>document.getElementById(id).requestSubmit(),id);
  await page.goto(url);await page.waitForFunction(()=>document.getElementById('storage-status').textContent.includes('единствено'));
  // Failed example must not leak its project or photos into a later successful write.
  await fail('abort');await page.click('#load-example');await settled();assert.equal(await dump(),null);assert.equal(await page.locator('#project-select').inputValue(),'');
  await page.click('#load-example');await settled();assert.equal((await dump()).projects.length,1);
  const paths=[
    ['project-form','project-name','Failed project',()=>page.evaluate(()=>document.querySelector('#project-form').closest('details').open=true)],
    ['room-form','room-name','Failed room'],
    ['basis-form','basis-ref','Failed basis',()=>page.selectOption('#basis-type','Уточнено задание')],
    ['scope-form','scope-name','Failed scope'],
    ['step-form','step-name','Failed step']
  ];
  for(const [form,field,value,prepare] of paths){
    if(prepare)await prepare();await page.fill('#'+field,value);const before=await dump();
    await fail('quota');await submit(form);await settled();assert.deepEqual(await dump(),before,form+' durable snapshot changed on failure');assert.equal(await page.inputValue('#'+field),value,form+' lost retry input');
    assert.match(await page.locator('#message').innerText(),/Не е запазено/);
    // Persist another action first: any in-memory leak would now become durable.
    await page.selectOption('#project-select',before.selectedId);await settled();assert.deepEqual(await dump(),before,form+' leaked failed state on next write');
    await submit(form);await settled();assert.notDeepEqual(await dump(),before,form+' retry failed');
  }
  await page.click('#load-example');await settled();
  // Draft with a real Blob: abort preserves the composer, retry persists but stays private.
  await page.selectOption('#entry-kind','progress');await page.selectOption('#entry-room',{label:'Спалня'});
  await page.selectOption('#entry-scope',{index:1});await page.fill('#entry-text','Тестова снимка и запис');
  await page.setInputFiles('#entry-photos',{name:'test.svg',mimeType:'image/svg+xml',buffer:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="navy"/></svg>')});
  const beforeDraft=await dump();await fail('abort');await page.click('#save-draft');await settled();assert.deepEqual(await dump(),beforeDraft);assert.equal(await page.inputValue('#entry-text'),'Тестова снимка и запис');
  await page.click('#save-draft');await settled();let data=await dump();const draft=data.entries.find(e=>e.text==='Тестова снимка и запис');assert.equal(draft.status,'draft');
  await page.click('#client-tab');assert.equal(await page.locator('#client-content').getByText('Тестова снимка и запис',{exact:true}).count(),0);await page.click('#owner-tab');
  await page.locator(`[data-edit="${draft.id}"]`).click();await page.fill('#entry-text','Редактирана чернова');const beforeEdit=await dump();await fail('quota');await page.click('#save-draft');await settled();assert.deepEqual(await dump(),beforeEdit);await page.click('#save-draft');await settled();
  await page.locator(`[data-publish="${draft.id}"]`).click();const beforePublish=await dump();await fail('abort');await page.click('#confirm-publish');await settled();assert.deepEqual(await dump(),beforePublish);assert.match(await page.locator('#message').innerText(),/Не е публикувано/);await page.click('#confirm-publish');await settled();assert.equal((await dump()).entries.find(e=>e.id===draft.id).status,'published');
  await page.reload();await settled();await page.click('#client-tab');assert.match(await page.locator('#client-content').innerText(),/Редактирана чернова/);
  // Rapid submissions cannot create duplicates or overwrite another pending snapshot.
  await page.click('#owner-tab');await page.fill('#room-name','Double submit');
  await page.evaluate(()=>{const form=document.getElementById('room-form');form.requestSubmit();form.requestSubmit();});await settled();data=await dump();assert.equal(data.projects.find(p=>p.id===data.selectedId).rooms.filter(r=>r.name==='Double submit').length,1);
  // Selection failure must restore both the visible selector and durable selection.
  const current=data.selectedId;const other=data.projects.find(p=>p.id!==current);assert.ok(other);await fail('quota');await page.selectOption('#project-select',other.id);await settled();assert.equal(await page.inputValue('#project-select'),current);assert.equal((await dump()).selectedId,current);
  // Responsive client navigation at required mobile widths.
  for(const width of [360,390,412]){
    await page.setViewportSize({width,height:844});await page.click('#client-tab');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`overflow ${width}`);
    await page.getByRole('button',{name:'Спалня',exact:false}).first().click();
    await page.locator('[data-work]').first().click();assert.ok(await page.locator('.work-panel').first().isVisible());
    await page.screenshot({path:`/tmp/diary-client-work-${width}.png`,fullPage:true});
    await page.locator('[data-back="room"]').click();await page.locator('[data-back]').first().click();
  }
  assert.deepEqual(errors,[]);await browser.close();console.log('PASS: setup/draft/publish quota + abort recovery, retry, Blob reload, private drafts, duplicate guard, selection rollback, 360/390/412 navigation.');
})().catch(err=>{console.error(err);process.exit(1);});
