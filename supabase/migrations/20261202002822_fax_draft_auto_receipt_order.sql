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

  v_order := coalesce(v_order, v_case.receipt_order);
  IF coalesce(v_order, 0) <= 0 AND v_receipt <> '' AND char_length(v_foreign) = 5 THEN
    SELECT coalesce(max(orders.receipt_order), 0) + 1 INTO v_order FROM (
      SELECT receipt_order FROM public.arc_cases WHERE expected_pickup_date = v_date AND deleted_at IS NULL
      UNION ALL
      SELECT receipt_order FROM public.fax_pickup_items WHERE expected_pickup_date = v_date AND deleted_at IS NULL AND status <> 'cancelled'
    ) AS orders;
  END IF;

  IF v_order > 0 AND (
    EXISTS (SELECT 1 FROM public.fax_pickup_items WHERE expected_pickup_date = v_date AND receipt_order = v_order
      AND case_id <> p_case_id AND status = 'pending' AND deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM public.arc_cases WHERE expected_pickup_date = v_date AND receipt_order = v_order
      AND id <> p_case_id AND status IN ('pending_pickup','not_received') AND deleted_at IS NULL)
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
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('arc-fax-receipt:' || NEW.expected_pickup_date::text, 0));
    SELECT coalesce(max(orders.receipt_order), 0) + 1 INTO NEW.receipt_order FROM (
      SELECT receipt_order FROM public.arc_cases WHERE expected_pickup_date = NEW.expected_pickup_date AND deleted_at IS NULL
      UNION ALL
      SELECT receipt_order FROM public.fax_pickup_items WHERE expected_pickup_date = NEW.expected_pickup_date
        AND deleted_at IS NULL AND status <> 'cancelled' AND id IS DISTINCT FROM NEW.id
    ) AS orders;
  END IF;
  RETURN NEW;
END;
$$;
