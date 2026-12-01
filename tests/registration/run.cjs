// Run with Playwright and Chromium installed: node tests/registration/run.cjs
// All repository and Supabase modules are replaced before evaluation. No live data is written.
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
(async()=>{
 const {createServer}=await import('vite');
 const react=(await import('@vitejs/plugin-react')).default;
 const root=path.resolve(__dirname,'../..');
 const repo=fs.readFileSync(path.join(root,'src/api/repository.ts'),'utf8');
 const names=[...repo.matchAll(/export (?:async )?function (\w+)|export const (\w+)/g)].map(m=>m[1]||m[2]);
 const mock=names.map(name=>`export const ${name} = async (...args) => {
   if ('${name}' === 'createCases') { window.calls.push(args); if(window.hold) await new Promise(resolve=>window.release=resolve); return args[0]; }
   if ('${name}' === 'upsertSettingTable') { window.settingsCalls.push(args); window.fixture.applicationItems = window.fixture.applicationItems.map(item=>item.id === args[1].id ? args[1] : item); return args[1]; }
   return [];
 };`).join('\n');
 const server=await createServer({root,configFile:false,plugins:[{name:'test-isolation',enforce:'pre',resolveId(source){if(source.endsWith('/api/repository'))return '\0test-repository';if(source.endsWith('/lib/supabase'))return '\0test-supabase';},load(id){if(id==='\0test-repository')return mock;if(id==='\0test-supabase')return 'export const supabase = {}; export const hasSupabaseConfig = true;';}},react()],server:{host:'127.0.0.1',port:5197,strictPort:true}});
 await server.listen();
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_EXECUTABLE,args:['--no-sandbox','--disable-dev-shm-usage','--no-zygote','--single-process']}).catch(async(error)=>{await server.close();throw error;});
 const page=await browser.newPage({viewport:{width:1600,height:1000}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.route('**/*',route=>route.request().url().startsWith('http://127.0.0.1:5197')?route.continue():route.abort());
 const byLabel=name=>page.getByLabel(name,{exact:true});
 const click=name=>page.getByRole('button',{name,exact:true}).click();
 const value=async(name,want)=>{await page.waitForFunction(({name,want})=>document.querySelector(`[aria-label="${name}"]`)?.value===want,{name,want},{timeout:4000});assert.equal(await byLabel(name).inputValue(),want,name);};
 const calls=()=>page.evaluate(()=>window.calls);
 const fresh=async(query='')=>{await page.goto(`http://127.0.0.1:5197/tests/registration/${query}`);await byLabel('送件承辦').waitFor();};
 const fillSingle=async()=>{await byLabel('雇主').fill('測試雇主');await byLabel('工人').fill('TEST WORKER');await byLabel('團號').fill('TEST001');};
 const batch=async()=>{await fresh();await click('批次送件');};
 const row=(n,key)=>byLabel(`第 ${n} 列 ${key}`);
 const fillRow=async(n)=>{await row(n,'工人').fill(`WORKER ${n}`);await row(n,'團號').fill(`GROUP${n}`);};
 const paste=async(locator,text)=>locator.evaluate((element,text)=>{const data=new DataTransfer();data.setData('text',text);element.dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));},text);
 try {
  await fresh('?async');await value('送件承辦','魏宇均');await page.evaluate(()=>window.loadData());await value('申請項目','paper');await value('金額','1000');
  await byLabel('送件承辦').selectOption('蘇若儀');await fillSingle();await byLabel('申請項目').selectOption('card');await value('金額','2000');await byLabel('張數').fill('2');await click('送出登記');
  assert.equal((await calls())[0][0][0].handler_name,'蘇若儀');assert.equal((await calls())[0][0][0].copy_count,2);await value('送件承辦','魏宇均');await value('張數','1');
  console.log('PASS logged-in full name, async defaults, handler override, submission and reset');
  await fillSingle();await byLabel('申請項目').selectOption('renew');await value('金額','3000');
  for(const id of ['transfer','mid','bilingual']) {await byLabel('金額').fill('9999');await byLabel('申請項目').selectOption(id);await value('金額','');await click('送出登記');assert.equal((await calls()).length,1);}
  for(const invalid of ['-1','abc','9'.repeat(400)]){await byLabel('金額').fill(invalid);await click('送出登記');assert.equal((await calls()).length,1);}
  await byLabel('金額').fill('0');await byLabel('張數').fill('0');await click('送出登記');assert.equal((await calls()).length,1);
  await byLabel('張數').fill('1');await click('送出登記');assert.equal((await calls())[1][0][0].amount,0);
  await fillSingle();await byLabel('申請項目').selectOption('free');await value('金額','0');await click('現場申請');assert.equal((await calls())[2][3].forceStatus,'pending_pickup');assert.equal(await page.evaluate(()=>window.navigations),1);
  await fillSingle();await click('補登');assert.equal((await calls())[3][3].forceStatus,'archive_registered');
  console.log('PASS fixed/manual/zero amounts, invalid amounts, quantity, onsite and supplement routes');
  await batch();await byLabel('批次雇主名稱').fill('共用雇主');await byLabel('批次申請項目').selectOption('renew');await value('批次金額','3000');await click('套用全部');await value('第 5 列 金額','3000');
  await row(1,'張數').fill('3');await byLabel('批次申請項目').selectOption('transfer');await click('套用全部');await value('第 1 列 金額','');await value('第 1 列 張數','3');
  await fillRow(1);await click('批次送出');assert.equal((await calls()).length,0);await byLabel('批次金額').fill('4500');await click('套用全部');await row(1,'金額').fill('4700');
  await fillRow(2);await row(2,'仲介別').getByRole('button',{name:'乾坤',exact:true}).click();await byLabel('批次送件承辦').selectOption('蘇若儀');await click('批次送出');
  const submitted=(await calls())[0][0];assert.equal(submitted.length,2);assert.equal(submitted[0].amount,4700);assert.equal(submitted[0].copy_count,3);assert.equal(submitted[1].amount,4500);assert.equal(submitted[1].copy_count,1);assert.equal(submitted[1].broker_id,'broker1');assert.ok(submitted.every(r=>r.handler_name==='蘇若儀'));
  console.log('PASS batch apply, manual clearing, per-row amounts/quantity/brokers, global handler and unused-row skip');
  await byLabel('批次雇主名稱').fill('第二批');await byLabel('批次申請項目').selectOption('');await byLabel('批次金額').fill('0');await click('套用全部');await value('第 1 列 金額','0');await value('第 1 列 申請項目','paper');
  await click('＋ 增加 5 列');await value('第 10 列 張數','1');
  await paste(row(1,'仲介別'),'灃康\t雇主A\tWORKER A\t2026-12-01\t2026-12-01\tG001\t新入境展延（卡式）\t2000\t2\n乾坤\t雇主B\tWORKER B\t\t2026-12-01\tG002\t續聘展延\t3500\t1');
  await value('第 1 列 金額','2000');await value('第 2 列 金額','3500');await click('批次送出');assert.equal((await calls())[1][0].length,2);
  await paste(row(1,'仲介別'),'灃康\t雇主A\tWORKER A\t\t2026-12-01\tG003\t新入境展延（卡式）');await value('第 1 列 金額','2000');
  await paste(row(2,'仲介別'),'灃康\t雇主A\tWORKER A\t\t2026-12-01\tG003\t新入境展延（卡式）');await click('批次送出');assert.equal((await calls()).length,2);assert.ok((await page.locator('[role=alert]').allTextContents()).some(t=>t.includes('重複')));
  await click('清除全部');await row(1,'雇主').fill('不完整');await click('批次送出');assert.equal((await calls()).length,2);assert.ok(await page.locator('[role=alert]').count());
  console.log('PASS zero batch amount, Excel paste, item defaults on paste, duplicates and incomplete rows');
  await fresh();await fillSingle();await page.evaluate(()=>window.hold=true);await click('送出登記');await page.locator('form').evaluate(form=>{form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});assert.equal((await calls()).length,1);await page.evaluate(()=>{window.hold=false;window.release();});
  await page.waitForFunction(()=>!document.querySelector('fieldset').disabled);
  await page.screenshot({path:'/tmp/arc-registration-single.png',fullPage:true});await click('批次送件');await page.screenshot({path:'/tmp/arc-registration-batch.png',fullPage:true});
  await page.setViewportSize({width:390,height:844});await click('單筆案件登記');assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:'/tmp/arc-registration-mobile.png',fullPage:true});
  console.log('PASS duplicate-submit guard, desktop screenshots and mobile overflow');
  await page.setViewportSize({width:1600,height:1000});await page.evaluate(()=>window.show('settings'));await click('送件項目設定');assert.equal(await page.getByRole('button',{name:'公告事項',exact:true}).count(),0);
  const targetRow=page.getByRole('row').filter({has:page.getByText('承接展延',{exact:true})});assert.ok((await targetRow.innerText()).includes('手動輸入'));await targetRow.getByRole('button',{name:'修改',exact:true}).click();await click('儲存');assert.equal(await page.evaluate(()=>window.settingsCalls[0][1].default_amount),null);
  await targetRow.getByRole('button',{name:'修改',exact:true}).click();await page.getByLabel('手動輸入金額（不預帶金額）').uncheck();await page.getByLabel('預設金額',{exact:true}).fill('2200');await click('儲存');assert.equal(await page.evaluate(()=>window.settingsCalls[1][1].default_amount),2200);
  await page.evaluate(()=>window.show('dashboard'));await page.getByRole('heading',{name:'總覽',exact:true}).waitFor();assert.equal(await page.getByText('公告事項',{exact:true}).count(),0);assert.equal(await page.getByText('歷史公告不應出現').count(),0);
  await page.evaluate(()=>window.show('payment'));await page.getByRole('heading',{name:'居留證繳費',exact:true}).waitFor();assert.equal(await page.getByText('測試公告',{exact:true}).count(),0);
  assert.deepEqual(errors,[]);console.log('PASS settings manual/fixed roundtrip and announcement removal; no browser errors');
 } finally {await browser.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
