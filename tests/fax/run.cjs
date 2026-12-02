const {chromium}=require('playwright');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');
(async()=>{
 const {createServer}=await import('vite');const react=(await import('@vitejs/plugin-react')).default;const root=path.resolve(__dirname,'../..');
 const repo=fs.readFileSync(path.join(root,'src/api/repository.ts'),'utf8');const names=[...repo.matchAll(/export (?:async )?function (\w+)|export const (\w+)/g)].map(m=>m[1]||m[2]);
 const mock=names.map(name=>`export const ${name}=(...args)=>window.mock('${name}',args);`).join('\n');
 const server=await createServer({root,configFile:false,plugins:[{name:'fax-test-isolation',enforce:'pre',resolveId(s){if(s.endsWith('/api/repository'))return '\0repo';if(s.endsWith('/utils/print'))return '\0print';},load(id){if(id==='\0repo')return mock;if(id==='\0print')return ['printFaxPickupSheet','printSignatureSheet','printFaxAndSignatureSheets'].map(name=>`export const ${name}=(...args)=>window.prints.push({name,args});`).join('\n');}},react()],server:{host:'127.0.0.1',port:5198,strictPort:true}});await server.listen();
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage','--no-zygote','--single-process']}).catch(async error=>{await server.close();throw error;});
 const page=await browser.newPage({viewport:{width:1700,height:1050},locale:'zh-TW'});const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.accept());
 await page.route('**/*',r=>r.request().url().startsWith('http://127.0.0.1:5198')?r.continue():r.abort());
 const label=name=>page.getByLabel(name,{exact:true});const button=name=>page.getByRole('button',{name,exact:true});const tab=name=>page.getByRole('tab',{name,exact:true});
 const field=(worker,name)=>label(`${worker} ${name}`);const click=name=>button(name).click();
 const value=async(worker,name,want)=>{await page.waitForFunction(({worker,name,want})=>document.querySelector(`[aria-label="${worker} ${name}"]`)?.value===want,{worker,name,want},{timeout:6000});};
 const saved=async()=>{await page.waitForFunction(()=>!document.body.textContent.includes('儲存中…'));};
 const fresh=async()=>{if(page.url()!=='about:blank')await page.evaluate(()=>sessionStorage.clear());await page.goto('http://127.0.0.1:5198/tests/fax/');await field('阮文安','收件編號').waitFor();};
 const complete=async(worker,receipt,foreign)=>{await field(worker,'收件編號').fill(receipt);await field(worker,'外字五碼').fill(foreign);await field(worker,'外字五碼').press('Tab');};
 const countCalls=async(name)=>page.evaluate(name=>window.calls.filter(c=>c.name===name).length,name);
 try{
  await fresh();await label('預設領件日').fill('2026-12-03');
  await value('阮文安','領件日','2026-12-03');await click('阮文安 更多');await value('阮文安','收費日期','2026-07-14');await value('黎文雄','收據序號','005');await click('黎文雄 更多');await value('黎文雄','經手人後四碼','1234');assert.equal(await field('黎文雄','舊卡').isChecked(),true);
  await field('阮文安','收件編號').fill('1151203001');await field('阮文安','外字五碼').fill('1234');await field('阮文安','外字五碼').press('Tab');await saved();await value('阮文安','收據序號','');
  await field('阮文安','外字五碼').fill('12345');await field('阮文安','外字五碼').press('Tab');await value('阮文安','收據序號','003');
  await complete('陳氏美','1151203002','67890');await value('陳氏美','收據序號','004');await saved();
  assert.equal(await countCalls('addFaxPickupPlan'),0);assert.equal(await countCalls('markCasePickedUp'),0);
  console.log('PASS stored fields retained, five-character trigger, daily case count, completion order and no automatic stage change');
  await field('阮文安','收據序號').fill('25');await field('阮文安','收據序號').press('Tab');await value('阮文安','收據序號','025');await saved();
  await page.locator('#faxPickupSearch').fill('67890');await page.waitForFunction(()=>!document.querySelector('[aria-label="阮文安 收件編號"]'));await value('陳氏美','收據序號','004');await click('清除');await value('阮文安','收據序號','025');
  await page.reload();await value('阮文安','收據序號','025');await value('陳氏美','收據序號','004');await click('黎文雄 更多');
  await label('預設領件日').fill('2026-12-10');await value('阮文安','領件日','2026-12-03');await value('黃文海','領件日','2026-12-10');await complete('黃文海','1151210001','54321');await value('黃文海','收據序號','001');
  await field('黃文海','領件日').fill('2026-12-17');await field('黃文海','領件日').press('Tab');await saved();await value('黃文海','收據序號','001');
  await field('黃文海','領件日').fill('2026-12-03');await field('黃文海','領件日').press('Tab');await saved();await value('黃文海','收據序號','006');
  console.log('PASS manual override, search stability, reload persistence and pickup-date scoping with new-day reassignment');
  await page.evaluate(()=>window.failSave=true);await field('陳氏美','張數').fill('2');await field('陳氏美','張數').press('Tab');await button('未儲存 · 重試').waitFor();assert.ok(await page.getByRole('alert').count());await page.evaluate(()=>window.failSave=false);await click('未儲存 · 重試');await saved();
  await field('陳氏美','張數').fill('0');await field('陳氏美','張數').press('Tab');await button('未儲存 · 重試').waitFor();await field('陳氏美','張數').fill('3');await field('陳氏美','張數').press('Tab');await saved();assert.equal(await page.evaluate(()=>window.fixture.cases.find(c=>c.id==='c1').copy_count),3);
  await page.evaluate(()=>window.holdSave=true);await field('范文德','收件編號').fill('115999');await field('范文德','收件編號').press('Tab');await page.waitForFunction(()=>typeof window.releaseSave==='function');await field('范文德','收件編號').fill('115999-NEW');await page.evaluate(()=>{window.holdSave=false;window.releaseSave();});await saved();assert.equal(await page.evaluate(()=>window.fixture.cases.find(c=>c.id==='c4').receipt_no),'115999-NEW');
  console.log('PASS failed-save retry, invalid quantity block, and late-response protection');
  await page.screenshot({path:'/tmp/arc-fax-desktop.png',fullPage:true});await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:'/tmp/arc-fax-mobile.png',fullPage:true});await page.setViewportSize({width:1700,height:1050});
  await page.locator('#faxPickupSearch').fill('阮文安');await button('將已填妥 1 筆加入預計').waitFor();await page.evaluate(()=>window.holdAdd=true);await click('將已填妥 1 筆加入預計');await page.waitForFunction(()=>typeof window.releaseAdd==='function');assert.equal(await countCalls('addFaxPickupPlan'),1);assert.equal(await button('處理中…').isDisabled(),true);await page.evaluate(()=>{window.holdAdd=false;window.releaseAdd();});await tab('預計領件').waitFor();await page.waitForFunction(()=>document.querySelector('[role=tab][aria-selected=true]')?.textContent==='預計領件');
  assert.equal(await countCalls('addFaxPickupPlan'),1);assert.equal(await page.evaluate(()=>window.fixture.cases.find(c=>c.id==='c1').pickup_status),undefined);
  await click('一鍵勾選');await click('列印傳真領件單');await click('列印簽收單');await click('列印傳真+簽收');assert.equal(await page.evaluate(()=>window.prints.length),3);assert.ok(await page.evaluate(()=>window.prints[0].args[0].some(r=>r.caseRow.receipt_order===25)));
  console.log('PASS responsive layout, filtered batch action, click guard and all three print routes');
  await click('建立領件紀錄');await page.waitForFunction(()=>document.querySelector('[role=tab][aria-selected=true]')?.textContent==='領件紀錄');assert.equal(await countCalls('createPickupRecord'),1);await page.locator('.fax-history-day summary').click();await page.locator('.fax-history-order').first().waitFor();assert.ok(await page.getByText('當天 2 件 · 2 張',{exact:true}).count());assert.ok(await page.locator('.fax-history-order').filter({hasText:'025'}).count());await click('補印傳真領件單');await click('列印簽收單');assert.equal(await page.evaluate(()=>window.prints.length),5);
  await tab('待填資料').click();await page.locator('#faxPickupSearch').fill('陳氏美');await field('陳氏美','收件編號').waitFor();await click('陳氏美 更多');await click('單筆領件');await page.waitForFunction(()=>document.querySelector('[role=tab][aria-selected=true]')?.textContent==='領件紀錄');assert.equal(await countCalls('createPickupRecord'),2);
  await tab('待填資料').click();await page.locator('#faxPickupSearch').fill('范文德');await field('范文德','收件編號').waitFor();await click('范文德 更多');await click('標記已領件');await click('確認已領件');await page.waitForFunction(()=>window.fixture.cases.find(c=>c.id==='c4').status==='completed');assert.equal(await countCalls('markCasePickedUp'),1);
  console.log('PASS record creation/reprints, single pickup and explicit picked-up confirmation');
  await fresh();await tab('預計領件').click();await label('領件日').fill('2026-12-03');await click('移除');await page.waitForFunction(()=>document.querySelector('[role=tab][aria-selected=true]')?.textContent==='待填資料');await value('預計工人','收件編號','');assert.equal(await countCalls('removeFaxPickupPlan'),1);
  await fresh();await label('預設領件日').fill('2026-12-03');await complete('阮文安','R1','12345');await value('阮文安','收據序號','003');await complete('陳氏美','R2','54321');await value('陳氏美','收據序號','004');await saved();await page.evaluate(()=>window.failAddId='c1');await click('將已填妥 3 筆加入預計');await button('將已填妥 1 筆加入預計').waitFor();assert.ok(await page.getByText('陳氏美：測試加入失敗',{exact:true}).count());await page.evaluate(()=>window.failAddId=null);await click('將已填妥 1 筆加入預計');await page.waitForFunction(()=>document.querySelector('[role=tab][aria-selected=true]')?.textContent==='預計領件');assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='addFaxPickupPlan'&&c.args[0].caseRow.id==='c0').length),1);
  console.log('PASS removal to pending entry and partial batch failure retry without resubmitting successes');
  // All dates are expandable, including entries older than the previous five-record cutoff.
  await fresh();await page.evaluate(async()=>{
   window.fixture.pickupRecords=Array.from({length:7},(_,i)=>({id:'old'+i,record_no:'OLD-'+i,pickup_date:`2026-11-${String(i+1).padStart(2,'0')}`,created_at:'2026-12-01',case_count:1}));
   window.fixture.pickupRecordItems=window.fixture.pickupRecords.map((r,i)=>({id:'old-item'+i,record_id:r.id,case_id:'c0',status:i===0?'not_received':'picked_up',snapshot:{employer_name:'歷史雇主',worker_name:'歷史工人',receipt_no:'HISTORY',foreign_no_last5:'01234',receipt_order:80+i,copy_count:2}}));
   // A second batch on the same day must contribute to that day's total.
   window.fixture.pickupRecords.push({id:'extra',record_no:'EXTRA',pickup_date:'2026-11-01',created_at:'2026-12-02',case_count:1});
   window.fixture.pickupRecordItems.push({id:'extra-item',record_id:'extra',case_id:'missing-case',status:'picked_up',snapshot:{worker_name:'已刪除案件',receipt_order:3,copy_count:3}});
   await window.reload();
  });await tab('領件紀錄').click();assert.equal(await page.locator('.fax-history-day').count(),7);
  await page.locator('.fax-history-day summary').last().click();await page.locator('.fax-history-order').first().waitFor();assert.ok(await page.getByText('當天 2 件 · 5 張',{exact:true}).count());
  assert.ok(await page.locator('.fax-history-order').filter({hasText:'080'}).isVisible());assert.ok(await page.locator('.fax-history-day[open] .fax-entry-status.incomplete').isVisible());
  assert.ok(await page.getByText('已刪除案件',{exact:true}).isVisible());
  await page.screenshot({path:'/tmp/arc-fax-records.png',fullPage:true});await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  console.log('PASS all historical dates expand, multiple batches aggregate, frozen sequences, missing cases and mobile records layout');
  assert.deepEqual(errors,[]);console.log('PASS no browser errors');
 }finally{await browser.close();await server.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
