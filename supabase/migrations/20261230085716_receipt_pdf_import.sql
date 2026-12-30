-- Receipt extraction metadata only: no bank account, balance, amount or payment status writes.
alter table public.arc_cases add column if not exists receipt_import jsonb;
create index if not exists arc_cases_receipt_import_external_idx on public.arc_cases ((receipt_import->>'external_no')) where receipt_import is not null;

create or replace function public.arc_import_receipts(p_receipts jsonb, p_mode text, p_pickup_date date)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_actor uuid := auth.uid(); v_r jsonb; v_a jsonb; v_case public.arc_cases%rowtype;
  v_ids uuid[] := '{}'; v_receipt_ids uuid[]; v_external text; v_start text; v_end text;
  v_total numeric; v_sum numeric; v_date date; v_broker uuid; v_count integer; v_meta jsonb; v_pickup date;
begin
  if v_actor is null or not public.is_staff_or_admin() then raise exception '您沒有匯入收據的權限。' using errcode='42501'; end if;
  if p_mode not in ('payment','fax') or p_mode is null or p_pickup_date is null then raise exception '請確認匯入頁面與預設領件日。'; end if;
  if jsonb_typeof(p_receipts) is distinct from 'array' or jsonb_array_length(p_receipts) not between 1 and 150 then raise exception '請選擇 1 至 150 張收據。'; end if;
  -- Serialize imports to prevent concurrent reuse of full external numbers.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('arc-receipt-import',0));
  -- Match the fax editor lock order (pickup day before case row) to avoid deadlocks.
  if p_mode='fax' then
    for v_pickup in select distinct coalesce(c.expected_pickup_date,p_pickup_date) from public.arc_cases c
      join (select (a->>'case_id')::uuid id from jsonb_array_elements(p_receipts) r cross join lateral jsonb_array_elements(r->'assignments') a) x on x.id=c.id order by 1
    loop perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('arc-fax-receipt:'||v_pickup::text,0)); end loop;
  end if;
  for v_r in select value from jsonb_array_elements(p_receipts) loop
    v_external := v_r->>'external_no'; v_start := v_r->>'receipt_start'; v_end := v_r->>'receipt_end';
    if coalesce(v_external,'') !~ '^[0-9]{8,20}$' or coalesce(v_start,'') !~ '^[0-9]{10,16}$' or coalesce(v_end,'') !~ '^[0-9]{10,16}$'
      or length(v_start)<>length(v_end) or v_start>v_end then raise exception '收據編號格式不正確。'; end if;
    if exists(select 1 from public.arc_cases where receipt_import->>'external_no'=v_external) then raise exception '外字第 % 已帶入，請重新整理，勿重複登錄。',v_external; end if;
    if coalesce(v_r->>'total','') !~ '^[0-9]+$' or coalesce(v_r->>'people','') !~ '^[0-9]+$' then raise exception '金額或人數格式不正確。'; end if;
    v_total := (v_r->>'total')::numeric; v_count := (v_r->>'people')::integer; v_date := (v_r->>'payment_date')::date;
    if v_date is null or v_count not between 1 and 500 or v_total>999999999 or jsonb_typeof(v_r->'assignments') is distinct from 'array'
      or jsonb_array_length(v_r->'assignments')<>v_count then raise exception '請確認收費日期、人數與對應案件。'; end if;
    if (select count(distinct a->>'receipt_no') from jsonb_array_elements(v_r->'assignments') a)<>v_count then raise exception '不同人員不可使用同一收件編號。'; end if;
    if (select min(a->>'receipt_no') from jsonb_array_elements(v_r->'assignments') a) is distinct from v_start
      or (select max(a->>'receipt_no') from jsonb_array_elements(v_r->'assignments') a) is distinct from v_end then raise exception '人員編號未涵蓋收據起訖。'; end if;
    v_sum:=0; v_broker:=null; v_receipt_ids:='{}';
    for v_a in select value from jsonb_array_elements(v_r->'assignments') order by value->>'case_id' loop
      if coalesce(v_a->>'receipt_no','') !~ '^[0-9]{10,16}$' or length(v_a->>'receipt_no')<>length(v_start)
        or v_a->>'receipt_no'<v_start or v_a->>'receipt_no'>v_end then raise exception '請核對每位人員的完整收件編號。'; end if;
      select * into v_case from public.arc_cases where id=(v_a->>'case_id')::uuid and deleted_at is null for update;
      if not found or v_case.id=any(v_ids) then raise exception '案件不存在或重複選入不同收據。'; end if;
      if p_mode='payment' and (v_case.status<>'pending_payment' or v_case.payment_batch_id is not null or v_case.payment_account_id is not null) then raise exception '案件已不是待繳狀態，請重新整理。'; end if;
      if p_mode='fax' and (v_case.status not in ('pending_pickup','not_received') or exists(select 1 from public.fax_pickup_items where case_id=v_case.id and status='pending' and deleted_at is null)) then raise exception '案件已不是待填領件資料，請重新整理。'; end if;
      if coalesce(v_case.receipt_no,'') not in ('',v_a->>'receipt_no') or coalesce(v_case.foreign_no_last5,'') not in ('',right(v_external,5)) then raise exception '與案件已有編號不同，請先人工核對。'; end if;
      if v_case.payment_batch_id is not null and v_case.payment_date is distinct from v_date then raise exception '收據日期與已登錄繳費日期不同，請先人工核對。'; end if;
      if v_case.receipt_import is not null then raise exception '此案件已有收據匯入紀錄，請人工核對。'; end if;
      if v_broker is not null and v_broker<>v_case.broker_id then raise exception '同張收據不可跨仲介。'; end if;
      v_broker:=v_case.broker_id; v_sum:=v_sum+v_case.amount; v_ids:=array_append(v_ids,v_case.id); v_receipt_ids:=array_append(v_receipt_ids,v_case.id);
    end loop;
    if v_sum is distinct from v_total then raise exception '收據金額 % 與系統案件合計 % 不符，未儲存任何資料。',v_total,v_sum; end if;
    v_meta:=jsonb_build_object('external_no',v_external,'source',left(coalesce(v_r->>'source',''),300),'page',(v_r->>'page')::integer,'total',v_total,'imported_at',now());
    for v_a in select value from jsonb_array_elements(v_r->'assignments') loop
      select * into v_case from public.arc_cases where id=(v_a->>'case_id')::uuid;
      if p_mode='fax' then
        perform public.arc_save_fax_draft(v_case.id,jsonb_build_object('payment_date',v_date,'receipt_no',v_a->>'receipt_no','foreign_no_last5',right(v_external,5),
          'expected_pickup_date',coalesce(v_case.expected_pickup_date,p_pickup_date),'fax_date',coalesce(v_case.fax_date,(now() at time zone 'Asia/Taipei')::date),
          'copy_count',coalesce(v_case.copy_count,1),'receipt_order',v_case.receipt_order,'old_card_checked',coalesce(v_case.old_card_checked,(select requires_old_card from public.application_items where id=v_case.application_item_id),false),
          'handler_last4',coalesce(v_case.handler_last4,'')));
      end if;
      update public.arc_cases set receipt_no=v_a->>'receipt_no',foreign_no_last5=right(v_external,5),payment_date=v_date,
        expected_pickup_date=coalesce(expected_pickup_date,p_pickup_date),receipt_import=v_meta||jsonb_build_object('case_amount',v_case.amount),updated_by=v_actor where id=v_case.id;
      if not found then raise exception '收據未儲存，請重新整理。'; end if;
      insert into public.audit_logs(action_type,actor_id,actor_name,page_name,record_table,record_id,old_data,new_data)
        values('收據 PDF 帶入',v_actor,(select display_name from public.profiles where id=v_actor),case when p_mode='fax' then '傳真/領件' else '居留證繳費' end,'arc_cases',v_case.id,
          jsonb_build_object('receipt_no',v_case.receipt_no,'foreign_no_last5',v_case.foreign_no_last5,'payment_date',v_case.payment_date),v_meta||jsonb_build_object('receipt_no',v_a->>'receipt_no'));
    end loop;
  end loop;
  return jsonb_build_object('case_ids',to_jsonb(v_ids));
end;
$$;
revoke all on function public.arc_import_receipts(jsonb,text,date) from public,anon;
grant execute on function public.arc_import_receipts(jsonb,text,date) to authenticated;
