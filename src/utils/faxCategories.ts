import type { ApplicationItem, ArcCase } from '../types';

export const faxCategories = [
  { key: 'general', label: '一般案件' },
  { key: 'mid', label: '中階居留證' },
  { key: 'bilingual', label: '雙語居留證' }
] as const;

type FaxCategory = (typeof faxCategories)[number];
type FaxSortRow = { caseRow: Partial<ArcCase>; appItem?: Pick<ApplicationItem, 'name'> };

export function faxCategory(item?: Pick<ApplicationItem, 'name'>): FaxCategory['key'] {
  const name = (item?.name ?? '').normalize('NFKC').replace(/\s/g, '');
  if (name === '中階居留證') return 'mid';
  if (name === '雙語居留證') return 'bilingual';
  return 'general';
}

function compareText(a: unknown, b: unknown) {
  const left = String(a ?? '').trim();
  const right = String(b ?? '').trim();
  if (!left || !right) return left ? -1 : right ? 1 : 0;
  return left.localeCompare(right, 'zh-Hant', { numeric: true });
}

function compareCases(a: Partial<ArcCase>, b: Partial<ArcCase>) {
  return compareText(a.payment_date || a.application_date, b.payment_date || b.application_date)
    || compareText(a.receipt_no, b.receipt_no)
    || compareText(a.foreign_no_last5, b.foreign_no_last5)
    || compareText(a.case_no, b.case_no)
    || compareText(a.id, b.id);
}

/** Presentation only: never change receipt orders, dates or the input array. */
export function groupFaxRows<T>(rows: T[], describe: (row: T) => FaxSortRow) {
  const described = rows.map((row) => ({ row, ...describe(row) }));
  return faxCategories.map((category) => {
    const members = described.filter((entry) => faxCategory(entry.appItem) === category.key)
      .sort((a, b) => compareCases(a.caseRow, b.caseRow));
    const copies = members.reduce((sum, entry) => {
      const count = Number(entry.caseRow.copy_count ?? 1);
      return sum + (Number.isInteger(count) && count > 0 ? count : 1);
    }, 0);
    return { ...category, rows: members.map((entry) => entry.row), copies };
  }).filter((group) => group.rows.length > 0);
}
