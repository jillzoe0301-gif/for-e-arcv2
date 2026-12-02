const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
(async () => {
 const db = new PGlite();
 try {
 await db.exec(`
 CREATE ROLE anon; CREATE ROLE authenticated;
 CREATE SCHEMA auth;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid',true),'')::uuid $$;
 CREATE TABLE profiles(id uuid PRIMARY KEY, display_name text, role text, is_active boolean, deleted_at timestamptz);
 CREATE FUNCTION public.is_staff_or_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce((SELECT role IN ('admin','staff') AND is_active AND deleted_at IS NULL FROM public.profiles WHERE id=auth.uid()),false) $$;
 CREATE TABLE arc_cases(id uuid PRIMARY KEY, status text, pickup_status text, deleted_at timestamptz, receipt_no text, foreign_no_last5 text, receipt_order integer, copy_count integer DEFAULT 1, expected_pickup_date date, payment_date date, fax_date date, old_card_checked boolean, handler_last4 text, updated_by uuid);
 CREATE TABLE fax_pickup_items(id uuid DEFAULT gen_random_uuid(), case_id uuid, status text, deleted_at timestamptz, receipt_order integer, expected_pickup_date date);
 ALTER TABLE arc_cases ADD COLUMN employer_name text, ADD COLUMN worker_name text, ADD COLUMN handler_name text, ADD COLUMN case_no text, ADD COLUMN pickup_record_id uuid;
 ALTER TABLE fax_pickup_items ADD COLUMN receipt_no text, ADD COLUMN foreign_no_last5 text, ADD COLUMN copy_count integer DEFAULT 1, ADD COLUMN old_card_checked boolean, ADD COLUMN handler_last4 text, ADD COLUMN fax_date date, ADD COLUMN created_at timestamptz DEFAULT now();
 CREATE TABLE pickup_records(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), pickup_date date, created_at timestamptz DEFAULT now(), deleted_at timestamptz);
 CREATE TABLE pickup_record_items(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), record_id uuid, case_id uuid, status text);
 CREATE TABLE audit_logs(id uuid DEFAULT gen_random_uuid(), action_type text, actor_id uuid, actor_name text, page_name text, record_table text, record_id uuid, old_data jsonb, new_data jsonb);
 INSERT INTO profiles VALUES ('00000000-0000-0000-0000-000000000001','測試行政','staff',true,null),('00000000-0000-0000-0000-000000000002','測試財務','finance',true,null);
 SELECT set_config('test.uid','00000000-0000-0000-0000-000000000001',false);
 INSERT INTO arc_cases(id,status) SELECT ('10000000-0000-0000-0000-' || lpad(n::text,12,'0'))::uuid, 'pending_pickup' FROM generate_series(1,8)n;
 INSERT INTO fax_pickup_items(case_id,status,receipt_order,expected_pickup_date) VALUES ('10000000-0000-0000-0000-000000000008','picked_up',7,'2026-12-03');
 `);
 await db.exec(`INSERT INTO pickup_records(id,pickup_date) VALUES ('20000000-0000-0000-0000-000000000008','2026-12-03'); INSERT INTO pickup_record_items(record_id,case_id,status) VALUES ('20000000-0000-0000-0000-000000000008','10000000-0000-0000-0000-000000000008','picked_up')`);
 const migration=path.join(__dirname,'../../supabase/migrations/20261202002822_fax_draft_auto_receipt_order.sql');
 await db.exec(fs.readFileSync(migration,'utf8'));
 await db.exec(fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20261202005434_fax_daily_numbering_and_record_details.sql'),'utf8'));
 await db.exec(fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20261202011131_clear_incomplete_fax_draft_order.sql'),'utf8'));
 assert.equal((await db.query('SELECT snapshot FROM pickup_record_items')).rows[0].snapshot.receipt_order,7);
 await db.exec('CREATE TRIGGER test_assign BEFORE INSERT OR UPDATE OF expected_pickup_date,receipt_order,status,deleted_at ON fax_pickup_items FOR EACH ROW EXECUTE FUNCTION public.assign_fax_pickup_receipt_order()');
 const id=n=>`10000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
 const base={payment_date:'2026-12-02',fax_date:'2026-12-02',expected_pickup_date:'2026-12-03',receipt_no:'1151203001',foreign_no_last5:'12345',receipt_order:null,copy_count:'1',old_card_checked:true,handler_last4:'0123'};
 const save=async(n,patch={})=>(await db.query('SELECT public.arc_save_fax_draft($1,$2::jsonb) AS result',[id(n),JSON.stringify({...base,...patch})])).rows[0].result;
 let row=await save(1,{foreign_no_last5:'1234'});assert.equal(row.receipt_order,null);assert.equal(row.status,'pending_pickup');assert.equal(row.pickup_status,null);
 row=await save(1);assert.equal(row.receipt_order,2);assert.equal(row.handler_last4,'0123');assert.equal(row.copy_count,1);
 assert.equal((await save(2)).receipt_order,3);
 assert.equal((await save(1,{receipt_no:'修正收件編號'})).receipt_order,2);
 assert.equal((await save(1,{receipt_order:'025',copy_count:'2'})).receipt_order,25);
 assert.equal((await save(3)).receipt_order,4);
 assert.equal((await save(4,{expected_pickup_date:'2026-12-10'})).receipt_order,1);
 assert.equal((await save(1,{expected_pickup_date:'2026-12-10',receipt_order:'25'})).receipt_order,2);
 await save(5,{foreign_no_last5:''});
 // Keep explicit values and report duplicates instead of letting the old trigger rewrite them.
 await assert.rejects(()=>save(5,{receipt_order:'4',expected_pickup_date:'2026-12-03'}),/已使用/);
 assert.equal((await save(5,{receipt_order:'30'})).receipt_order,30);
 const auditBefore=(await db.query('SELECT count(*)::int n FROM audit_logs')).rows[0].n;
 await save(5,{receipt_order:'30'});
 assert.equal((await db.query('SELECT count(*)::int n FROM audit_logs')).rows[0].n,auditBefore);
 await db.exec("CREATE UNIQUE INDEX ux_fax_pickup_receipt_order_active ON fax_pickup_items(expected_pickup_date,receipt_order) WHERE status='pending' AND deleted_at IS NULL AND receipt_order>0");
 await db.exec(`INSERT INTO fax_pickup_items(case_id,status,receipt_order,expected_pickup_date) VALUES ('${id(1)}','pending',2,'2026-12-10'),('${id(5)}','pending',30,'2026-12-03')`);
 assert.equal((await db.query('SELECT receipt_order FROM fax_pickup_items WHERE case_id=$1',[id(5)])).rows[0].receipt_order,30);
 await assert.rejects(()=>db.exec(`INSERT INTO fax_pickup_items(case_id,status,receipt_order,expected_pickup_date) VALUES ('${id(7)}','pending',30,'2026-12-03')`));
 await db.exec(`INSERT INTO fax_pickup_items(case_id,status,receipt_order,expected_pickup_date) VALUES ('${id(6)}','pending',null,'2026-12-03')`);
 assert.equal((await db.query('SELECT receipt_order FROM fax_pickup_items WHERE case_id=$1',[id(6)])).rows[0].receipt_order,5);
 for(const patch of [{foreign_no_last5:'123456'},{copy_count:'0'},{copy_count:'1.5'},{receipt_order:'-1'},{handler_last4:'abc'},{expected_pickup_date:''}]) await assert.rejects(()=>save(6,patch));
 await db.exec(`UPDATE arc_cases SET status='completed' WHERE id='${id(6)}'`);await assert.rejects(()=>save(6));
 await db.exec(`UPDATE arc_cases SET pickup_status='pending' WHERE id='${id(7)}'; INSERT INTO fax_pickup_items(case_id,status,receipt_order,expected_pickup_date) VALUES ('${id(7)}','pending',40,'2026-12-03')`);await assert.rejects(()=>save(7));
 await db.exec("SELECT set_config('test.uid','00000000-0000-0000-0000-000000000002',false)");await assert.rejects(()=>save(2),/權限/);
 await db.exec("SELECT set_config('test.uid','',false)");await assert.rejects(()=>save(2),/權限/);
 const grants=await db.query("SELECT has_function_privilege('anon','public.arc_save_fax_draft(uuid,jsonb)','execute') AS anon,has_function_privilege('authenticated','public.arc_save_fax_draft(uuid,jsonb)','execute') AS authenticated,prosecdef FROM pg_proc WHERE oid='public.arc_save_fax_draft(uuid,jsonb)'::regprocedure");
 assert.deepEqual(grants.rows[0],{anon:false,authenticated:true,prosecdef:false});
 // Snapshot a real batch and check its sequence never follows later case edits.
 const rec='20000000-0000-0000-0000-000000000001';
 await db.exec(`INSERT INTO pickup_records(id,pickup_date) VALUES ('${rec}','2026-12-03'); INSERT INTO pickup_record_items(record_id,case_id,status) VALUES ('${rec}','${id(5)}','picked_up')`);
 let snapshot=(await db.query('SELECT snapshot FROM pickup_record_items WHERE record_id=$1',[rec])).rows[0].snapshot;
 assert.equal(snapshot.receipt_order,30);
 await db.exec(`UPDATE arc_cases SET receipt_order=99,copy_count=9,expected_pickup_date='2026-12-10' WHERE id='${id(5)}'; UPDATE pickup_record_items SET snapshot='{}' WHERE record_id='${rec}'`);
 snapshot=(await db.query('SELECT snapshot FROM pickup_record_items WHERE record_id=$1',[rec])).rows[0].snapshot;
 assert.equal(snapshot.receipt_order,30);assert.equal(snapshot.copy_count,1);
 assert.equal((await db.query('SELECT count(DISTINCT case_id)::int n FROM arc_fax_day_entries($1,NULL)',['2026-12-03'])).rows[0].n,6);
 // Clearing either identifier must persist null, including old clients sending the former order.
 await db.exec("SELECT set_config('test.uid','00000000-0000-0000-0000-000000000001',false)");
 assert.equal((await save(3,{receipt_no:'',receipt_order:'4'})).receipt_order,null);
 assert.equal((await db.query('SELECT receipt_order FROM arc_cases WHERE id=$1',[id(3)])).rows[0].receipt_order,null);
 assert.equal((await db.query('SELECT count(*)::int n FROM arc_fax_day_entries($1,NULL) WHERE case_id=$2',['2026-12-03',id(3)])).rows[0].n,0);
 assert.equal((await save(3,{receipt_no:'',foreign_no_last5:'',receipt_order:'4'})).receipt_order,null);
 assert.equal((await save(3)).receipt_order,6); // Other cases are still counted; the cleared case is not.
 assert.equal((await save(3,{foreign_no_last5:'1234',receipt_order:'6'})).receipt_order,null);
 assert.equal((await save(3,{foreign_no_last5:'',receipt_order:'6'})).receipt_order,null);
 assert.equal((await save(3)).receipt_order,6);
 assert.equal((await save(3,{receipt_order:'26'})).receipt_order,26);
 assert.equal((await save(3,{receipt_no:'新收件編號',receipt_order:'26'})).receipt_order,26);
 assert.equal((await save(3,{receipt_no:'  ',receipt_order:'26'})).receipt_order,null);
 // Re-running the cleanup removes only incomplete unscheduled draft orders, never plans or snapshots.
 await db.exec(`UPDATE arc_cases SET receipt_order=47 WHERE id='${id(3)}'; UPDATE arc_cases SET receipt_no='',foreign_no_last5='',receipt_order=2 WHERE id='${id(1)}'`);
 await db.exec(fs.readFileSync(path.join(__dirname,'../../supabase/migrations/20261202011131_clear_incomplete_fax_draft_order.sql'),'utf8'));
 assert.equal((await db.query('SELECT receipt_order FROM arc_cases WHERE id=$1',[id(3)])).rows[0].receipt_order,null);
 assert.equal((await db.query('SELECT receipt_order FROM arc_cases WHERE id=$1',[id(1)])).rows[0].receipt_order,2);
 assert.equal((await db.query('SELECT snapshot FROM pickup_record_items WHERE record_id=$1',[rec])).rows[0].snapshot.receipt_order,30);
 console.log('PASS clearing either/both fields persists null, incomplete five digits, refill allocation, complete manual edits and scoped cleanup');
 console.log('PASS immutable record snapshot, distinct daily counts across cases/plans/records, changed dates and high manual numbers');
 console.log('PASS actual migration: partial drafts, per-date numbering, daily count, date reassignment, manual conflict validation and legacy trigger preservation, idempotent audit, invalid inputs, stage guards and role/execute permissions');
 } finally {await db.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
