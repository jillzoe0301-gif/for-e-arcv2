import { useState } from 'react';
import type { ArcCase, ArcData, PickupRecord, PickupRecordItem, Profile } from '../types';
import { formatDate } from '../utils/date';
import { canDeletePickupRecord } from '../utils/permissions';
import { historyCopyCount, pickupHistoryEntries } from '../utils/pickupHistory';

type Props = {
  data: ArcData; profile: Profile | null; busy: boolean;
  onPrintFax: (record: PickupRecord) => void;
  onPrintSignature: (record: PickupRecord) => void;
  onPrintSignatures: (records: PickupRecord[]) => void;
  onDelete: (record: PickupRecord) => void;
  onNotReceived: (entry: { recordItem: PickupRecordItem; caseRow: ArcCase }) => void;
};

export function PickupRecordHistory({ data, profile, busy, onPrintFax, onPrintSignature, onPrintSignatures, onDelete, onNotReceived }: Props) {
  const [expandedDates, setExpandedDates] = useState<Set<string>>(new Set());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  function selectRecords(records: PickupRecord[], checked: boolean) {
    setSelectedIds((current) => {
      const next = new Set(current);
      records.forEach((record) => { if (checked) next.add(record.id); else next.delete(record.id); });
      return next;
    });
  }
  const groups = new Map<string, PickupRecord[]>();
  for (const record of data.pickupRecords.filter((row) => !row.deleted_at)) {
    const records = groups.get(record.pickup_date) ?? [];
    records.push(record); groups.set(record.pickup_date, records);
  }
  const days = [...groups].sort(([a], [b]) => b.localeCompare(a));
  return <section className="card full-width-card fax-history" aria-label="領件紀錄">
    <h2>傳真領件紀錄</h2>
    <p className="fax-history-help">展開日期後，可勾選不同批次，一次列印當天簽收單。</p>
    {!days.length ? <p className="fax-empty">目前沒有傳真領件紀錄</p> : null}
    {days.map(([date, records]) => {
      const batches = records.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.record_no.localeCompare(a.record_no)).map((record) => ({ record, entries: pickupHistoryEntries(data, record) }));
      const entries = batches.flatMap((batch) => batch.entries);
      const uniqueCases = new Map<string, (typeof entries)[number]>();
      for (const entry of entries) {
        if (!uniqueCases.has(entry.recordItem.case_id)) uniqueCases.set(entry.recordItem.case_id, entry);
      }
      const count = uniqueCases.size;
      const copies = [...uniqueCases.values()].reduce((sum, entry) => sum + historyCopyCount(entry), 0);
      const missing = batches.reduce((sum, batch) => sum + Math.max(0, batch.record.case_count - batch.entries.length), 0);
      const selected = records.filter((record) => selectedIds.has(record.id));
      return <details className="fax-history-day" key={date} open={expandedDates.has(date)} onToggle={(event) => {
        const open = event.currentTarget.open;
        setExpandedDates((current) => { if (current.has(date) === open) return current; const next = new Set(current); if (open) next.add(date); else next.delete(date); return next; });
      }}>
        <summary aria-label={`${formatDate(date)} 領件明細`}>
          <strong>{formatDate(date)}</strong><span className="fax-history-count">當天 {count} 件 · {copies} 張</span><span>{records.length} 批紀錄</span><span className="fax-history-toggle" aria-hidden="true"><span>展開明細</span><span>收合明細</span></span>
        </summary>
        {expandedDates.has(date) ? <div className="fax-bulk-toolbar fax-history-selection">
          <label className="fax-check-label"><input type="checkbox" aria-label={`${formatDate(date)} 全選當天批次`} checked={selected.length === records.length} ref={(node) => { if (node) node.indeterminate = selected.length > 0 && selected.length < records.length; }} onChange={(event) => selectRecords(records, event.target.checked)} />全選當天批次</label>
          <span>已選 {selected.length} 批</span>
          <button type="button" className="primary-button" disabled={!selected.length} onClick={() => onPrintSignatures(selected)}>合併列印簽收單（{selected.length} 批）</button>
          <small>依承辦彙整；同一案件不重複列印</small>
        </div> : null}
        {missing ? <p className="fax-history-help">有 {missing} 筆歷史明細未留存，以上件數依可核對明細計算。</p> : null}
        {expandedDates.has(date) ? batches.map(({ record, entries: rows }) => <div className="fax-history-batch" key={record.id}>
          <div className="fax-history-batch-heading">
            <div><label className="fax-check-label"><input type="checkbox" aria-label={`選取批次 ${record.record_no}`} checked={selectedIds.has(record.id)} onChange={(event) => selectRecords([record], event.target.checked)} /><strong>{record.record_no}</strong></label><span>本批 {record.case_count} 件 · {record.total_copy_count ?? rows.reduce((sum, entry) => sum + historyCopyCount(entry), 0)} 張</span><small>{record.created_by_name || '—'} · 建立於 {formatDate(record.created_at)}</small></div>
            <div className="action-stack horizontal compact-actions"><button className="secondary-button mini" onClick={() => onPrintFax(record)}>補印傳真領件單</button><button className="secondary-button mini" onClick={() => onPrintSignature(record)}>列印簽收單</button>{canDeletePickupRecord(profile?.role) ? <button className="danger-link" disabled={busy} onClick={() => onDelete(record)}>刪除</button> : null}</div>
          </div>
          <div className="table-wrap"><table className="data-table fax-history-table" aria-label={`${record.record_no} 案件明細`}>
            <thead><tr>{['收據序號','雇主／工人','收件編號','外字五碼','張數','送件承辦','本次結果','操作'].map((title) => <th key={title}>{title}</th>)}</tr></thead>
            <tbody>{rows.map((entry) => <tr key={entry.recordItem.id}>
              <td><strong className="fax-history-order">{entry.display.receipt_order ? String(entry.display.receipt_order).padStart(3, '0') : '未留存'}</strong></td>
              <td><div className="fax-person"><span>{entry.display.employer_name || '—'}</span><strong>{entry.display.worker_name || '案件資料已移除'}</strong></div></td>
              <td>{entry.display.receipt_no || '—'}</td><td>{entry.display.foreign_no_last5 || '—'}</td><td>{historyCopyCount(entry)} 張</td><td>{entry.display.handler_name || '—'}</td>
              <td><span className={`fax-entry-status ${entry.recordItem.status === 'not_received' ? 'incomplete' : 'complete'}`}>{entry.recordItem.status === 'not_received' ? '本次未領到' : entry.recordItem.status === 'picked_up' ? '已領件' : '待領件'}</span></td>
              <td>{entry.recordItem.status !== 'not_received' && entry.caseRow && (!entry.caseRow.pickup_record_id || entry.caseRow.pickup_record_id === record.id) ? <button className="danger-link" disabled={busy} onClick={() => onNotReceived({ recordItem: entry.recordItem, caseRow: entry.caseRow! })}>本次未領到</button> : '—'}</td>
            </tr>)}</tbody>
          </table></div>
          {!rows.length ? <p className="fax-empty">此批沒有可顯示的案件明細</p> : null}
        </div>) : null}
      </details>;
    })}
  </section>;
}

