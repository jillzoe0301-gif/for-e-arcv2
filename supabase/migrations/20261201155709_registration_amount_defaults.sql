-- A missing default explicitly requires manual entry; historical cases are unchanged.
ALTER TABLE public.application_items ALTER COLUMN default_amount DROP NOT NULL;
COMMENT ON COLUMN public.application_items.default_amount IS 'Default registration amount; NULL requires manual entry, 0 is an explicit zero amount.';

DO $$
DECLARE
  item record;
  new_amount numeric;
  updated_item jsonb;
BEGIN
  IF (SELECT count(*) FROM public.application_items WHERE deleted_at IS NULL AND name IN ('新入境展延（卡式）', '續聘展延', '承接展延', '中階居留證', '雙語居留證')) <> 5 THEN
    RAISE EXCEPTION 'Expected all five application items before changing defaults';
  END IF;
  FOR item IN SELECT * FROM public.application_items WHERE deleted_at IS NULL AND name IN ('新入境展延（卡式）', '續聘展延', '承接展延', '中階居留證', '雙語居留證') FOR UPDATE LOOP
    new_amount := CASE item.name WHEN '新入境展延（卡式）' THEN 2000 WHEN '續聘展延' THEN 3000 ELSE NULL END;
    IF item.default_amount IS DISTINCT FROM new_amount THEN
      UPDATE public.application_items SET default_amount = new_amount, updated_at = now() WHERE id = item.id RETURNING to_jsonb(application_items.*) INTO updated_item;
      INSERT INTO public.audit_logs (action_type, actor_name, page_name, record_table, record_id, old_data, new_data, reason)
      VALUES ('修改', 'Codex（依使用者指示）', '送件項目設定', 'application_items', item.id, to_jsonb(item), updated_item, '依使用者確認更新金額：卡式 2000、續聘 3000；承接、中階及雙語改手動輸入。');
    END IF;
  END LOOP;
END $$;
