const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
(async()=>{
const {createServer}=await import('vite'),react=(await import('@vitejs/plugin-react')).default;
const root=path.resolve(__dirname,'../..');const repo=fs.readFileSync(path.join(root,'src/api/repository.ts'),'utf8');
const names=[...repo.matchAll(/export (?:async )?function (\w+)|export const (\w+)/g)].map(m=>m[1]||m[2]);
const server=await createServer({root,configFile:false,plugins:[{name:'mock-api',enforce:'pre',resolveId(s){if(s.endsWith('/api/repository'))return '\0repo';},load(id){if(id==='\0repo')return names.map(n=>`export const ${n}=(...args)=>window.mock('${n}',args);`).join('\n');}},react()],server:{host:'127.0.0.1',port:5210,strictPort:true}});
await server.listen();let browser;
try{browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--no-zygote','--single-process']});
const context=await browser.newContext({viewport:{width:1500,height:1000}}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto('http://127.0.0.1:5210/tests/receipts/');await page.getByRole('button',{name:'上傳收據 PDF',exact:true}).waitFor();
// Account buttons remain explicit and independent for each broker. Details do not select/debit.
await page.evaluate(async()=>{
 const f=window.fixture;
 Object.assign(f.accounts[0],{bank_name:'中國信託',bank_code:'822',account_last5:'00123'});
 f.accounts.push({...f.accounts[0],id:'account2',bank_name:'玉山銀行',bank_code:'808',account_no:'000456',account_last5:'00456',current_balance:2715}, {...f.accounts[0],id:'account3',bank_name:'聯邦銀行',bank_code:'803',account_no:'000789',account_last5:'00789',current_balance:-11500});
 f.brokers.push({id:'b2',name:'乾坤',is_enabled:true});f.accounts.push({...f.accounts[0],id:'other-account',broker_id:'b2'});
 f.cases.push({...f.cases[0],id:'other-case',worker_name:'他區工人',group_no:'OTHER',case_no:'OTHER',broker_id:'b2'});
 await window.reload();
});
const bankGroup=page.getByRole('group',{name:'灃康 扣款帳號',exact:true});
assert.equal(await bankGroup.locator('[aria-pressed=true]').count(),0);
await bankGroup.getByRole('button',{name:/完整帳號$/}).first().click();
await page.getByRole('dialog').waitFor();assert.equal(await bankGroup.locator('[aria-pressed=true]').count(),0);
assert.ok(await page.getByRole('dialog').getByText('000123',{exact:true}).isVisible());await page.getByLabel('關閉',{exact:true}).click();
await bankGroup.locator('.broker-bank-select').nth(1).click();
const otherGroup=page.getByRole('group',{name:'乾坤 扣款帳號',exact:true});assert.equal(await otherGroup.locator('[aria-pressed=true]').count(),0);
await otherGroup.locator('.broker-bank-select').click();await bankGroup.locator('.broker-bank-select').first().click();
assert.equal(await bankGroup.locator('[aria-pressed=true]').count(),1);assert.equal(await otherGroup.locator('[aria-pressed=true]').count(),1);
await page.getByLabel('繳費操作說明').click();assert.ok(await page.getByText('各仲介獨立選擇帳號與勾選案件。點銀行按鈕選定扣款帳號，點 ⓘ 查看及複製完整帳號。').isVisible());await page.getByLabel('繳費操作說明').click();
const tableTop=await page.locator('.broker-payment-table-wrap').first().evaluate(el=>el.getBoundingClientRect().top);
assert.ok(tableTop<370,`Payment table starts too low: ${tableTop}`);
await page.screenshot({path:'/tmp/arc-compact-payment.png',fullPage:true});
await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));await page.screenshot({path:'/tmp/arc-compact-payment-mobile.png',fullPage:true});await page.setViewportSize({width:1500,height:1000});
console.log('PASS compact payment layout, independent manual bank buttons, full account details, collapsed help and mobile');

// Use genuine PDF.js-generated documents with a controlled NIA-style layout, including native Chinese text.
const p=await context.newPage();await p.setContent(`<style>@page{size:A4;margin:0}body{margin:0;font-family:Arial}.sheet{width:595pt;height:842pt;position:relative;page-break-after:always}.t{position:absolute}</style>`+
[['115401674938','115541741620','115541741620','1000','1001','1','甲工人'],['115401674939','115541741640','115541741640','9999','1002','1','乙工人'],['115401674940','115541741650','115541741660','3000','1003','2','多人']].map(a=>`<div class=sheet><div class=t style="left:200pt;top:50pt">自行收納款項電子收據</div><div class=t style="left:25pt;top:90pt">日期：115年11月19日</div><div class=t style="left:430pt;top:90pt">外字第 ${a[0]}號</div><div class=t style="left:40pt;top:180pt">${a[1]}</div><div class=t style="left:40pt;top:195pt">${a[2]}</div><div class=t style="left:290pt;top:185pt">${a[3]}</div><div class=t style="left:470pt;top:200pt">團號:${a[4]}等${a[5]}人 ${a[6]}</div></div>`).join(''));
const pdf=await p.pdf({preferCSSPageSize:true,printBackground:true});await p.close();
await page.getByLabel('上傳收據 PDF 檔案').setInputFiles({name:'test-receipts.pdf',mimeType:'application/pdf',buffer:pdf});
await page.getByText(/共 3 頁，辨識 3 張收據/).waitFor({timeout:60000});
assert.equal(await page.locator('.receipt-review-card').count(),3);assert.ok(await page.getByText('金額不符，請先修正案件金額或收據辨識值',{exact:true}).isVisible());
assert.equal(await page.evaluate(()=>window.calls.length),0);
await page.getByRole('button',{name:'勾選核對相符',exact:true}).click();assert.ok(await page.getByRole('button',{name:'確認帶入 1 筆',exact:true}).isEnabled());
// Confirm editable correction, exact five digits, multi-person matching, duplicate protection and immutability.
const result=await page.evaluate(async()=>{const m=await import('/src/utils/receiptImport.ts');const cases=window.fixture.cases;const r={key:'x',source:'x',page:1,externalNo:'115401674950',receiptStart:'115541741650',receiptEnd:'115541741660',amount:'3000',paymentDate:'2026-11-19',groupNo:'1002',people:'2',text:'乙工人',method:'text',reviewed:true,assignments:[{caseId:'c2',receiptNo:'115541741650'},{caseId:'c3',receiptNo:'115541741660'}]};return{multi:m.receiptProblem(r,cases,cases),suggest:m.suggestReceiptCases(r,cases),bad:m.receiptProblem({...r,assignments:[{caseId:'c2',receiptNo:'115541741650'}]},cases,cases),before:JSON.stringify(cases),duplicate:m.receiptProblem(r,cases,[...cases,{receipt_import:{external_no:r.externalNo}}]),ocr:m.receiptProblem({...r,method:'ocr',reviewed:false},cases,cases)};});
assert.equal(result.multi,'');assert.deepEqual(result.suggest,[]);assert.ok(result.bad);assert.match(result.duplicate,/已帶入/);assert.match(result.ocr,/掃描/);
await page.screenshot({path:'/tmp/arc-receipt-review.png',fullPage:true});
await page.getByRole('button',{name:'確認帶入 1 筆',exact:true}).click();await page.getByText(/已帶入 1 筆。/).waitFor();
const calls=await page.evaluate(()=>window.calls);assert.equal(calls.filter(c=>c.name==='importReceiptDrafts').length,1);assert.equal(calls.filter(c=>c.name==='createPaymentBatch').length,0);assert.equal(calls[0].args[0][0].externalNo,'115401674938');assert.equal(calls[0].args[0][0].assignments[0].receiptNo,'115541741620');
await page.getByRole('button',{name:'關閉',exact:true}).click();
const acct=bankGroup.locator('.broker-bank-select').first();assert.equal(await bankGroup.locator('[aria-pressed=true]').count(),0);
assert.ok(await page.getByRole('button',{name:'灃康 繳費扣款',exact:true}).isDisabled());assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.name==='createPaymentBatch').length),0);
await acct.click();await page.getByRole('button',{name:'灃康 繳費扣款',exact:true}).click();await page.waitForFunction(()=>window.calls.some(c=>c.name==='createPaymentBatch'));
await page.getByRole('button',{name:'測試切換傳真',exact:true}).click();await page.getByLabel('甲工人 收件編號',{exact:true}).waitFor();await page.waitForFunction(()=>window.calls.some(c=>c.name==='saveFaxPickupDraft'));assert.equal(await page.getByLabel('甲工人 收件編號',{exact:true}).inputValue(),'115541741620');assert.equal(await page.getByLabel('甲工人 外字五碼',{exact:true}).inputValue(),'74938');
await page.setViewportSize({width:390,height:844});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));assert.deepEqual(errors,[]);
console.log('PASS real PDF extraction, no writes before confirmation, exact external/payer numbers, amounts, multi-person mapping guards, duplicate/OCR review, manual account, payment-to-fax persistence and mobile');
if(process.env.RECEIPT_SAMPLE){
 await page.setViewportSize({width:1600,height:1000});await page.getByLabel('上傳收據 PDF 檔案').setInputFiles(process.env.RECEIPT_SAMPLE);
 await page.getByText(/共 13 頁，辨識 11 張收據/).waitFor({timeout:240000});assert.equal(await page.locator('.receipt-review-card').count(),11);
 const vals=await page.locator('.receipt-edit-fields input').evaluateAll(nodes=>nodes.map(n=>n.value));assert.ok(vals.includes('115401674938'));assert.ok(vals.includes('115541741620'));assert.ok(vals.includes('3000'));
 assert.deepEqual(errors,[]);assert.ok(await page.getByText(/交易頁金額 17,000 元 ／ 收據合計 17,000 元/).isVisible());console.log('PASS uploaded 13-page package: 11 receipts, OCR image-list page handled, correct native amounts and numbers, no production writes');
}
if(process.env.RECEIPT_SCAN){
 if(await page.getByRole('button',{name:'關閉',exact:true}).count())await page.getByRole('button',{name:'關閉',exact:true}).click();
 await page.getByLabel('上傳收據 PDF 檔案').setInputFiles(process.env.RECEIPT_SCAN);
 const count=Number(process.env.RECEIPT_SCAN_PAGES||1);
 await page.getByText(new RegExp(`共 ${count} 頁，辨識 ${count} 張收據`)).waitFor({timeout:240000});
 for(let n=1;n<=count;n++){
  await page.locator('.receipt-review-card summary').nth(n-1).click();
  assert.equal(await page.getByLabel(`第 ${n} 頁完整外字號碼`).inputValue(),'115401674938');
  assert.equal(await page.getByLabel(`第 ${n} 頁收件起號`).inputValue(),'115541741620');
  assert.equal(await page.getByLabel(`第 ${n} 頁收據總金額`).inputValue(),'1000');
  assert.equal(await page.getByLabel(`第 ${n} 頁收費日期`).inputValue(),'');
  await page.getByLabel(`第 ${n} 頁收費日期`).fill('2026-11-19');
 }
 assert.equal(await page.getByText('已對照原收據，確認日期、編號、金額與人數').count(),count);
 assert.deepEqual(errors,[]);console.log(`PASS ${count} consecutive scanned PDF pages: local Chinese OCR, exact external number, payer number and amount; uncertain dates left blank for manual completion`);
}
}finally{await browser?.close();await server.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
