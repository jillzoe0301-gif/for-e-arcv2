import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CaseSearchPage } from '../../src/pages/CaseSearchPage';
import { AppShell } from '../../src/components/AppShell';
import { ToastProvider } from '../../src/context/ToastContext';
import '../../src/styles.css';
const w = window as any;
const profile = { id: 'admin', display_name: '蘇若儀', role: 'admin', is_active: true };
const empty = Object.fromEntries(['profiles','people','brokers','accounts','applicationItems','feeSettings','cases','stampOrders','stampBatches','batches','batchItems','accountTransactions','faxPickupItems','pickupRecords','pickupRecordItems','auditLogs','deletedRecords','serviceStations','taskForces','settings'].map(key => [key, []]));
const base = { broker_id:'b1',employer_name:'魔術',handler_name:'林莞',application_item_id:'i1',application_date:'2026-12-01',entry_date:'2026-11-20',group_no:'154952622',amount:0,copy_count:1,status:'pending_pickup',old_card_checked:true };
const seed = { ...empty,
 brokers: [{id:'b1',name:'灃康',is_enabled:true},{id:'b2',name:'乾坤',is_enabled:true}],
 people: ['林莞','胡晏婷','蔡佩珊','魏宇均','蘇若儀'].map((name,i) => ({id:`p${i}`,display_name:name,is_enabled:true,show_as_handler:true})),
 applicationItems: [{id:'i1',name:'資料異動',is_enabled:true},{id:'i2',name:'換護照展延',is_enabled:true},{id:'i3',name:'續聘展延',is_enabled:true}],
 batches:[{id:'pb1',payer_name:'若儀'}],
 cases: [
  {...base,id:'c0',case_no:'ARCFW20261201007',worker_name:'張茹瑛'},
  {...base,id:'c1',case_no:'ARCFW20261201006',worker_name:'阮氏六'},
  {...base,id:'c2',case_no:'ARCFW20261201005',worker_name:'阮氏芳草'},
  {...base,id:'c3',case_no:'ARCWC20261201001',worker_name:'潘青龍',employer_name:'真美滿',broker_id:'b2',handler_name:'胡晏婷',application_item_id:'i2',receipt_no:'113520729280',foreign_no_last5:'26909',handler_last4:'2083',receipt_order:12,payment_date:'2026-12-01',fax_date:'2026-12-01',expected_pickup_date:'2026-12-03',pickup_status:'pending',payment_batch_id:'pb1',note:'現場申請'},
  {...base,id:'c4',case_no:'ARCFW20261201004',worker_name:'文氏青玄',employer_name:'開元',handler_name:'佩珊',status:'pending_payment',amount:3000,application_item_id:'i3'},
  {...base,id:'c5',case_no:'ARCFW20261127011',worker_name:'阮庭芳',status:'completed',application_date:'2026-11-27',pickup_date:'2026-12-01',expected_pickup_date:'2026-12-03'},
  {...base,id:'c6',case_no:'ARC20261130001',worker_name:'已繳款工人',handler_name:'宇均',status:'paid',application_date:'2026-11-30'},
  {...base,id:'c7',case_no:'ARC20261001001',worker_name:'留存工人',handler_name:'魏宇均',status:'archive_registered',application_date:'2026-10-01'},
  {...base,id:'c8',case_no:'ARC20261002001',worker_name:'已繳費留存工人',status:'archive_paid',application_date:'2026-10-02'},
  {...base,id:'c9',case_no:'ARC20261003001',worker_name:'取消工人',status:'cancelled',application_date:'2026-10-03',expected_pickup_date:'2026-12-03',cancelled_reason:'測試取消原因'},
  {...base,id:'c10',case_no:'ARC20261202001',worker_name:'未領到工人',handler_name:'魏宇均',status:'not_received',application_date:'2026-12-02',pickup_status:'pending'},
  {...base,id:'c11',case_no:'ARC20261004001',worker_name:'移除工人',status:'removed_from_payment',application_date:'2026-10-04'},
  {...base,id:'deleted',case_no:'DELETED',worker_name:'已刪除工人',deleted_at:'2026-12-02'}
 ],
 faxPickupItems:[{id:'f1',case_id:'c3',receipt_no:'113520729280',foreign_no_last5:'26909',expected_pickup_date:'2026-12-03',status:'pending'}, {id:'f2',case_id:'c10',expected_pickup_date:'2026-12-04',receipt_no:'PLAN-RECEIPT',foreign_no_last5:'11111',status:'pending'}]
};
w.fixture = JSON.parse(sessionStorage.getItem('case-query') || 'null') || seed;
w.calls = [];w.persist = () => sessionStorage.setItem('case-query', JSON.stringify(w.fixture));w.persist();
w.mock = async (name:string,args:any[]) => {
 w.calls.push({name,args:structuredClone(args)});
 if (name==='updateCaseFromCaseSearch') {
  if(w.failSave) throw new Error('測試儲存失敗');
  const {caseRow,patch}=args[0];Object.assign(w.fixture.cases.find((row:any)=>row.id===caseRow.id),patch);w.persist();return;
 }
 if(name==='deleteArcCase') {w.fixture.cases.find((row:any)=>row.id===args[0].id).deleted_at='now';w.persist();return;}
 throw new Error(`Unexpected repository call: ${name}`);
};
function Fixture() {
 const [data,setData]=useState({...w.fixture});const [actor,setActor]=useState(profile);
 w.reload=async()=>setData(structuredClone(w.fixture));
 w.setRole=(role:string)=>setActor({...profile,role});
 return <ToastProvider><AppShell currentPage="caseSearch" setCurrentPage={()=>{}} profile={actor as any} onSignOut={()=>{}} onChangeOwnPassword={async()=>{}}><CaseSearchPage data={data as any} profile={actor as any} reload={w.reload}/></AppShell></ToastProvider>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
