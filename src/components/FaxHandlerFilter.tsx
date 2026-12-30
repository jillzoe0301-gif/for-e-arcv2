import type { ArcCase } from '../types';
import { staffFullName } from '../utils/personNames';

export function faxHandlerName(row: Pick<ArcCase, 'handler_name'>): string {
  return staffFullName(row.handler_name) || '未指定';
}

export function FaxHandlerFilter({ rows, handlers, value, disabled, onChange }: {
  rows: ArcCase[]; handlers: string[]; value: string; disabled: boolean; onChange: (value: string) => void;
}) {
  // Counts follow the current search/date, before the administrative filter is applied.
  const counts = new Map<string, number>();
  const uniqueRows = [...new Map(rows.map((row) => [row.id, row])).values()];
  for (const row of uniqueRows) {
    const name = faxHandlerName(row);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const options = [...new Set([...handlers, ...counts.keys(), ...(value ? [value] : [])])];
  const shown = value ? counts.get(value) ?? 0 : uniqueRows.length;
  return <div className="fax-handler-filter">
    <div className="fax-handler-buttons" role="group" aria-label="送件行政篩選">
      <span className="fax-handler-filter-label">送件行政</span>
      <button type="button" aria-pressed={!value} disabled={disabled} onClick={() => onChange('')}>全部 <span>{uniqueRows.length}</span></button>
      {options.map((name) => <button key={name} type="button" aria-pressed={value === name} disabled={disabled} onClick={() => onChange(name)}>{name} <span>{counts.get(name) ?? 0}</span></button>)}
      {value ? <button className="fax-clear-handler" type="button" disabled={disabled} onClick={() => onChange('')}>清除行政篩選</button> : null}
    </div>
    <div className="workflow-sr-only">
      <span role="status">目前顯示{value ? <> <strong>{value}</strong> 的案件</> : '全部案件'}，共 {shown} 件</span>
    </div>
  </div>;
}
