import { useEffect, useRef, useState } from 'react';
import { importReceiptDrafts } from '../api/repository';
import type { ArcData } from '../types';
import { nextWeekThursday } from '../utils/date';
import { faxCategory } from '../utils/faxCategories';
import { eligibleReceiptCases, receiptProblem, suggestReceiptCases, type ReceiptDraft } from '../utils/receiptImport';
import { Modal } from './Modal';

export function ReceiptPdfImport({ data, mode, compact = false, disabled = false, beforeImport, onImported }: {
  data: ArcData; mode: 'payment' | 'fax'; disabled?: boolean;
  compact?: boolean;
  beforeImport?: () => Promise<boolean>; onImported: (ids: string[], date: string) => Promise<void>;
}) {
  const input = useRef<HTMLInputElement>(null), abort = useRef<AbortController | null>(null), lock = useRef(false);
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [error, setError] = useState(''), [rows, setRows] = useState<ReceiptDraft[]>([]), [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState(''), [pickupDate, setPickupDate] = useState(nextWeekThursday());
  const [notice, setNotice] = useState(''), [fileUrl, setFileUrl] = useState('');
  const [transactionTotal, setTransactionTotal] = useState<number | null>(null);
  const eligible = eligibleReceiptCases(data, mode);
  const problems = rows.map(r => receiptProblem(r, eligible, data.cases)
    || (rows.filter(x => x.externalNo === r.externalNo).length > 1 ? 'PDF 內有重複收據，請只保留一張' : ''));
  const chosen = rows.filter((r, i) => selected.includes(r.key) && !problems[i]);
  const ids = chosen.flatMap(r => r.assignments.map(a => a.caseId));
  const duplicatedCases = new Set(ids).size !== ids.length;
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => () => { if (fileUrl) URL.revokeObjectURL(fileUrl); }, [fileUrl]);
  function patch(key: string, values: Partial<ReceiptDraft>) { setRows(current => current.map(r => r.key === key ? { ...r, ...values } : r)); }
  async function read(file?: File) {
    if (!file || lock.current) return;
    lock.current = true; setBusy(true); setOpen(true); setRows([]); setSelected([]); setError(''); setNotice(''); setTransactionTotal(null);
    setFileUrl(URL.createObjectURL(file)); abort.current = new AbortController();
    try {
      const { readReceiptPdf } = await import('../utils/readReceiptPdf');
      const result = await readReceiptPdf(file, setMessage, abort.current.signal);
      if (abort.current.signal.aborted) return;
      const drafts = result.receipts.map(r => ({ ...r, assignments: suggestReceiptCases(r, eligible) }));
      setRows(drafts); setTransactionTotal(result.transactionTotal);
      setNotice(`共 ${result.pages} 頁，辨識 ${drafts.length} 張收據。${result.skipped.length ? `第 ${result.skipped.join('、')} 頁未列為收據（可能為交易結果或清單，請核對原檔）。` : ''}${result.unreadable.length ? `第 ${result.unreadable.join('、')} 頁未能辨識，請改用手動登錄或較清晰的 PDF。` : ''}`);
      if (!drafts.length) setError('沒有辨識到收據。可保留此視窗查看原檔，或返回手動登錄。');
    } catch (e) { setError(e instanceof Error ? e.message : 'PDF 讀取失敗，請確認檔案未加密或損壞。'); }
    finally { setBusy(false); lock.current = false; setMessage(''); if (input.current) input.current.value = ''; }
  }
  async function apply() {
    if (lock.current || !chosen.length || duplicatedCases || !pickupDate) return;
    lock.current = true; setBusy(true); setError('');
    try {
      if (beforeImport && !await beforeImport()) throw new Error('請先完成頁面中尚未儲存的資料。');
      const result = await importReceiptDrafts(chosen, mode, pickupDate);
      // Clear completed selections before refreshing: a network retry cannot submit them again.
      setSelected([]); setNotice(`已帶入 ${result.case_ids.length} 筆。${mode === 'payment' ? '請在下方人工選擇帳號並完成繳費登錄；尚未扣款。' : '收件資料已儲存，序號依領件日帶入。'}`);
      await onImported(result.case_ids, chosen[0].paymentDate);
    } catch (e) { setError(e instanceof Error ? e.message : '帶入失敗，請重新整理後核對是否已完成。'); }
    finally { setBusy(false); lock.current = false; }
  }
  return <>
    <div className={`receipt-import-entry${compact ? ' receipt-import-compact' : ''}`}>
      {!compact ? <div><strong>手動登錄 / 收據帶入</strong><span>可照常填寫，或上傳整包 PDF 自動核對。</span></div> : null}
      <button className="secondary-button" type="button" disabled={disabled || busy} onClick={() => input.current?.click()}>上傳收據 PDF</button>
      <input ref={input} type="file" accept="application/pdf,.pdf" hidden aria-label="上傳收據 PDF 檔案" onChange={e => void read(e.target.files?.[0])} />
    </div>
    {open ? <Modal width="lg" title="收據辨識與核對" onClose={() => { if (!busy) setOpen(false); }}>
      <div className="receipt-import-review">
        {busy ? <p role="status">{message || '正在儲存核對結果…'}</p> : null}
        {notice ? <p className="receipt-import-notice" role="status">{notice}</p> : null}
        {error ? <p className="receipt-import-error" role="alert">{error}</p> : null}
        <div className="receipt-import-tools">
          <label>預設領件日<input type="date" value={pickupDate} disabled={busy} onChange={e => setPickupDate(e.target.value)} /></label>
          <span>保留案件已有的領件日；未填時使用此日期。</span>
          {fileUrl ? <a href={fileUrl} target="_blank" rel="noreferrer">查看整包原始 PDF</a> : null}
          <button className="secondary-button" disabled={busy} onClick={() => setSelected(rows.filter((_, i) => !problems[i]).map(r => r.key))}>勾選核對相符</button>
          <button className="ghost-button" disabled={busy} onClick={() => setSelected([])}>取消勾選</button>
        </div>
        {transactionTotal !== null ? <p className={rows.reduce((s, r) => s + Number(r.amount || 0), 0) === transactionTotal ? 'receipt-match' : 'receipt-import-error'}>交易頁金額 {transactionTotal.toLocaleString()} 元 ／ 收據合計 {rows.reduce((s, r) => s + Number(r.amount || 0), 0).toLocaleString()} 元（僅核對已辨識的收據）</p> : null}
        <div className="receipt-review-list">{rows.map((r, index) => {
          const matches = r.assignments.map(a => data.cases.find(c => c.id === a.caseId)).filter(Boolean);
          const total = matches.reduce((sum, c) => sum + Number(c!.amount || 0), 0);
          const category = matches.length === 1 ? faxCategory(data.applicationItems.find(a => a.id === matches[0]!.application_item_id)) : 'general';
          const problem = problems[index];
          return <article key={r.key} className={`receipt-review-card category-${category}`}>
            <div className="receipt-review-summary">
              <input type="checkbox" aria-label={`選取第 ${r.page} 頁收據`} checked={selected.includes(r.key) && !problem} disabled={busy || Boolean(problem)} onChange={e => setSelected(s => e.target.checked ? [...s, r.key] : s.filter(k => k !== r.key))} />
              <strong>第 {r.page} 頁</strong><span>{r.paymentDate || '日期待確認'}</span><span>外字五碼 <b>{r.externalNo.slice(-5) || '未辨識'}</b></span>
              <span>{matches.map(c => `${c!.employer_name}／${c!.worker_name}`).join('、') || '待配對案件'}</span>
              <span>收據 <b>{r.amount ? Number(r.amount).toLocaleString() : '未辨識'}</b> ／ 系統 <b>{matches.length ? total.toLocaleString() : '—'}</b> 元</span>
              {matches.length && /^\d+$/.test(r.amount) && total !== +r.amount ? <span className="receipt-amount-error">差額 {(+r.amount - total).toLocaleString()} 元</span> : null}
              <span className={problem.startsWith('金額') ? 'receipt-amount-error' : problem ? 'receipt-review-warning' : 'receipt-match'}>{problem || '核對相符'}</span>
            </div>
            <details><summary>核對 / 修改 / 配對多人案件</summary>
              <div className="receipt-edit-fields">
                {([['externalNo','完整外字號碼'],['receiptStart','收件起號'],['receiptEnd','收件訖號'],['paymentDate','收費日期'],['amount','收據總金額'],['people','收據人數'],['groupNo','團號']] as const).map(([key, label]) => <label key={key}>{label}<input aria-label={`第 ${r.page} 頁${label}`} type={key === 'paymentDate' ? 'date' : 'text'} value={r[key]} disabled={busy} onChange={e => patch(r.key, { [key]: e.target.value.normalize('NFKC').trim() })} /></label>)}
              </div>
              {r.method === 'ocr' ? <p>掃描版收費日期請對照原收據填寫，避免數字誤讀。</p> : null}
              <p>多人收據請逐人選擇案件並填入各自收件編號；不會依起訖編號猜測中間號碼。系統金額不會被收據覆蓋。</p>
              <label>尋找案件<input value={search} onChange={e => setSearch(e.target.value)} placeholder="姓名、雇主、團號或案件編號" /></label>
              <div className="receipt-case-options">{eligible.filter(c => r.assignments.some(a => a.caseId === c.id) || (search && `${c.worker_name} ${c.employer_name} ${c.group_no} ${c.case_no}`.includes(search.trim()))).slice(0, 80).map(c => {
                const assigned = r.assignments.find(a => a.caseId === c.id);
                const item = data.applicationItems.find(a => a.id === c.application_item_id);
                return <div key={c.id} className={`receipt-case-option category-${faxCategory(item)}`}>
                  <label><input type="checkbox" checked={Boolean(assigned)} disabled={busy} onChange={e => patch(r.key, { assignments: e.target.checked ? [...r.assignments, { caseId: c.id, receiptNo: c.receipt_no || (r.people === '1' ? r.receiptStart : '') }] : r.assignments.filter(a => a.caseId !== c.id) })} />{c.employer_name}／{c.worker_name} · {c.case_no} · {c.handler_name} · {item?.name} · {Number(c.amount).toLocaleString()} 元</label>
                  {assigned ? <input aria-label={`第 ${r.page} 頁 ${c.worker_name} 收件編號`} value={assigned.receiptNo} disabled={busy} placeholder="此人的完整收件編號" onChange={e => patch(r.key, { assignments: r.assignments.map(a => a.caseId === c.id ? { ...a, receiptNo: e.target.value.normalize('NFKC').trim() } : a) })} /> : null}
                </div>;
              })}</div>
              {r.method === 'ocr' ? <label className="receipt-reviewed"><input type="checkbox" checked={r.reviewed} disabled={busy} onChange={e => patch(r.key, { reviewed: e.target.checked })} />已對照原收據，確認日期、編號、金額與人數</label> : null}
              <div className="receipt-detail-actions"><a href={`${fileUrl}#page=${r.page}`} target="_blank" rel="noreferrer">查看本頁收據</a><button className="ghost-button" disabled={busy} onClick={() => setRows(s => s.filter(x => x.key !== r.key))}>移除此頁</button></div>
            </details>
          </article>;
        })}</div>
        {duplicatedCases ? <p className="receipt-import-error">同一案件被選入不同收據，請先修正配對。</p> : null}
        <div className="receipt-import-footer"><span>已選 {chosen.length} 張收據 · {ids.length} 筆案件。{mode === 'payment' ? '帶入後仍須人工選擇繳費帳號。' : '確認後儲存收件資料。'}</span><button className="primary-button" disabled={busy || disabled || !chosen.length || duplicatedCases || !pickupDate} onClick={() => void apply()}>確認帶入 {ids.length} 筆</button></div>
      </div>
    </Modal> : null}
  </>;
}
