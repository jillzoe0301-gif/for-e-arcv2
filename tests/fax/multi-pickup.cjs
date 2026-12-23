// Real page and print renderer, synthetic data only; all external requests are blocked.
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  const { createServer } = await import('vite');
  const react = (await import('@vitejs/plugin-react')).default;
  const root = path.resolve(__dirname, '../..');
  const repo = fs.readFileSync(path.join(root, 'src/api/repository.ts'), 'utf8');
  const names = [...repo.matchAll(/export (?:async )?function (\w+)|export const (\w+)/g)].map(m => m[1] || m[2]);
  const server = await createServer({ root, configFile: false, plugins: [{ name: 'isolate-repository', enforce: 'pre',
    resolveId(s) { if (s.endsWith('/api/repository')) return '\0repo'; },
    load(id) { if (id === '\0repo') return names.map(name => `export const ${name}=(...args)=>window.mock('${name}',args);`).join('\n'); }
  }, react()], server: { host: '127.0.0.1', port: 5199, strictPort: true } });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE, args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--single-process'] });
    const page = await browser.newPage({ viewport: { width: 1700, height: 1050 }, locale: 'zh-TW' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.request().url().startsWith('http://127.0.0.1:5199') ? r.continue() : r.abort());
    const field = (name, label) => page.getByLabel(`${name} ${label}`, { exact: true });
    const button = name => page.getByRole('button', { name, exact: true });
    const tab = name => page.getByRole('tab', { name, exact: true });
    const count = name => page.evaluate(name => window.calls.filter(c => c.name === name).length, name);
    const saved = () => page.waitForFunction(() => !document.body.textContent.includes('儲存中…'));
    async function fresh() {
      if (page.url() !== 'about:blank') await page.evaluate(() => sessionStorage.clear());
      await page.goto('http://127.0.0.1:5199/tests/fax/');
      await field('阮文安', '收件編號').waitFor();
      await page.getByLabel('預設領件日', { exact: true }).fill('2026-12-03');
      await page.evaluate(() => {
        window.printHtml = []; window.printCalls = 0;
        window.open = () => ({ document: { open() {}, write(html) { window.printHtml.push(html); }, close() {} }, focus() {}, print() { window.printCalls++; } });
      });
    }
    async function complete(name, number) {
      await field(name, '收件編號').fill(number);
      await field(name, '外字五碼').fill('12345');
      await field(name, '外字五碼').press('Tab');
      await field(name, '選取領件').waitFor();
      await page.waitForFunction(name => !document.querySelector(`[aria-label="${name} 選取領件"]`).disabled, name);
      await saved();
    }
    await fresh();
    assert.equal(await field('阮文安', '選取領件').isDisabled(), true);
    await complete('阮文安', 'R1'); await complete('陳氏美', 'R2');
    await field('陳氏美', '張數').fill('2'); await field('陳氏美', '張數').press('Tab'); await saved();
    await field('阮文安', '選取領件').check(); await field('陳氏美', '選取領件').check();
    assert.ok(await page.getByText('已選 2 件 · 3 張', { exact: true }).isVisible());
    await field('陳氏美', '領件日').fill('2026-12-10'); await field('陳氏美', '領件日').press('Tab'); await saved();
    assert.equal(await button('勾選領件（2 筆同一批）').isDisabled(), true);
    assert.equal(await count('createPickupRecord'), 0);
    await field('陳氏美', '領件日').fill('2026-12-03'); await field('陳氏美', '領件日').press('Tab'); await saved();
    await page.evaluate(() => window.holdCreate = true);
    await button('勾選領件（2 筆同一批）').click();
    await page.waitForFunction(() => typeof window.releaseCreate === 'function');
    assert.equal(await count('createPickupRecord'), 1);
    assert.ok(await button('勾選領件（2 筆同一批）').isDisabled());
    await button('勾選領件（2 筆同一批）').evaluate(node => node.click());
    assert.equal(await count('createPickupRecord'), 1);
    await page.evaluate(() => { window.holdCreate = false; window.releaseCreate(); });
    await page.waitForFunction(() => document.querySelector('[aria-selected=true]')?.textContent === '領件紀錄');
    const records = await page.evaluate(() => window.fixture.pickupRecords);
    assert.equal(records.length, 1); assert.equal(records[0].case_count, 2); assert.equal(records[0].total_copy_count, 3);
    assert.deepEqual(await page.evaluate(() => window.calls.find(c => c.name === 'createPickupRecord').args[0].caseIds), ['c0', 'c1']);
    assert.equal(await page.evaluate(() => window.fixture.cases[2].status), 'pending_pickup');
    console.log('PASS same-day multi-pickup creates one batch, preserves copy counts, excludes unchecked cases, rejects mixed dates and double clicks');

    await fresh(); await complete('阮文安', 'SEARCH'); await field('阮文安', '選取領件').check();
    await page.locator('#faxPickupSearch').fill('黎文雄');
    await button('勾選領件（0 筆同一批）').waitFor();
    await page.getByLabel('全選目前已填妥案件').check();
    await button('勾選領件（1 筆同一批）').click();
    await page.waitForFunction(() => document.querySelector('[aria-selected=true]')?.textContent === '領件紀錄');
    assert.deepEqual(await page.evaluate(() => window.calls.find(c => c.name === 'createPickupRecord').args[0].caseIds), ['c2']);
    console.log('PASS search clears old selections; select-all and pickup use only visible cases');

    await fresh(); await complete('阮文安', 'FAIL1'); await complete('陳氏美', 'FAIL2');
    await field('阮文安', '選取領件').check(); await field('陳氏美', '選取領件').check();
    await page.evaluate(() => window.failAddId = 'c1'); await button('勾選領件（2 筆同一批）').click();
    await page.getByText('領件操作未完成', { exact: true }).waitFor();
    assert.equal(await count('createPickupRecord'), 0);
    assert.equal(await page.evaluate(() => window.fixture.pickupRecords.length), 0);
    await tab('預計領件').click();
    assert.ok(await page.getByText('阮文安', { exact: true }).isVisible());
    assert.equal(await page.evaluate(() => window.fixture.cases[1].status), 'pending_pickup');
    console.log('PASS preparation failure creates no partial pickup batch and retains prepared cases for recovery');

    await fresh(); await complete('阮文安', 'FAIL-CREATE'); await field('阮文安', '選取領件').check();
    await page.evaluate(() => window.failCreate = true); await button('勾選領件（1 筆同一批）').click();
    await page.getByText('領件操作未完成', { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.fixture.pickupRecords.length), 0);
    await tab('預計領件').click(); assert.ok(await page.getByText('阮文安', { exact: true }).isVisible());
    await page.evaluate(() => window.setRole('finance')); await tab('待填資料').click();
    assert.equal(await page.getByLabel('多筆領件', { exact: true }).count(), 0);
    console.log('PASS record failure retains plans and new pickup controls respect permissions');

    await fresh();
    await page.evaluate(async () => {
      const record = (id, date, time) => ({ id, record_no: id, pickup_date: date, created_at: time, case_count: 1 });
      const item = (id, record_id, case_id, name, order, copies = 1) => ({ id, record_id, case_id, status: 'picked_up', snapshot: { employer_name: '歷史雇主', worker_name: name, handler_name: '魏宇均', application_item_id: 'item1', receipt_order: order, copy_count: copies } });
      window.fixture.pickupRecords = [record('A', '2026-12-24', '2026-12-23T01:00:00'), record('B', '2026-12-24', '2026-12-23T02:00:00'), record('C', '2026-12-24', '2026-12-23T03:00:00'), record('OTHER-DAY', '2026-12-25', '2026-12-23T04:00:00')];
      window.fixture.pickupRecordItems = [item('a', 'A', 'c0', '舊快照', 23, 4), item('b', 'B', 'missing-case', '快照保留', 24, 2), item('c', 'C', 'c0', '最新快照', 22), item('d', 'OTHER-DAY', 'c1', '其他日期', 1)];
      await window.reload();
    });
    await tab('領件紀錄').click();
    await page.getByLabel('2026-12-24 領件明細', { exact: true }).click();
    assert.ok(await page.getByText('當天 2 件 · 3 張', { exact: true }).isVisible());
    await page.getByLabel('選取批次 A').check(); await page.getByLabel('選取批次 B').check();
    await button('合併列印簽收單（2 批）').click();
    let html = await page.evaluate(() => window.printHtml.at(-1));
    assert.ok(html.includes('舊快照') && html.includes('快照保留'));
    assert.ok(!html.includes('最新快照') && !html.includes('其他日期'));
    assert.ok(html.includes('本承辦總張數：6 張'));
    assert.equal(await page.evaluate(() => window.printCalls), 1);
    await page.getByLabel('2026-12-24 全選當天批次').check();
    await button('合併列印簽收單（3 批）').click();
    html = await page.evaluate(() => window.printHtml.at(-1));
    assert.ok(html.includes('最新快照') && html.includes('快照保留') && !html.includes('舊快照'));
    assert.ok(html.indexOf('最新快照') < html.indexOf('快照保留'));
    assert.equal((html.match(/<section class="handler-section">/g) || []).length, 1);
    assert.ok(html.includes('本承辦總張數：3 張') && html.includes('領件簽收單｜2026-12-24'));
    await page.getByLabel('2026-12-25 領件明細', { exact: true }).click();
    await page.getByLabel('2026-12-25 全選當天批次').check();
    await button('合併列印簽收單（1 批）').click();
    html = await page.evaluate(() => window.printHtml.at(-1));
    assert.ok(html.includes('其他日期') && !html.includes('快照保留'));
    await page.getByLabel('2026-12-24 全選當天批次').uncheck();
    assert.ok(await button('合併列印簽收單（0 批）').isDisabled());
    await page.screenshot({ path: '/tmp/arc-multi-history.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await tab('待填資料').click();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: '/tmp/arc-multi-mobile.png', fullPage: true });
    console.log('PASS selected same-day batches use one print dialog, preserve snapshots, deduplicate and sort cases, total copies correctly, isolate dates, and fit mobile');
    assert.deepEqual(errors, []);
  } finally { if (browser) await browser.close(); await server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
