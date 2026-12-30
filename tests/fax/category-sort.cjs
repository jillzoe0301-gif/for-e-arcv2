// Render the real page/print HTML; all cases and API calls are isolated test data.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  const { createServer } = await import('vite');
  const react = (await import('@vitejs/plugin-react')).default;
  const root = path.resolve(__dirname, '../..');
  const source = fs.readFileSync(path.join(root, 'src/api/repository.ts'), 'utf8');
  const names = [...source.matchAll(/export (?:async )?function (\w+)|export const (\w+)/g)].map(m => m[1] || m[2]);
  const server = await createServer({ root, configFile: false, plugins: [{ name: 'isolate-repository', enforce: 'pre',
    resolveId(s) { if (s.endsWith('/api/repository')) return '\0repo'; },
    load(id) { if (id === '\0repo') return names.map(name => `export const ${name}=(...args)=>window.mock('${name}',args);`).join('\n'); }
  }, react()], server: { host: '127.0.0.1', port: 5202, strictPort: true } });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE, args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--single-process'] });
    const context = await browser.newContext({ viewport: { width: 1700, height: 1100 }, locale: 'zh-TW' });
    const page = await context.newPage();
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.request().url().startsWith('http://127.0.0.1:5202') ? r.continue() : r.abort());
    const button = name => page.getByRole('button', { name, exact: true });
    const tab = name => page.getByRole('tab', { name, exact: true });
    await page.goto('http://127.0.0.1:5202/tests/fax/');
    await page.getByLabel('阮文安 收件編號', { exact: true }).waitFor();
    await page.evaluate(async () => {
      const f = window.fixture, base = f.cases[0];
      f.applicationItems = [['g', '續聘展延'], ['m', '中階居留證'], ['b', '雙語居留證']].map(([id, name]) => ({ id, name, requires_ic_card: true }));
      const specs = [
        ['b', '雙語最早', '2026-10-01', '1', '00001', 1, 27, '郭奕君'],
        ['m', '中階較晚', '2026-12-01', '2', '00002', 2, 8, '魏宇均'],
        ['g', '一般外字十', '2026-12-02', '100', '00010', 1, 50, '郭奕君'],
        ['g', '一般較早', '2026-12-01', '20', '00020', 1, 81, '郭奕君'],
        ['m', '中階較早', '2026-11-01', '3', '00003', 1, 9, '奕君'],
        ['g', '一般編號十', '2026-12-02', '10', '00000', 1, 77, '魏宇均'],
        ['g', '一般外字二', '2026-12-02', '100', '00002', 2, 40, '郭奕君'],
        ['missing-item', '未設定項目', null, '999', '00999', 1, 60, '郭奕君']
      ];
      f.cases = specs.map(([application_item_id, worker_name, payment_date, receipt_no, foreign_no_last5, copy_count, receipt_order, handler_name], i) => ({ ...base, id: `c${i}`, case_no: `TEST${i}`, application_item_id, worker_name, payment_date, application_date: '2026-12-03', receipt_no, foreign_no_last5, copy_count, receipt_order, handler_name, expected_pickup_date: '2026-12-31', group_no: 'TEST', status: 'pending_pickup', pickup_status: null }));
      f.faxPickupItems = []; f.pickupRecords = []; f.pickupRecordItems = [];
      window.originalCases = JSON.stringify(f.cases);
      window.printHtml = [];
      window.open = () => ({ document: { open() {}, write(html) { window.printHtml.push(html); }, close() {} }, focus() {}, print() {} });
      await window.reload();
    });
    const expected = ['一般較早', '一般編號十', '一般外字二', '一般外字十', '未設定項目', '中階較早', '中階較晚', '雙語最早'];
    const categories = table => page.locator(`${table} tbody`).evaluateAll(nodes => nodes.map(node => node.dataset.faxCategory));
    assert.deepEqual(await categories('.fax-entry-table'), ['general', 'mid', 'bilingual']);
    assert.deepEqual(await page.locator('.fax-entry-table .fax-person strong').allTextContents(), expected);
    assert.deepEqual(await page.locator('.fax-entry-table .fax-category-row span').allTextContents(), ['5 件 · 6 張', '2 件 · 3 張', '1 件 · 1 張']);
    assert.equal(await page.evaluate(() => JSON.stringify(window.fixture.cases) === window.originalCases), true);
    assert.equal(await page.evaluate(() => window.calls.length), 0);
    const helper = await page.evaluate(async () => {
      const { faxCategory, groupFaxRows } = await import('/src/utils/faxCategories.ts');
      const frozen = Object.freeze([{ caseRow: Object.freeze({ id: '1', receipt_order: 51, copy_count: 1 }), appItem: { name: '雙語居留證' } }, { caseRow: Object.freeze({ id: '2', receipt_order: 6, copy_count: 2 }), appItem: { name: '中階居留證' } }]);
      const groups = groupFaxRows(frozen, row => row);
      return { categories: [faxCategory({ name: ' 中階　居留證 ' }), faxCategory({ name: '雙語居留證' }), faxCategory({ name: '中階說明費' }), faxCategory()], orders: groups.flatMap(g => g.rows.map(r => r.caseRow.receipt_order)) };
    });
    assert.deepEqual(helper, { categories: ['mid', 'bilingual', 'general', 'general'], orders: [6, 51] });
    await button('魏宇均 2').click();
    assert.deepEqual(await categories('.fax-entry-table'), ['general', 'mid']);
    assert.deepEqual(await page.locator('.fax-entry-table .fax-person strong').allTextContents(), ['一般編號十', '中階較晚']);
    await button('全部 8').click();
    await page.locator('#faxPickupSearch').fill('雙語最早');
    await button('全部 1').waitFor(); assert.deepEqual(await categories('.fax-entry-table'), ['bilingual']);
    await button('清除').click(); await button('全部 8').waitFor();
    assert.ok(await page.locator('.fax-entry-table').evaluate(el => el.getBoundingClientRect().top < 320));
    await page.screenshot({ path: '/tmp/arc-fax-category-ready.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.setViewportSize({ width: 1700, height: 1100 });
    console.log('PASS ready categories/date/numeric ordering, counts, aliases, empty groups, filters and immutable receipt orders');

    await page.evaluate(async () => {
      const f = window.fixture;
      f.cases.forEach(row => { row.pickup_status = 'pending'; });
      f.faxPickupItems = f.cases.map(row => ({ ...row, id: `p-${row.id}`, case_id: row.id, status: 'pending', fax_date: '2026-12-30' }));
      await window.reload();
    });
    await tab('預計領件').click(); await page.getByLabel('領件日', { exact: true }).fill('2026-12-31');
    assert.deepEqual(await categories('.fax-plan-table'), ['general', 'mid', 'bilingual']);
    assert.deepEqual(await page.locator('.fax-plan-table .fax-case-row').evaluateAll(rows => rows.map(row => row.cells[9].textContent)), expected);
    await button('一鍵勾選').click(); await button('列印傳真領件單').click(); await button('列印簽收單').click(); await button('列印傳真+簽收').click();
    const prints = await page.evaluate(() => window.printHtml.map(html => {
      const d = new DOMParser().parseFromString(html, 'text/html');
      return {
        fax: [...d.querySelectorAll('.fax-page-print .fax-case-row')].map(row => ({ name: row.cells[9].textContent, index: row.cells[0].textContent, order: row.cells[11].textContent })),
        categories: [...d.querySelectorAll('.fax-page-print tbody')].map(body => body.dataset.faxCategory),
        headings: [...d.querySelectorAll('.fax-page-print .fax-category-row th')].map(th => th.textContent),
        sign: [...d.querySelectorAll('.handler-section')].map(section => ({ handler: section.querySelector('h2').textContent, categories: [...section.querySelectorAll('tbody')].map(body => body.dataset.faxCategory), names: [...section.querySelectorAll('.fax-case-row')].map(row => row.cells[3].textContent), total: section.querySelector('.sign-row').textContent })),
        footer: d.querySelector('.footer')?.textContent
      };
    }));
    for (const print of [prints[0], prints[2]]) {
      assert.deepEqual(print.categories, ['general', 'mid', 'bilingual']); assert.deepEqual(print.fax.map(r => r.name), expected);
      assert.deepEqual(print.headings, ['藍領　5 件 · 6 張', '中階居留證　2 件 · 3 張', '雙語居留證　1 件 · 1 張']);
      assert.deepEqual(print.fax.map(r => r.index), ['1','2','3','4','5','6','7','8']);
      assert.deepEqual(print.fax.map(r => r.order), ['81','77','40','50','60','9','8','27']);
      assert.ok(print.footer.includes('總張數：10 張'));
    }
    for (const print of [prints[1], prints[2]]) {
      assert.equal(print.sign.length, 2);
      const guo = print.sign.find(s => s.handler === '承辦：郭奕君');
      const wei = print.sign.find(s => s.handler === '承辦：魏宇均');
      assert.deepEqual(guo.categories, ['general', 'mid', 'bilingual']); assert.deepEqual(guo.names, expected.filter(n => !['一般編號十','中階較晚'].includes(n))); assert.ok(guo.total.includes('7 張'));
      assert.deepEqual(wei.categories, ['general', 'mid']); assert.ok(wei.total.includes('3 張'));
    }
    // Keep a rendered print preview for inspection, without opening a real printer.
    const preview = await page.context().newPage(); await preview.setContent(await page.evaluate(() => window.printHtml[0]));
    await preview.screenshot({ path: '/tmp/arc-fax-category-print.png', fullPage: true }); await preview.close();
    await button('魏宇均 2').click(); assert.ok(await button('建立領件紀錄').isDisabled());
    await button('一鍵勾選').click(); await button('列印簽收單').click();
    const filtered = await page.evaluate(() => window.printHtml.at(-1)); assert.ok(filtered.includes('中階較晚') && !filtered.includes('雙語最早'));
    await page.screenshot({ path: '/tmp/arc-fax-category-planned.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 }); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.equal(await page.evaluate(() => window.calls.filter(c => c.name !== 'saveFaxPickupDraft').length), 0);
    assert.deepEqual(errors, []);
    console.log('PASS planned grouping, all print modes, per-handler signatures, global print indices, saved sequences, totals and filtered selection');
    // A mixed selection must create ONE record, with all categories preserved in its printout.
    await page.setViewportSize({width:1700,height:1100});await button('全部 8').click();
    for(const name of ['一般外字十','中階較晚','雙語最早'])await page.getByLabel(`${name} 選取預計領件`,{exact:true}).check();
    await button('建立領件紀錄').click();await tab('領件紀錄').waitFor();
    await page.waitForFunction(()=>window.fixture.pickupRecords.length===1);
    assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.name==='createPickupRecord').map(c=>c.args[0].caseIds.sort())),[['c0','c1','c2']]);
    assert.deepEqual(await page.evaluate(()=>({count:window.fixture.pickupRecords[0].case_count,copies:window.fixture.pickupRecords[0].total_copy_count,orders:window.fixture.cases.slice(0,3).map(c=>c.receipt_order)})),{count:3,copies:4,orders:[27,8,50]});
    await page.getByLabel('2026-12-31 領件明細',{exact:true}).click();await button('補印傳真領件單').click();
    const mixed=await page.evaluate(()=>{const d=new DOMParser().parseFromString(window.printHtml.at(-1),'text/html');return {headings:[...d.querySelectorAll('.fax-category-row th')].map(n=>n.textContent),names:[...d.querySelectorAll('.fax-case-row')].map(n=>n.cells[9].textContent),orders:[...d.querySelectorAll('.fax-case-row')].map(n=>n.cells[11].textContent)};});
    assert.deepEqual(mixed,{headings:['藍領　1 件 · 1 張','中階居留證　1 件 · 2 張','雙語居留證　1 件 · 1 張'],names:['一般外字十','中階較晚','雙語最早'],orders:['50','8','27']});
    // The ready-page action must also submit mixed categories together.
    await page.evaluate(async()=>{const f=window.fixture;f.cases.forEach(c=>{c.status='pending_pickup';c.pickup_status=null;});f.faxPickupItems=[];window.calls=[];await window.reload();});
    await tab('待填資料').click();
    for(const name of ['一般外字十','中階較晚','雙語最早'])await page.getByLabel(`${name} 選取領件`,{exact:true}).check();
    await button('勾選領件（3 筆同一批）').click();
    await page.waitForFunction(()=>window.fixture.pickupRecords.length===2);
    assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>c.name==='createPickupRecord').map(c=>c.args[0].caseIds.sort())),[['c0','c1','c2']]);
    assert.equal(await page.evaluate(()=>window.fixture.pickupRecords[1].total_copy_count),4);
    assert.deepEqual(errors,[]);
    console.log('PASS mixed blue-collar/mid-level/bilingual ready and planned pickup: one batch, correct totals, category print sections and preserved sequences');

  } finally { if (browser) await browser.close(); await server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
