import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ReceiptPdfImport } from '../../src/components/ReceiptPdfImport';
import { PaymentPage } from '../../src/pages/PaymentPage';
import { FaxPickupPage } from '../../src/pages/FaxPickupPage';
import { ToastProvider } from '../../src/context/ToastContext';
import '../../src/styles.css';
const w=window as any;
const keys=['profiles','people','brokers','accounts','applicationItems','feeSettings','cases','stampOrders','stampBatches','batches','batchItems','accountTransactions','faxPickupItems','pickupRecords','pickupRecordItems','auditLogs','deletedRecords','serviceStations','taskForces','settings','announcements'];
w.fixture={...Object.fromEntries(keys.map(k=>[k,[]])),brokers:[{id:'b',name:'灃康',is_enabled:true}],accounts:[{id:'account',broker_id:'b',account_name:'測試帳號',account_no:'000123',current_balance:50000,is_enabled:true,is_default:true}],applicationItems:[{id:'g',name:'新入境卡式'},{id:'m',name:'中階居留證'},{id:'l',name:'雙語居留證'}],cases:[['c1','甲工人','g','1001',1000],['c2','乙工人','m','1002',2000],['c3','丙工人','l','1003',1000]].map(([id,worker_name,application_item_id,group_no,amount])=>({id,worker_name,employer_name:'測試公司',broker_id:'b',handler_name:'魏宇均',case_no:id,group_no,application_item_id,amount,status:'pending_payment',copy_count:1,application_date:'2026-12-01'}))};
w.calls=[];w.mock=async(name:string,args:any[])=>{w.calls.push({name,args});if(name==='importReceiptDrafts'){
 if(w.failImport)throw new Error('測試儲存失敗');if(w.holdImport)await new Promise(r=>w.releaseImport=r);
 const [rs,mode,pickup]=args;const ids=[];for(const r of rs)for(const a of r.assignments){const c=w.fixture.cases.find((c:any)=>c.id===a.caseId);Object.assign(c,{receipt_no:a.receiptNo,foreign_no_last5:r.externalNo.slice(-5),payment_date:r.paymentDate,expected_pickup_date:pickup,receipt_import:{external_no:r.externalNo,total:+r.amount,case_amount:c.amount}});ids.push(c.id);}return{case_ids:ids};
}if(name==='saveFaxPickupDraft'){const c=w.fixture.cases.find((c:any)=>c.id===args[0]);Object.assign(c,args[1],{receipt_order:5});return c;}
if(name==='createPaymentBatch'){for(const id of args[0].caseIds)w.fixture.cases.find((c:any)=>c.id===id).status='pending_pickup';}return[];};
function App(){const[data,setData]=useState({...w.fixture}),[mode,setMode]=useState('payment');w.reload=async()=>setData({...w.fixture,cases:[...w.fixture.cases]});w.setMode=setMode;return <ToastProvider><button onClick={()=>setMode('fax')}>測試切換傳真</button>{mode==='payment'?<PaymentPage data={data as any} profile={{id:'u',role:'admin',display_name:'魏宇均'} as any} reload={w.reload}/>:<FaxPickupPage data={data as any} profile={{id:'u',role:'admin',display_name:'魏宇均'} as any} reload={w.reload}/>}</ToastProvider>}
createRoot(document.getElementById('root')!).render(<App/>);
