import {useMemo,useState} from 'react';
import {Modal} from './Modal';
import {supabase} from '../lib/supabase';
import {todayTaipei} from '../utils/date';
import type {ArcCase} from '../types';

type Props={cases:ArcCase[];busy:boolean;run:(action:()=>Promise<void>)=>Promise<void>;
  completed:(ids:string[])=>Promise<void>};

export function GroupPickup({cases,busy,run,completed}:Props){
  const [open,setOpen]=useState(false),[key,setKey]=useState(''),[date,setDate]=useState(todayTaipei());
  const [ids,setIds]=useState<string[]>([]),[error,setError]=useState('');
  const groups=useMemo(()=>{
    const all=new Map<string,ArcCase[]>();
    for(const c of cases){
      if(c.deleted_at||!c.group_no?.trim()||!['pending_pickup','not_received'].includes(c.status))continue;
      const k=JSON.stringify([c.broker_id,c.group_no,c.application_date]);
      const members=all.get(k)||[];members.push(c);all.set(k,members);
    }
    return all;
  },[cases]);
  const list=groups.get(key)||[];
  function selectGroup(value:string){setKey(value);setIds((groups.get(value)||[]).map(c=>c.id));setError('');}
  async function confirm(){
    const lead=list[0];
    if(!lead||!ids.length||!date)return;
    setError('');
    try{
      const {error}=await supabase.rpc('arc_confirm_group_pickup',{p_case_ids:ids,p_broker:lead.broker_id,p_group:lead.group_no,p_filed:lead.application_date,p_date:date});
      if(error){setError(error.message);return;}
      setOpen(false);
      await completed(ids);
    }catch{setError('請重新整理以核對領件結果。');}
  }
  return <>
    <button className="secondary-button" type="button" disabled={busy} onClick={()=>{selectGroup('');setDate(todayTaipei());setOpen(true);}}>整團領件</button>
    {open&&<Modal title="整團領件" onClose={()=>{if(!busy)setOpen(false);}}>
      <fieldset disabled={busy}>
        <label>選擇待領團號<select value={key} onChange={e=>selectGroup(e.target.value)}><option value="">請選擇團號</option>
          {[...groups].sort((a,b)=>a[1][0].group_no!.localeCompare(b[1][0].group_no!)).map(([k,g])=><option key={k} value={k}>{g[0].group_no} ／ {g[0].application_date} ／ {g[0].employer_name}（{g.length} 人）</option>)}</select></label>
        {!groups.size&&<p>目前沒有可整團領件的案件。</p>}
        {list.length>0&&<><label>實際領件日<input type="date" value={date} min={list[0].application_date} onChange={e=>setDate(e.target.value)}/></label>
          <p>本團待領 {list.length} 人。請取消勾選尚未領到的人。</p>
          <div style={{maxHeight:'35vh',overflow:'auto'}}>{list.map(c=><label key={c.id} style={{display:'flex',alignItems:'center',gap:8}}>
            <input type="checkbox" checked={ids.includes(c.id)} onChange={e=>setIds(prev=>e.target.checked?[...prev,c.id]:prev.filter(id=>id!==c.id))}/>
            {c.employer_name}／{c.worker_name}（{c.case_no}）</label>)}</div></>}
        {error&&<p role="alert">{error}</p>}
        <div className="form-actions"><button type="button" className="primary-button" disabled={busy||!ids.length||!date||date<(list[0]?.application_date||'')}
          onClick={()=>void run(confirm)}>確認領件（{ids.length} 人）</button></div>
      </fieldset>
    </Modal>}
  </>;
}
