import type { ArcCase, ApplicationItem } from '../types';
import { parseDateLoose, todayTaipei } from './date';

export type FaxDraft = {
  payment_date: string;
  receipt_no: string;
  foreign_no_last5: string;
  receipt_order: string;
  copy_count: string;
  expected_pickup_date: string;
  fax_date: string;
  old_card_checked: boolean;
  handler_last4: string;
};

export function hasFaxReceiptFields(draft: { receipt_no?: string | null; foreign_no_last5?: string | null }): boolean {
  const foreign = draft.foreign_no_last5?.trim() ?? '';
  return Boolean(draft.receipt_no?.trim()) && foreign.length === 5 && !/\s/.test(foreign);
}

export function faxDraftForCase(row: ArcCase, items: ApplicationItem[], defaultDate: string): FaxDraft {
  return {
    payment_date: row.payment_date ?? row.application_date ?? todayTaipei(),
    receipt_no: row.receipt_no ?? '',
    foreign_no_last5: row.foreign_no_last5 ?? '',
    receipt_order: hasFaxReceiptFields(row) && row.receipt_order ? String(row.receipt_order).padStart(3, '0') : '',
    copy_count: String(row.copy_count ?? 1),
    expected_pickup_date: row.receipt_no?.trim() || row.foreign_no_last5?.trim() || row.receipt_order || row.fax_date || row.pickup_status
      ? row.expected_pickup_date ?? defaultDate : defaultDate,
    fax_date: row.fax_date ?? todayTaipei(),
    old_card_checked: row.old_card_checked ?? Boolean(items.find((item) => item.id === row.application_item_id)?.requires_old_card),
    handler_last4: row.handler_last4 ?? ''
  };
}

export function positiveIntegerText(value: string): boolean {
  return /^\d+$/.test(value.trim()) && Number.isSafeInteger(Number(value)) && Number(value) > 0 && Number(value) <= 2147483647;
}

export function faxDraftError(draft: FaxDraft, requireComplete = false): string {
  if (!parseDateLoose(draft.payment_date)) return '請輸入有效的收費日期。';
  if (!parseDateLoose(draft.expected_pickup_date)) return '請選擇有效的領件日。';
  if (!parseDateLoose(draft.fax_date)) return '傳真日期格式不正確。';
  if (!positiveIntegerText(draft.copy_count)) return '張數請輸入正整數。';
  if (draft.receipt_order && !positiveIntegerText(draft.receipt_order)) return '收據序號請輸入正整數。';
  const foreign = draft.foreign_no_last5.trim();
  if (foreign.length > 5 || /\s/.test(foreign)) return '外字五碼請輸入 5 碼，不含空白。';
  if (draft.handler_last4 && !/^\d{1,4}$/.test(draft.handler_last4)) return '經手人後四碼請輸入最多 4 位數字。';
  if (requireComplete && !draft.receipt_no.trim()) return '請輸入收件編號。';
  if (requireComplete && foreign.length !== 5) return '請填齊外字五碼。';
  if (requireComplete && !positiveIntegerText(draft.receipt_order)) return '收據序號尚未完成，請稍候或重試儲存。';
  return '';
}
