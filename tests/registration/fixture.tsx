import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CaseRegistrationPage } from '../../src/pages/CaseRegistrationPage';
import { SettingsPage } from '../../src/pages/SettingsPage';
import { DashboardPage } from '../../src/pages/DashboardPage';
import { PaymentPage } from '../../src/pages/PaymentPage';
import { ToastProvider } from '../../src/context/ToastContext';
import '../../src/styles.css';
const w = window as any;
w.calls = []; w.settingsCalls = []; w.navigations = 0;
const profile = { id: 'user', display_name: '宇均', role: 'admin', is_enabled: true };
const empty = Object.fromEntries(['profiles','people','brokers','accounts','applicationItems','feeSettings','cases','stampOrders','stampBatches','batches','batchItems','accountTransactions','faxPickupItems','pickupRecords','pickupRecordItems','auditLogs','deletedRecords','serviceStations','taskForces','settings','announcements'].map(key=>[key,[]]));
w.fixture = { ...empty,
  profiles: [profile],
  people: [{id:'another',name:'蘇若儀',display_name:'蘇若儀',is_enabled:true,show_as_handler:true}],
  brokers: ['灃康','乾坤','灃禾'].map((name,i)=>({id:`broker${i}`,name,code:`B${i}`,is_enabled:true})),
  applicationItems: [['paper','新入境初次（紙本）',1000],['card','新入境展延（卡式）',2000],['renew','續聘展延',3000],['transfer','承接展延',null],['mid','中階居留證',null],['bilingual','雙語居留證',null],['free','資料異動',0]].map(([id,name,default_amount])=>({id,name,default_amount,is_enabled:true,requires_payment:true})),
  announcements: [{id:'legacy',title:'歷史公告不應出現',content:'測試公告',is_enabled:true,display_pages:['總覽','居留案件登記','居留證繳費']}]
};
function Fixture() {
  const [data,setData] = useState(new URLSearchParams(location.search).has('async') ? empty : w.fixture);
  const [view,setView] = useState('registration');
  w.loadData=()=>setData({...w.fixture}); w.show=setView;
  const props={data:data as any,profile:profile as any,reload:async()=>setData({...w.fixture})};
  return <ToastProvider><main style={{padding:24}}>{view === 'registration' ? <CaseRegistrationPage {...props} onGoFaxPickup={()=>w.navigations++}/> : view === 'settings' ? <SettingsPage {...props}/> : view === 'payment' ? <PaymentPage {...props}/> : <DashboardPage {...props}/>}</main></ToastProvider>;
}
createRoot(document.getElementById('root')!).render(<Fixture/>);
