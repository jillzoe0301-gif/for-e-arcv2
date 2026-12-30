import type { ArcCase, ArcData } from '../types';
import { parseDateLoose } from './date';

export type ReceiptWord = { text: string; x: number; y: number };
export type ReceiptAssignment = { caseId: string; receiptNo: string };
export type ReceiptDraft = {
  key: string; source: string; page: number; externalNo: string; receiptStart: string; receiptEnd: string;
  amount: string; paymentDate: string; groupNo: string; people: string; text: string;
  method: 'text' | 'ocr'; reviewed: boolean; assignments: ReceiptAssignment[];
};
export type ReceiptImportMeta = { external_no: string; source: string; page: number; total: number; case_amount: number; imported_at: string };
export const compactReceiptText = (text: string) => text.normalize('NFKC').replace(/[\s\u200b]/g, '');

/** Coordinates are relative to page width/height, with the origin at top left. */
export function parseReceiptPage(words: ReceiptWord[], text: string, source: string, page: number, method: 'text' | 'ocr'): ReceiptDraft | null {
  const clean = compactReceiptText(text);
  if (!/自行收納款項|外字第/.test(clean)) return null;
  const externalNo = clean.match(/外字第([0-9]{8,20})號/)?.[1] ?? '';
  const payerWords = words.filter(w => w.x < .24 && w.y > .12 && w.y < .65 && /^\d{10,16}$/.test(compactReceiptText(w.text)));
  const payer = payerWords.map(w => compactReceiptText(w.text));
  const range = clean.match(/(\d{10,16})[~～〜至](\d{10,16})/);
  const receiptStart = payer[0] ?? range?.[1] ?? '';
  const receiptEnd = payer.at(-1) ?? range?.[2] ?? receiptStart;
  const payerY = payerWords.length ? payerWords.reduce((s, w) => s + w.y, 0) / payerWords.length : .22;
  const numericAmounts = words.filter(w => w.x > .44 && w.x < .57 && Math.abs(w.y - payerY) < .04)
    .map(w => compactReceiptText(w.text).replace(/,/g, '')).filter(t => /^\d+$/.test(t));
  const amount = numericAmounts.length === 1 ? numericAmounts[0] : '';
  const dateMatch = clean.match(/日期[:：]?(\d{2,4})年(\d{1,2})月(\d{1,2})日/);
  const paymentDate = dateMatch ? parseDateLoose(`${+dateMatch[1] < 1911 ? +dateMatch[1] + 1911 : +dateMatch[1]}-${dateMatch[2].padStart(2, '0')}-${dateMatch[3].padStart(2, '0')}`) ?? '' : '';
  const people = clean.match(/等(\d+)人/)?.[1] ?? (receiptStart && receiptStart === receiptEnd ? '1' : '');
  return { key: `${source}:${page}`, source, page, externalNo, receiptStart, receiptEnd, amount, paymentDate,
    groupNo: clean.match(/團號[:：]?(\d+)/)?.[1] ?? '', people, text, method, reviewed: method === 'text', assignments: [] };
}

export function eligibleReceiptCases(data: ArcData, mode: 'payment' | 'fax') {
  const planned = new Set(data.faxPickupItems.filter(p => p.status === 'pending' && !p.deleted_at).map(p => p.case_id));
  return data.cases.filter(c => !c.deleted_at && (mode === 'payment'
    ? c.status === 'pending_payment' && !c.payment_batch_id && !c.payment_account_id
    : ['pending_pickup', 'not_received'].includes(c.status) && !planned.has(c.id)));
}

export function suggestReceiptCases(receipt: ReceiptDraft, cases: ArcCase[]): ReceiptAssignment[] {
  // Multi-person ranges never imply the missing individual receipt numbers.
  if (receipt.people !== '1' || !receipt.receiptStart || receipt.receiptStart !== receipt.receiptEnd) return [];
  const exact = cases.filter(c => c.receipt_no === receipt.receiptStart);
  const group = receipt.groupNo ? cases.filter(c => c.group_no?.trim() === receipt.groupNo) : [];
  const text = compactReceiptText(receipt.text);
  const names = cases.filter(c => compactReceiptText(c.worker_name).length >= 2 && text.includes(compactReceiptText(c.worker_name)));
  const candidates = exact.length ? exact : group.length ? group : names;
  if (candidates.length !== 1) return [];
  const candidate = candidates[0];
  if (exact.length && group.length && !group.some(c => c.id === candidate.id)) return [];
  if (group.length && names.length && !names.some(c => c.id === candidate.id)) return [];
  return [{ caseId: candidate.id, receiptNo: receipt.receiptStart }];
}

export function receiptProblem(r: ReceiptDraft, cases: ArcCase[], allCases: ArcCase[]): string {
  if (!/^\d{8,20}$/.test(r.externalNo)) return '請核對右上角完整外字號碼';
  const previous = allCases.filter(c => c.receipt_import?.external_no === r.externalNo);
  if (previous.length) return '這張收據已帶入，請勿重複登錄';
  if (!parseDateLoose(r.paymentDate)) return '請核對收費日期';
  if (!/^\d+$/.test(r.amount) || !Number.isSafeInteger(+r.amount)) return '請核對收據金額';
  if (!/^\d+$/.test(r.people) || +r.people < 1 || +r.people !== r.assignments.length) return '請核對人數並選擇對應案件';
  if (new Set(r.assignments.map(a => a.caseId)).size !== r.assignments.length) return '同一案件不可重複選擇';
  if (!/^\d{10,16}$/.test(r.receiptStart) || !/^\d{10,16}$/.test(r.receiptEnd) || r.receiptStart.length !== r.receiptEnd.length || r.receiptStart > r.receiptEnd) return '請核對繳款人欄的起訖編號';
  const rows = r.assignments.map(a => cases.find(c => c.id === a.caseId));
  if (rows.some(c => !c)) return '案件狀態已變更，請重新配對';
  if (new Set(rows.map(c => c!.broker_id)).size !== 1) return '同張收據請選擇同一仲介的案件';
  if (r.assignments.some(a => !/^\d{10,16}$/.test(a.receiptNo) || a.receiptNo.length !== r.receiptStart.length || a.receiptNo < r.receiptStart || a.receiptNo > r.receiptEnd)) return '每位工人需有起訖範圍內的完整收件編號';
  if (new Set(r.assignments.map(a => a.receiptNo)).size !== r.assignments.length) return '不同人員不可填入相同收件編號';
  const numbers = r.assignments.map(a => a.receiptNo).sort();
  if (numbers[0] !== r.receiptStart || numbers.at(-1) !== r.receiptEnd) return '人員收件編號未涵蓋收據起訖，請核對明細';
  if (rows.some(c => c!.receipt_import)) return '此案件已有收據匯入紀錄，請人工核對';
  if (rows.some(c => c!.payment_batch_id && c!.payment_date !== r.paymentDate)) return '收據日期與已登錄繳費日期不同，請先人工核對';
  if (rows.some((c, i) => (c!.receipt_no && c!.receipt_no !== r.assignments[i].receiptNo) || (c!.foreign_no_last5 && c!.foreign_no_last5 !== r.externalNo.slice(-5)))) return '與案件已有編號不同，請先人工核對';
  if (rows.reduce((sum, c) => sum + Number(c!.amount), 0) !== +r.amount) return '金額不符，請先修正案件金額或收據辨識值';
  if (!r.reviewed) return '掃描辨識結果請先勾選已核對';
  return '';
}
