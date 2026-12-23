import type { ArcCase, ArcData, PickupRecord, PickupRecordItem } from '../types';

export type PickupHistoryEntry = { recordItem: PickupRecordItem; caseRow?: ArcCase; display: Partial<ArcCase> };

export function pickupHistoryEntries(data: ArcData, record: PickupRecord): PickupHistoryEntry[] {
  return data.pickupRecordItems.filter((item) => item.record_id === record.id).map((recordItem) => {
    const caseRow = data.cases.find((row) => row.id === recordItem.case_id);
    // The stored snapshot is the source of truth, including deliberately unknown values.
    if (recordItem.snapshot) return { recordItem, caseRow, display: recordItem.snapshot };
    const plan = data.faxPickupItems.filter((row) => row.case_id === recordItem.case_id && !row.deleted_at && row.status !== 'cancelled' && row.expected_pickup_date === record.pickup_date)
      .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))[0];
    return { recordItem, caseRow, display: { ...caseRow, ...(plan ? { receipt_order: plan.receipt_order, receipt_no: plan.receipt_no, foreign_no_last5: plan.foreign_no_last5, copy_count: plan.copy_count } : {}) } };
  }).sort((a, b) => (a.display.receipt_order ?? Number.MAX_SAFE_INTEGER) - (b.display.receipt_order ?? Number.MAX_SAFE_INTEGER) || a.recordItem.id.localeCompare(b.recordItem.id));
}

export function historyCopyCount(entry: PickupHistoryEntry) {
  const count = Number(entry.display.copy_count ?? 1);
  return Number.isInteger(count) && count > 0 ? count : 1;
}

/** Combine the selected day's batches; a repeated case uses its newest snapshot. */
export function pickupSignatureEntries(data: ArcData, records: PickupRecord[]): PickupHistoryEntry[] {
  const unique = new Map<string, PickupHistoryEntry>();
  for (const record of [...records].sort((a, b) => b.created_at.localeCompare(a.created_at) || b.record_no.localeCompare(a.record_no))) {
    for (const entry of pickupHistoryEntries(data, record)) {
      if (!unique.has(entry.recordItem.case_id)) unique.set(entry.recordItem.case_id, entry);
    }
  }
  return [...unique.values()].sort((a, b) => (a.display.receipt_order ?? Number.MAX_SAFE_INTEGER) - (b.display.receipt_order ?? Number.MAX_SAFE_INTEGER) || a.recordItem.case_id.localeCompare(b.recordItem.case_id));
}

