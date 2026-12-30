// Synthetic cases only; real page and print renderer, with external requests blocked.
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
  const server = await createServer({ root, configFile: false, plugins: [{ name: 'isolate-api', enforce: 'pre',
    resolveId(s) { if (s.endsWith('/api/repository')) return '\0repo'; },
    load(id) { if (id === '\0repo') return names.map(name => `export const ${name}=(...args)=>window.mock('${name}',args);`).join('\n'); }
  }, react()], server: { host: '127.0.0.1', port: 5201, strictPort: true } });
  await server.listen();
  let browser;
  try {
    browser = await chromium.launch({ headless: true, executablePath: process.env.BROWSER_EXECUTABLE, args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--single-process'] });
    const page = await browser.newPage({ viewport: { width: 1700, height: 1050 }, locale: 'zh-TW' });
    const errors = []; page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.request().url().startsWith('http://127.0.0.1:5201') ? r.continue() : r.abort());
    const button = name => page.getByRole('button', { name, exact: true });
    const tab = name => page.getByRole('tab', { name, exact: true });
    const field = (name, label) => page.getByLabel(`${name} ${label}`, { exact: true });
    const filters = () => page.getByRole('group', { name: '送件行政篩選' });
    const count = name => page.evaluate(name => window.calls.filter(c => c.name === name).length, name);
    async function fresh() {
      if (page.url() !== 'about:blank') await page.evaluate(() => sessionStorage.clear());
      await page.goto('http://127.0.0.1:5201/tests/fax/');
      await field('阮文安', '收件編號').waitFor();
      await page.evaluate(async () => {
        const f = window.fixture;
        f.people = ['郭奕君', '魏宇均', '徐嘉陽', '蔡佩珊', '劉詩涵', '胡晏婷', '林莞', '蘇若儀', '奕君'].map((name, i) => ({ id: `p${i}`, name, display_name: name, is_enabled: true, show_as_handler: true }));
        f.people.push({ id: 'disabled', name: '停用行政', display_name: '停用行政', is_enabled: false, show_as_handler: true });
        const handlers = ['奕君', '郭奕君', '魏宇均', '宇均', '', '郭奕君'];
        for (let i = 0; i < f.cases.length; i++) Object.assign(f.cases[i], { handler_name: handlers[i], receipt_no: `TEST-${i}`, foreign_no_last5: '12345', receipt_order: i + 1, expected_pickup_date: '2026-12-03', group_no: 'SHARED', copy_count: i === 1 ? 2 : 1 });
        f.cases.push({ ...f.cases[0], id: 'deleted', worker_name: '已刪除工人', deleted_at: '2026-12-01' });
        f.cases.push({ ...f.cases[0], id: 'completed', worker_name: '已領工人', status: 'completed' });
        f.cases.push({ ...f.cases[0], id: 'former', employer_name: '前任公司', worker_name: '前任工人', handler_name: '前任行政', receipt_order: 9 });
        for (const [id, worker_name, handler_name, date] of [['planned-wei', '魏預計工人', '宇均', '2026-12-03'], ['later', '其他日期工人', '郭奕君', '2026-12-10'], ['deleted-plan', '刪除預計工人', '郭奕君', '2026-12-03']]) {
          f.cases.push({ ...f.cases[5], id, worker_name, handler_name, expected_pickup_date: date, deleted_at: id === 'deleted-plan' ? '2026-12-01' : null });
          f.faxPickupItems.push({ ...f.faxPickupItems[0], id: 'plan-' + id, case_id: id, expected_pickup_date: date });
        }
        window.printHtml = [];
        window.open = () => ({ document: { open() {}, write(html) { window.printHtml.push(html); }, close() {} }, focus() {}, print() {} });
        await window.reload();
      });
      await button('全部 6').waitFor();
    }
    await fresh();
    assert.equal(await filters().getByRole('button', { name: /^郭奕君 / }).count(), 1);
    for (const name of ['郭奕君 2', '魏宇均 2', '未指定 1', '前任行政 1']) assert.ok(await button(name).isVisible());
    assert.equal(await filters().getByRole('button', { name: /^停用行政 / }).count(), 0);
    await button('郭奕君 2').click();
    assert.equal(await button('郭奕君 2').getAttribute('aria-pressed'), 'true');
    assert.equal(await page.locator('.fax-entry-table .fax-case-row').count(), 2);
    assert.deepEqual(await page.locator('.fax-handler-cell').allTextContents(), ['郭奕君', '郭奕君']);
    await page.getByLabel('全選目前已填妥案件').check();
    assert.ok(await button('勾選領件（2 筆同一批）').isEnabled());
    await button('魏宇均 2').click(); assert.ok(await button('勾選領件（0 筆同一批）').isDisabled());
    await button('郭奕君 2').click(); assert.ok(await button('勾選領件（0 筆同一批）').isDisabled());
    await field('陳氏美', '張數').fill('3'); await button('魏宇均 2').click();
    await page.waitForFunction(() => window.fixture.cases[1].copy_count === 3);
    await button('郭奕君 2').click(); assert.equal(await field('陳氏美', '張數').inputValue(), '3');
    await page.locator('#faxPickupSearch').fill('群旭'); await button('全部 1').waitFor();
    assert.ok(await button('郭奕君 1').isVisible()); assert.equal(await page.locator('.fax-entry-table .fax-case-row').count(), 1);
    await button('魏宇均 0').click(); assert.ok(await page.getByText('目前沒有符合條件的待填案件').isVisible());
    await button('清除行政篩選').click(); assert.equal(await page.locator('.fax-entry-table .fax-case-row').count(), 1);
    await button('清除').click(); await button('全部 6').waitFor();
    await button('未指定 1').click(); assert.ok(await field('范文德', '收件編號').isVisible());
    console.log('PASS full-name aliases, counts, unassigned/former handlers, combined search, clear and draft preservation');

    await button('郭奕君 2').click(); await button('整團領件').click();
    const dialog = page.getByRole('dialog'); await dialog.locator('select').selectOption({ index: 1 });
    assert.equal(await dialog.getByRole('checkbox').count(), 2); assert.ok(!(await dialog.innerText()).includes('黎文雄'));
    await page.getByLabel('關閉', { exact: true }).click();
    await page.getByLabel('全選目前已填妥案件').check();
    await page.evaluate(() => window.holdCreate = true); await button('勾選領件（2 筆同一批）').click();
    await page.waitForFunction(() => typeof window.releaseCreate === 'function');
    assert.ok(await filters().getByRole('button', { name: /^魏宇均 / }).isDisabled());
    assert.deepEqual(await page.evaluate(() => window.calls.find(c => c.name === 'createPickupRecord').args[0].caseIds), ['c0', 'c1']);
    await page.evaluate(() => { window.holdCreate = false; window.releaseCreate(); });
    await page.waitForFunction(() => document.querySelector('[aria-selected=true]')?.textContent === '領件紀錄');
    assert.equal(await count('createPickupRecord'), 1); assert.equal(await page.evaluate(() => window.fixture.cases[2].status), 'pending_pickup');
    console.log('PASS group and ready batch pickup exclude other handlers and switching is locked while submitting');

    await fresh(); await button('郭奕君 2').click(); await button('將已填妥 2 筆加入預計').click();
    await page.waitForFunction(() => document.querySelector('[aria-selected=true]')?.textContent === '預計領件');
    assert.deepEqual(await page.evaluate(() => window.calls.filter(c => c.name === 'addFaxPickupPlan').map(c => c.args[0].caseRow.id)), ['c0', 'c1']);
    assert.ok(await button('郭奕君 3').isVisible()); assert.ok(await button('全部 4').isVisible());
    console.log('PASS add-filled-to-plan is scoped to the handler and counts refresh after moving cases');

    await fresh(); await tab('預計領件').click(); await page.getByLabel('領件日', { exact: true }).fill('2026-12-03');
    await button('全部 2').waitFor(); await button('郭奕君 1').click(); await button('一鍵勾選').click();
    await button('魏宇均 1').click(); assert.ok(await button('建立領件紀錄').isDisabled()); await button('一鍵勾選').click();
    await button('列印傳真領件單').click(); await button('列印簽收單').click(); await button('列印傳真+簽收').click();
    const prints = await page.evaluate(() => window.printHtml); assert.equal(prints.length, 3);
    for (const html of prints) { assert.ok(html.includes('魏預計工人')); assert.ok(!html.includes('<td>預計工人</td>') && !html.includes('其他日期工人') && !html.includes('刪除預計工人')); }
    await button('建立領件紀錄').click();
    await page.waitForFunction(() => document.querySelector('[aria-selected=true]')?.textContent === '領件紀錄');
    assert.deepEqual(await page.evaluate(() => window.calls.find(c => c.name === 'createPickupRecord').args[0].caseIds), ['planned-wei']);
    console.log('PASS planned date counts, selection reset, all three print routes and record creation exclude hidden/deleted cases');

    await fresh(); await tab('預計領件').click(); await page.getByLabel('領件日', { exact: true }).fill('2026-12-10');
    await button('郭奕君 1').click(); assert.ok(await page.getByText('其他日期工人', { exact: true }).isVisible());
    await tab('待填資料').click(); await button('郭奕君 2').waitFor();
    await page.screenshot({ path: '/tmp/arc-handler-filter-desktop.png', fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); assert.ok(await button('蘇若儀 0').isVisible());
    await page.screenshot({ path: '/tmp/arc-handler-filter-mobile.png', fullPage: true });
    await tab('預計領件').click(); assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []); console.log('PASS cross-tab date/handler state, desktop/mobile layouts and no browser errors');
  } finally { if (browser) await browser.close(); await server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
