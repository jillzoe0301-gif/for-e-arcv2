-- The selected cards, their receipt and the audit entry commit together.
create or replace function public.arc_confirm_group_pickup(p_case_ids uuid[],p_broker uuid,p_group text,p_filed date,p_date date)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  actor public.profiles%rowtype; c public.arc_cases%rowtype; rec uuid; touched integer:=0;
begin
  select * into strict actor from public.profiles where id=auth.uid() and is_active and deleted_at is null and role in ('admin','staff');
  if coalesce(cardinality(p_case_ids),0)=0 or nullif(trim(p_group),'') is null or p_filed is null or p_date is null or p_date<p_filed then raise exception '請確認團號、勾選工人及實際領件日'; end if;
  for c in select * from public.arc_cases where id=any(p_case_ids) order by id for update loop
    if c.deleted_at is not null or c.broker_id is distinct from p_broker or c.group_no is distinct from p_group
      or c.application_date is distinct from p_filed or c.status not in ('pending_pickup','not_received') then
      raise exception '團員或領件狀態已變更，請重新整理'; end if;
    touched:=touched+1;
  end loop;
  if touched<>cardinality(p_case_ids) then raise exception '部分案件已變更或重複'; end if;
  insert into public.pickup_records(record_no,pickup_date,created_by,created_by_name,case_count)
    values(public.next_pickup_record_no(p_date),p_date,actor.id,actor.display_name,touched) returning id into rec;
  insert into public.pickup_record_items(record_id,case_id,status) select rec,id,'picked_up' from unnest(p_case_ids) id;
  update public.fax_pickup_items set status='picked_up',updated_by=actor.id where case_id=any(p_case_ids) and status='pending' and deleted_at is null;
  update public.arc_cases set status='completed',pickup_status='picked_up',pickup_record_id=rec,updated_by=actor.id where id=any(p_case_ids);
  get diagnostics touched = row_count;
  if touched<>cardinality(p_case_ids) then raise exception '部分案件無法領件'; end if;
  insert into public.audit_logs(action_type,actor_id,actor_name,page_name,record_table,record_id,new_data)
    values('整團領件',actor.id,actor.display_name,'傳真/領件','pickup_records',rec,
      jsonb_build_object('group_no',p_group,'pickup_date',p_date,'cases',p_case_ids));
  return rec;
end $$;
revoke all on function public.arc_confirm_group_pickup(uuid[],uuid,text,date,date) from public,anon,authenticated;
grant execute on function public.arc_confirm_group_pickup(uuid[],uuid,text,date,date) to authenticated;
