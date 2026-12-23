import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { FaxPickupPage } from '../../src/pages/FaxPickupPage';
import { ToastProvider } from '../../src/context/ToastContext';
import '../../src/styles.css';
const w = window as any;
const empty = Object.fromEntries(['profiles','people','brokers','accounts','applicationItems','feeSettings','cases','stampOrders','stampBatches','batches','batchItems','accountTransactions','faxPickupItems','pickupRecords','pickupRecordItems','auditLogs','deletedRecords','serviceStations','taskForces','settings','announcements'].map(key=>[key,[]]));
const profile = {id:'user',display_name:'魏宇均',role:'admin',is_active:true};
const cases = ['阮文安','陳氏美','黎文雄','黃文海','范文德','預計工人'].map((worker_name,i)=>({id:`c${i}`,case_no:`ARC${i}`,employer_name:['群旭','嘉山','布列德','布列德','元盛玻璃','測試雇主'][i],worker_name,handler_name:'魏宇均',broker_id:'b1',application_item_id:'item1',application_date:'2026-12-01',payment_date:'2026-12-02',status:'pending_pickup',copy_count:1,group_no:`G00${i}`,created_at:`2026-12-01T00:00:0${i}Z`, ...(i===0?{payment_date:'2026-07-14',expected_pickup_date:'2026-07-16'}:{}), ...(i===2?{receipt_no:'1151203003',foreign_no_last5:'24680',receipt_order:5,expected_pickup_date:'2026-12-03',handler_last4:'1234',old_card_checked:true}:{}),...(i===5?{receipt_no:'115000001',foreign_no_last5:'11111',receipt_order:7,expected_pickup_date:'2026-12-03',pickup_status:'pending'}:{})}));
w.fixture=JSON.parse(sessionStorage.getItem('fax-test-data')||'null')||{...empty,people:[{id:'p1',name:'魏宇均',display_name:'魏宇均',is_enabled:true,show_as_handler:true}],brokers:[{id:'b1',name:'灃康'}],applicationItems:[{id:'item1',name:'新入境展延（卡式）',requires_ic_card:true,requires_old_card:true}],cases,faxPickupItems:[{id:'plan0',case_id:'c5',status:'pending',receipt_no:'115000001',foreign_no_last5:'11111',receipt_order:7,copy_count:1,expected_pickup_date:'2026-12-03',fax_date:'2026-12-02'}]};
w.persist=()=>sessionStorage.setItem('fax-test-data',JSON.stringify(w.fixture));w.calls=[];w.prints=[];w.saves=[];
w.persist();
w.mock=async(name:string,args:any[])=>{
 w.calls.push({name,args});
 if(name==='saveFaxPickupDraft'){
  if(w.failSave) throw new Error('測試斷線');
  if(w.holdSave) await new Promise(resolve=>w.releaseSave=resolve);
  const [id,draft]=args;const row=w.fixture.cases.find((r:any)=>r.id===id);
  if(row.pickup_status==='pending')throw new Error('案件已加入預計');
  let order=draft.expected_pickup_date!==row.expected_pickup_date?null:(draft.receipt_order?Number(draft.receipt_order):row.receipt_order);
  if(!draft.receipt_no.trim()||draft.foreign_no_last5.trim().length!==5) order=null;
  if(!order&&draft.receipt_no.trim()&&draft.foreign_no_last5.trim().length===5){
   const entries=[...w.fixture.cases.filter((r:any)=>r.receipt_order&&r.receipt_no&&r.foreign_no_last5?.length===5).map((r:any)=>({...r,case_id:r.id})),...w.fixture.faxPickupItems].filter((r:any)=>r.case_id!==id&&r.expected_pickup_date===draft.expected_pickup_date&&!r.deleted_at);
   order=new Set(entries.map((r:any)=>r.case_id)).size+1;
   while(entries.some((r:any)=>r.receipt_order===order))order++;

  }
  Object.assign(row,draft,{receipt_order:order??null,copy_count:Number(draft.copy_count)});w.saves.push({id,order});w.persist();return {...row};
 }
 if(name==='addFaxPickupPlan'){
  const p=args[0];if(w.failAddId===p.caseRow.id)throw new Error('測試加入失敗');
  if(w.holdAdd)await new Promise(resolve=>w.releaseAdd=resolve);
  const row=w.fixture.cases.find((r:any)=>r.id===p.caseRow.id);row.pickup_status='pending';
  w.fixture.faxPickupItems.push({id:`plan${w.fixture.faxPickupItems.length}`,case_id:row.id,receipt_no:p.receiptNo,foreign_no_last5:p.foreignNoLast5,receipt_order:p.receiptOrder,expected_pickup_date:p.expectedPickupDate,copy_count:p.copyCount,status:'pending'});w.persist();return;
 }
 if(name==='removeFaxPickupPlan'){
  const p=args[0];w.fixture.faxPickupItems.find((r:any)=>r.id===p.plan.id).deleted_at='now';const row=w.fixture.cases.find((r:any)=>r.id===p.caseRow.id);Object.assign(row,{pickup_status:null,receipt_no:null,foreign_no_last5:null,receipt_order:null});w.persist();return;
 }
 if(name==='createPickupRecord'){
  if(w.failCreate)throw new Error('測試建立紀錄失敗');
  if(w.holdCreate)await new Promise(resolve=>w.releaseCreate=resolve);
  const p=args[0];const record={id:`r${w.fixture.pickupRecords.length}`,record_no:'TEST-001',pickup_date:p.pickupDate,case_count:p.caseIds.length,created_by_name:'魏宇均',created_at:'2026-12-02',total_copy_count:p.caseIds.reduce((sum:number,id:string)=>sum+Number(w.fixture.cases.find((r:any)=>r.id===id).copy_count||1),0)};
  w.fixture.pickupRecords.push(record);for(const id of p.caseIds){const row=w.fixture.cases.find((r:any)=>r.id===id);row.status='completed';row.pickup_status='picked_up';w.fixture.faxPickupItems.filter((r:any)=>r.case_id===id).forEach((r:any)=>r.status='picked_up');w.fixture.pickupRecordItems.push({id:`ri${id}`,record_id:record.id,case_id:id,status:'picked_up',snapshot:{...row}});}w.persist();return record;
 }
 if(name==='markCasePickedUp'){const row=w.fixture.cases.find((r:any)=>r.id===args[0].caseRow.id);row.status='completed';row.pickup_status='picked_up';w.persist();return;}
 return [];
};
function Fixture(){
 const [data,setData]=useState({...w.fixture});const [key,setKey]=useState(0);const [role,setRole]=useState('admin');w.setRole=setRole;
 w.reload=async()=>setData(Object.fromEntries(Object.entries(w.fixture).map(([key,value])=>[key,Array.isArray(value)?[...value]:value])));w.remount=()=>setKey((n:number)=>n+1);
 return <ToastProvider><main style={{padding:24}}><FaxPickupPage key={key} data={data as any} profile={{...profile,role} as any} reload={w.reload}/></main></ToastProvider>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);

