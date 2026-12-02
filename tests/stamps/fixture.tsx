import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { StampOrderPage } from '../../src/pages/StampOrderPage';
import { AppShell } from '../../src/components/AppShell';
import { ToastProvider } from '../../src/context/ToastContext';
import '../../src/styles.css';
const w = window as any;
const profile = { id:'admin',display_name:'蘇若儀',role:'admin',is_active:true };
const empty = Object.fromEntries(['profiles','people','brokers','accounts','applicationItems','feeSettings','cases','stampOrders','stampBatches','batches','batchItems','accountTransactions','faxPickupItems','pickupRecords','pickupRecordItems','auditLogs','deletedRecords','serviceStations','taskForces','settings'].map(key=>[key,[]]));
const base={stamp_date:'2026-12-02',department:'一部',admin_name:'徐嘉陽',stamp_type:'木頭章',quantity:1,unit_price:40,spec_note:'',status:'pending',deleted_at:null};
w.fixture=JSON.parse(sessionStorage.getItem('stamps')||'null')||{...empty,people:[{id:'p1',display_name:'徐嘉陽',is_enabled:true,show_as_admin:true}],stampOrders:[
 {...base,id:'s0',employer_department:'厚騰',name_content:'梁文德',created_at:'2026-12-02T02:00:03Z'},
 {...base,id:'s1',employer_department:'宏電',name_content:'阿沙里',admin_name:'劉詩涵',created_at:'2026-12-02T02:00:02Z'},
 {...base,id:'s2',employer_department:'美德耐',name_content:'黃美奈秀',department:'二部',admin_name:'林莞',stamp_type:'藍色連續章',unit_price:140,spec_note:'不加框｜長 3 × 寬 1',created_at:'2026-12-02T02:00:01Z'},
 {...base,id:'s3',employer_department:'歷史雇主',name_content:'歷史工人',batch_id:'history',status:'sent',created_at:'2026-11-20'}
],stampBatches:[{id:'history',batch_no:'S-OLD',sent_date:'2026-11-20',required_date:'2026-11-21',sender_name:'徐嘉陽',sender_extension:'113',dept1_count:1,dept1_amount:40,dept2_count:0,dept2_amount:0,total_count:1,total_amount:40}]};
w.calls=[];w.prints=[];w.clipboard=[];w.persist=()=>sessionStorage.setItem('stamps',JSON.stringify(w.fixture));
w.persist();
Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async(text:string)=>{w.clipboard.push(text);}}});
w.open=()=>({document:{open(){},write(html:string){w.prints.push(html);},close(){}}});
function totals(rows:any[]){const one=rows.filter(r=>r.department==='一部'),two=rows.filter(r=>r.department==='二部');const count=(r:any[])=>r.reduce((sum,x)=>sum+x.quantity,0),amount=(r:any[])=>r.reduce((sum,x)=>sum+x.quantity*x.unit_price,0);return {dept1_count:count(one),dept1_amount:amount(one),dept2_count:count(two),dept2_amount:amount(two),total_count:count(rows),total_amount:amount(rows)};}
function recalc(){for(const batch of w.fixture.stampBatches)Object.assign(batch,totals(w.fixture.stampOrders.filter((r:any)=>r.batch_id===batch.id&&!r.deleted_at)));}
w.mock=async(name:string,args:any[])=>{
 w.calls.push({name,args:structuredClone(args)});
 if(name==='createStampOrder'||name==='createStampOrders'){
  if(w.holdAdd)await new Promise(resolve=>w.releaseAdd=resolve);
  if(w.failAdd)throw new Error('測試新增失敗');
  const inputs=name==='createStampOrders'?args[0]:[args[0]];
  const created=inputs.map((input:any)=>{const row={...input,id:`s${w.fixture.stampOrders.length}`,status:'pending',created_at:new Date().toISOString()};w.fixture.stampOrders.push(row);return {...row};});w.persist();return name==='createStampOrders'?created:created[0];
 }
 if(name==='updateStampOrder'){
  if(w.failUpdateId===args[0])throw new Error('測試儲存失敗');
  const row=w.fixture.stampOrders.find((r:any)=>r.id===args[0]);Object.assign(row,args[1]);recalc();w.persist();return {...row};
 }
 if(name==='deleteStampOrder'){w.fixture.stampOrders.find((r:any)=>r.id===args[0]).deleted_at='now';recalc();w.persist();return;}
 if(name==='createStampBatch'){
  const input=args[0];if(w.failBatch)throw new Error('測試批次失敗');
  const rows=w.fixture.stampOrders.filter((r:any)=>input.orderIds.includes(r.id)&&r.status==='pending'&&!r.deleted_at);
  const batch={id:`batch${w.fixture.stampBatches.length}`,batch_no:`S-NEW-${w.fixture.stampBatches.length}`,sent_date:input.sentDate,required_date:input.requiredDate,sender_name:input.senderName,sender_extension:input.senderExtension,line_message:input.lineMessage,...totals(rows)};
  w.fixture.stampBatches.push(batch);rows.forEach((r:any)=>{r.status='sent';r.batch_id=batch.id;});w.persist();return {...batch};
 }
 return [];
};
function Fixture(){
 const [data,setData]=useState({...w.fixture});const [actor,setActor]=useState(profile);
 w.reload=async()=>setData(Object.fromEntries(Object.entries(w.fixture).map(([key,value])=>[key,Array.isArray(value)?[...value]:value])));
 w.setActor=(display_name:string,role='admin')=>setActor({...profile,display_name,role});
 return <ToastProvider><AppShell currentPage="stampOrder" setCurrentPage={()=>{}} profile={actor as any} onSignOut={()=>{}} onChangeOwnPassword={async()=>{}}><StampOrderPage data={data as any} profile={actor as any} reload={w.reload}/></AppShell></ToastProvider>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
