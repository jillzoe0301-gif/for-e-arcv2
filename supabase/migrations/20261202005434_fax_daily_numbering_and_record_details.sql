-- Freeze the values used by each pickup record, so later retries cannot rewrite history.
ALTER TABLE public.pickup_record_items ADD COLUMN IF NOT EXISTS snapshot jsonb;

CREATE OR REPLACE FUNCTION public.arc_pickup_item_snapshot(p_case_id uuid, p_record_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'employer_name', c.employer_name, 'worker_name', c.worker_name, 'handler_name', c.handler_name,
    'case_no', c.case_no, 'fax_pickup_item_id', p.id,
    'receipt_no', CASE WHEN p.id IS NOT NULL THEN p.receipt_no WHEN c.pickup_record_id = r.id OR c.expected_pickup_date = r.pickup_date THEN c.receipt_no END,
    'foreign_no_last5', CASE WHEN p.id IS NOT NULL THEN p.foreign_no_last5 WHEN c.pickup_record_id = r.id OR c.expected_pickup_date = r.pickup_date THEN c.foreign_no_last5 END,
    'receipt_order', CASE WHEN p.id IS NOT NULL THEN p.receipt_order WHEN c.pickup_record_id = r.id OR c.expected_pickup_date = r.pickup_date THEN c.receipt_order END,
    'copy_count', coalesce(p.copy_count, c.copy_count, 1),
    'old_card_checked', coalesce(p.old_card_checked, c.old_card_checked),
    'handler_last4', coalesce(p.handler_last4, c.handler_last4),
    'fax_date', coalesce(p.fax_date, c.fax_date), 'expected_pickup_date', r.pickup_date,
    'payment_date', c.payment_date
  ) FROM public.arc_cases c JOIN public.pickup_records r ON r.id = p_record_id
  LEFT JOIN LATERAL (
    SELECT f.* FROM public.fax_pickup_items f
    WHERE f.case_id = c.id AND f.expected_pickup_date = r.pickup_date
      AND f.deleted_at IS NULL AND f.status <> 'cancelled'
      AND f.created_at <= r.created_at + interval '1 second'
    ORDER BY f.created_at DESC, f.id DESC LIMIT 1
  ) p ON true WHERE c.id = p_case_id;
$$;
REVOKE ALL ON FUNCTION public.arc_pickup_item_snapshot(uuid,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.arc_pickup_item_snapshot(uuid,uuid) TO authenticated;

UPDATE public.pickup_record_items i SET snapshot = public.arc_pickup_item_snapshot(i.case_id, i.record_id)
WHERE i.snapshot IS NULL;

CREATE OR REPLACE FUNCTION public.arc_capture_pickup_item_snapshot()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.snapshot IS NOT NULL THEN
    NEW.snapshot := OLD.snapshot;
  ELSE
    NEW.snapshot := public.arc_pickup_item_snapshot(NEW.case_id, NEW.record_id);
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.arc_capture_pickup_item_snapshot() FROM PUBLIC, anon;
CREATE TRIGGER trg_capture_pickup_item_snapshot
BEFORE INSERT OR UPDATE OF snapshot ON public.pickup_record_items
FOR EACH ROW EXECUTE FUNCTION public.arc_capture_pickup_item_snapshot();

-- One case counts once per pickup date, regardless of its presence in draft, plan and record.
-- Recorded dates/snapshots are authoritative; stale expected dates do not move history.
CREATE OR REPLACE FUNCTION public.arc_fax_day_entries(p_date date, p_exclude uuid)
RETURNS TABLE(case_id uuid, receipt_order integer)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT c.id, c.receipt_order FROM public.arc_cases c
  WHERE c.expected_pickup_date = p_date AND c.id IS DISTINCT FROM p_exclude AND c.deleted_at IS NULL
    AND c.status IN ('pending_pickup','not_received') AND c.receipt_order > 0
    AND btrim(coalesce(c.receipt_no,'')) <> '' AND char_length(btrim(coalesce(c.foreign_no_last5,''))) = 5
  UNION
  SELECT f.case_id, f.receipt_order FROM public.fax_pickup_items f
  WHERE f.expected_pickup_date = p_date AND f.case_id IS DISTINCT FROM p_exclude AND f.deleted_at IS NULL AND f.status <> 'cancelled'
    AND NOT EXISTS (SELECT 1 FROM public.pickup_record_items i JOIN public.pickup_records r ON r.id=i.record_id
      WHERE r.deleted_at IS NULL AND i.snapshot->>'fax_pickup_item_id' = f.id::text)
  UNION
  SELECT i.case_id, (i.snapshot->>'receipt_order')::integer FROM public.pickup_record_items i
  JOIN public.pickup_records r ON r.id=i.record_id
  WHERE r.pickup_date=p_date AND r.deleted_at IS NULL AND i.case_id IS DISTINCT FROM p_exclude
  UNION
  SELECT c.id, c.receipt_order FROM public.arc_cases c
  WHERE c.status='completed' AND c.expected_pickup_date=p_date AND c.deleted_at IS NULL AND c.id IS DISTINCT FROM p_exclude
    AND NOT EXISTS (SELECT 1 FROM public.pickup_record_items i JOIN public.pickup_records r ON r.id=i.record_id
      WHERE i.case_id=c.id AND r.deleted_at IS NULL);
$$;
REVOKE ALL ON FUNCTION public.arc_fax_day_entries(date,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.arc_fax_day_entries(date,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.arc_next_fax_receipt_order(p_date date, p_case_id uuid)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_order integer;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_staff_or_admin() THEN RAISE EXCEPTION '您沒有修改傳真領件資料的權限。' USING ERRCODE='42501'; END IF;
  IF p_date IS NULL THEN RAISE EXCEPTION '請選擇領件日。'; END IF;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('arc-fax-receipt:' || p_date::text,0));
  SELECT count(DISTINCT case_id)::integer + 1 INTO v_order FROM public.arc_fax_day_entries(p_date,p_case_id);
  -- Manual numbers and legacy gaps can occupy count+1. Never duplicate a printed number.
  WHILE EXISTS (SELECT 1 FROM public.arc_fax_day_entries(p_date,p_case_id) e WHERE e.receipt_order=v_order) LOOP
    v_order := v_order + 1;
  END LOOP;
  RETURN v_order;
END;
$$;
REVOKE ALL ON FUNCTION public.arc_next_fax_receipt_order(date,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.arc_next_fax_receipt_order(date,uuid) TO authenticated;

-- Save entry drafts without moving cases to the planned/picked-up stages.
-- Preserve existing receipt orders; report conflicts instead of silently renumbering.
CREATE OR REPLACE FUNCTION public.arc_save_fax_draft(p_case_id uuid, p_draft jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_case public.arc_cases%ROWTYPE;
  v_saved public.arc_cases%ROWTYPE;
  v_date date := NULLIF(p_draft->>'expected_pickup_date', '')::date;
  v_payment date := NULLIF(p_draft->>'payment_date', '')::date;
  v_fax date := NULLIF(p_draft->>'fax_date', '')::date;
  v_receipt text := btrim(coalesce(p_draft->>'receipt_no', ''));
  v_foreign text := btrim(coalesce(p_draft->>'foreign_no_last5', ''));
  v_count_text text := btrim(coalesce(p_draft->>'copy_count', ''));
  v_order_text text := nullif(btrim(p_draft->>'receipt_order'), '');
  v_last4 text := btrim(coalesce(p_draft->>'handler_last4', ''));
  v_count integer;
  v_order integer;
  v_old_card boolean := coalesce((p_draft->>'old_card_checked')::boolean, false);
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF v_actor IS NULL OR NOT public.is_staff_or_admin() THEN
    RAISE EXCEPTION '您沒有修改傳真領件資料的權限。' USING ERRCODE = '42501';
  END IF;
  IF v_date IS NULL OR v_payment IS NULL OR v_fax IS NULL THEN
    RAISE EXCEPTION '請填寫有效的收費日期、傳真日期及領件日。';
  END IF;
  IF v_count_text !~ '^[0-9]+$' THEN RAISE EXCEPTION '張數請輸入正整數。'; END IF;
  v_count := v_count_text::integer;
  IF v_count < 1 THEN RAISE EXCEPTION '張數請輸入正整數。'; END IF;
  IF v_order_text IS NOT NULL THEN
    IF v_order_text !~ '^[0-9]+$' THEN RAISE EXCEPTION '收據序號請輸入正整數。'; END IF;
    v_order := v_order_text::integer;
    IF v_order < 1 THEN RAISE EXCEPTION '收據序號請輸入正整數。'; END IF;
  END IF;
  IF char_length(v_foreign) > 5 OR v_foreign ~ '[[:space:]]' THEN RAISE EXCEPTION '外字五碼請輸入 5 碼，不含空白。'; END IF;
  IF v_last4 <> '' AND v_last4 !~ '^[0-9]{1,4}$' THEN RAISE EXCEPTION '經手人後四碼格式不正確。'; END IF;

  -- Serialize automatic allocation per pickup date across signed-in users.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('arc-fax-receipt:' || v_date::text, 0));
  SELECT * INTO v_case FROM public.arc_cases WHERE id = p_case_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR v_case.status NOT IN ('pending_pickup', 'not_received') THEN
    RAISE EXCEPTION '此案件已不在待填資料，請重新整理。';
  END IF;
  IF v_case.pickup_status = 'pending' AND EXISTS (
    SELECT 1 FROM public.fax_pickup_items WHERE case_id = p_case_id AND status = 'pending' AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION '此案件已加入預計領件，請重新整理。';
  END IF;

  -- Date changes start a new day's sequence, even if an older client sends the old number.
  IF v_case.expected_pickup_date IS DISTINCT FROM v_date THEN
    v_order := NULL;
  ELSE
    v_order := coalesce(v_order, v_case.receipt_order);
  END IF;
  IF coalesce(v_order, 0) <= 0 AND v_receipt <> '' AND char_length(v_foreign) = 5 THEN
    v_order := public.arc_next_fax_receipt_order(v_date, p_case_id);
  END IF;

  IF v_order > 0 AND EXISTS (
    SELECT 1 FROM public.arc_fax_day_entries(v_date, p_case_id) e WHERE e.receipt_order=v_order
  ) THEN
    RAISE EXCEPTION '此領件日的收據序號 % 已使用，請改填其他序號。', v_order;
  END IF;

  v_before := jsonb_build_object('payment_date', v_case.payment_date, 'receipt_no', v_case.receipt_no,
    'foreign_no_last5', v_case.foreign_no_last5, 'receipt_order', v_case.receipt_order, 'copy_count', v_case.copy_count,
    'expected_pickup_date', v_case.expected_pickup_date, 'fax_date', v_case.fax_date,
    'old_card_checked', v_case.old_card_checked, 'handler_last4', v_case.handler_last4);
  v_after := jsonb_build_object('payment_date', v_payment, 'receipt_no', v_receipt,
    'foreign_no_last5', v_foreign, 'receipt_order', v_order, 'copy_count', v_count,
    'expected_pickup_date', v_date, 'fax_date', v_fax, 'old_card_checked', v_old_card, 'handler_last4', v_last4);
  IF v_before = v_after THEN RETURN to_jsonb(v_case); END IF;

  UPDATE public.arc_cases SET payment_date = v_payment, receipt_no = v_receipt, foreign_no_last5 = v_foreign,
    receipt_order = v_order, copy_count = v_count, expected_pickup_date = v_date, fax_date = v_fax,
    old_card_checked = v_old_card, handler_last4 = v_last4, updated_by = v_actor
  WHERE id = p_case_id RETURNING * INTO v_saved;
  IF NOT FOUND THEN RAISE EXCEPTION '領件資料未儲存，請重新整理。'; END IF;
  INSERT INTO public.audit_logs(action_type, actor_id, actor_name, page_name, record_table, record_id, old_data, new_data)
  VALUES ('傳真領件資料儲存', v_actor, (SELECT display_name FROM public.profiles WHERE id = v_actor),
    '傳真/領件', 'arc_cases', p_case_id, v_before, v_after);
  RETURN to_jsonb(v_saved);
END;
$$;
REVOKE ALL ON FUNCTION public.arc_save_fax_draft(uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.arc_save_fax_draft(uuid, jsonb) TO authenticated;
COMMENT ON FUNCTION public.arc_save_fax_draft(uuid, jsonb) IS 'Staff/admin fax draft save with atomic per-date receipt sequence assignment; never changes case workflow status.';

-- The deployed legacy trigger also renumbered positive values on collision. Preserve
-- explicit values so a manual edit is identical on the entry screen and printed plan.
CREATE OR REPLACE FUNCTION public.assign_fax_pickup_receipt_order()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF NEW.status = 'pending' AND NEW.deleted_at IS NULL AND NEW.expected_pickup_date IS NOT NULL
    AND (NEW.receipt_order IS NULL OR NEW.receipt_order <= 0) THEN
    NEW.receipt_order := public.arc_next_fax_receipt_order(NEW.expected_pickup_date, NEW.case_id);
  END IF;
  RETURN NEW;
END;
$$;

-- Repair only the reported July-number carryover, if it is still the same unscheduled draft.
-- Existing printed records and the genuine July payment date remain unchanged.
DO $$
DECLARE v_case public.arc_cases%ROWTYPE; v_order integer;
BEGIN
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('arc-fax-receipt:2026-12-03',0));
  SELECT * INTO v_case FROM public.arc_cases
  WHERE id='1a04f30d-d5a7-45ee-8cd5-9781057e53c8' AND deleted_at IS NULL
    AND status='pending_pickup' AND receipt_order=36 AND expected_pickup_date='2026-12-03'
    AND receipt_no='13434' AND foreign_no_last5='14341'
    AND NOT EXISTS (SELECT 1 FROM public.fax_pickup_items f WHERE f.case_id=arc_cases.id AND f.status='pending' AND f.deleted_at IS NULL)
  FOR UPDATE;
  IF FOUND THEN
    SELECT count(DISTINCT case_id)::integer+1 INTO v_order FROM public.arc_fax_day_entries(v_case.expected_pickup_date,v_case.id);
    WHILE EXISTS (SELECT 1 FROM public.arc_fax_day_entries(v_case.expected_pickup_date,v_case.id) e WHERE e.receipt_order=v_order) LOOP
      v_order := v_order+1;
    END LOOP;
    UPDATE public.arc_cases SET receipt_order=v_order WHERE id=v_case.id;
    INSERT INTO public.audit_logs(action_type,actor_name,page_name,record_table,record_id,old_data,new_data)
    VALUES ('修正領件日收據序號','系統修正','傳真/領件','arc_cases',v_case.id,
      jsonb_build_object('expected_pickup_date',v_case.expected_pickup_date,'receipt_order',v_case.receipt_order),
      jsonb_build_object('expected_pickup_date',v_case.expected_pickup_date,'receipt_order',v_order));
  END IF;
END;
$$;
