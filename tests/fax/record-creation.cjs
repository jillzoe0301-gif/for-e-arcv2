// Exercise the actual repository function with an in-memory Supabase transport.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { stripTypeScriptTypes } = require('node:module');
const source = fs.readFileSync(path.resolve(__dirname, '../../src/api/repository.ts'), 'utf8');
const js = stripTypeScriptTypes(source).replace(/^import[\s\S]*?;$/gm, '').replace(/^export /gm, '');
let plans, calls;
const supabase = {
  from(table) {
    const call = { table, operation: 'select' };
    const chain = {
      select() { return chain; },
      insert(value) { call.operation = 'insert'; call.value = value; return chain; },
      update(value) { call.operation = 'update'; call.value = value; return chain; },
      in(key, values) { call[key] = values; return chain; },
      eq(key, value) { call[key] = value; return chain; },
      is(key, value) { call[key] = value; return chain; },
      single() { return chain; },
      then(resolve, reject) {
        calls.push(call);
        const data = table === 'fax_pickup_items' && call.operation === 'select' ? plans : table === 'pickup_records' ? { id: 'record-1', ...call.value } : null;
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      }
    };
    return chain;
  },
  async rpc(name) { calls.push({ rpc: name }); return { data: 'P20261224-01', error: null }; }
};
const context = { supabase, console };
vm.runInNewContext(js, context);
const create = context.createPickupRecord;
const plan = (case_id, copy_count = 1, expected_pickup_date = '2026-12-24') => ({ id: 'plan-' + case_id, case_id, copy_count, expected_pickup_date, status: 'pending' });
const params = { caseIds: ['a', 'b'], pickupDate: '2026-12-24', actor: { id: 'tester', display_name: '測試' }, data: { cases: [], faxPickupItems: [plan('a')] } };
(async () => {
  plans = [plan('a'), plan('b', 2)]; calls = [];
  const record = await create(params);
  assert.equal(record.case_count, 2); assert.equal(record.total_copy_count, 3);
  assert.equal(calls.filter(c => c.table === 'pickup_records' && c.operation === 'insert').length, 1);
  assert.equal(calls.find(c => c.table === 'pickup_record_items').value.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.find(c => c.table === 'arc_cases').id)), ['a', 'b']);
  assert.equal(calls[0].table, 'fax_pickup_items'); assert.equal(calls[0].status, 'pending'); assert.equal(calls[0].deleted_at, null);
  console.log('PASS fresh plans include every selected case despite stale client data; one record, correct counts and updates');
  for (const [invalid, message] of [
    [[plan('a')], /部分案件/],
    [[plan('a'), plan('a')], /部分案件/],
    [[plan('a'), plan('b', 1, '2026-12-25')], /相同領件日/],
    [[plan('a'), plan('b', 0)], /張數格式/]
  ]) {
    plans = invalid; calls = [];
    await assert.rejects(() => create(params), message);
    assert.equal(calls.filter(c => c.rpc || c.operation !== 'select').length, 0);
  }
  console.log('PASS missing, duplicate, mismatched-date and invalid-count plans fail before any batch writes');
  plans = [plan('a'), plan('b')]; calls = [];
  await create({ ...params, caseIds: ['a', 'a', 'b'] });
  assert.equal(calls.find(c => c.table === 'pickup_records').value.case_count, 2);
  console.log('PASS duplicate input IDs cannot inflate counts');
})().catch(error => { console.error(error); process.exitCode = 1; });
