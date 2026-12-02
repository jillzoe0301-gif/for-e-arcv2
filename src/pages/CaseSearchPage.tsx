import { Fragment, useMemo, useState } from 'react';
import { deleteArcCase, updateCaseFromCaseSearch } from '../api/repository';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/PageHeader';
import { SearchInput } from '../components/SearchInput';
import { CaseStatusBadge } from '../components/StatusBadge';
import { useToast } from '../context/ToastContext';
import type { ArcCase, ArcData, CaseStatus, Profile } from '../types';
import { addDays, formatDate, parseDateLoose, todayTaipei } from '../utils/date';
import { formatMoney, parseMoney } from '../utils/number';
import { canDeleteData } from '../utils/permissions';
import { rowMatchesKeyword } from '../utils/search';
import { staffFullName, staffSearchNames } from '../utils/personNames';
import { caseStatusLabels } from '../utils/status';

type CaseEditForm = {
  handler_name: string;
  broker_id: string;
  employer_name: string;
  worker_name: string;
  entry_date: string;
  application_date: string;
  group_no: string;
  application_item_id: string;
  amount: string;
  copy_count: string;
  payment_date: string;
  receipt_no: string;
  foreign_no_last5: string;
  handler_last4: string;
  old_card_checked: boolean;
  receipt_order: string;
  expected_pickup_date: string;
  note: string;
};

function toEditForm(row: ArcCase): CaseEditForm {
  return {
    handler_name: row.handler_name ?? '',
    broker_id: row.broker_id ?? '',
    employer_name: row.employer_name ?? '',
    worker_name: row.worker_name ?? '',
    entry_date: row.entry_date ?? '',
    application_date: row.application_date ?? '',
    group_no: row.group_no ?? '',
    application_item_id: row.application_item_id ?? '',
    amount: String(row.amount ?? 0),
    copy_count: String(row.copy_count ?? 1),
    payment_date: row.payment_date ?? '',
    receipt_no: row.receipt_no ?? '',
    foreign_no_last5: row.foreign_no_last5 ?? '',
    handler_last4: row.handler_last4 ?? '',
    old_card_checked: Boolean(row.old_card_checked),
    receipt_order: row.receipt_order === null || row.receipt_order === undefined ? '' : String(row.receipt_order),
    expected_pickup_date: row.pickup_date ?? row.expected_pickup_date ?? '',
    note: row.note ?? ''
  };
}

const MAIN_STATUSES: CaseStatus[] = ['pending_payment', 'paid', 'pending_pickup', 'completed'];
const OTHER_STATUSES = (Object.keys(caseStatusLabels) as CaseStatus[]).filter((value) => !MAIN_STATUSES.includes(value));
type DateFilter = 'all' | 'today' | 'month' | 'lastMonth' | 'custom';
function displayDate(value?: string | null) { return formatDate(value).replace(/-/g, '/'); }
function displayValue(value?: string | null, placeholder = '未填') {
  const filled = Boolean(value?.trim());
  return <span className={filled ? undefined : 'case-query-empty-value'}>{filled ? value : placeholder}</span>;
}

export function CaseSearchPage({ data, profile, reload }: { data: ArcData; profile: Profile | null; reload: () => Promise<void> }) {
  const { pushToast } = useToast();
  const [keyword, setKeyword] = useState('');
  const [status, setStatus] = useState<CaseStatus | ''>('');
  const [handlerFilter, setHandlerFilter] = useState('');
  const [sortByEmployer, setSortByEmployer] = useState(false);
  const [editingCase, setEditingCase] = useState<ArcCase | null>(null);
  const [editForm, setEditForm] = useState<CaseEditForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sortDirection, setSortDirection] = useState<'desc' | 'asc'>('desc');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [actionCase, setActionCase] = useState<ArcCase | null>(null);
  const [searchGeneration, setSearchGeneration] = useState(0);
  const today = todayTaipei();
  const dateRange = useMemo(() => {
    if (dateFilter === 'today') return [today, today];
    if (dateFilter === 'month') return [today.slice(0, 7) + '-01', addDays(addDays(today.slice(0, 7) + '-01', 32).slice(0, 7) + '-01', -1)];
    if (dateFilter === 'lastMonth') {
      const end = addDays(today.slice(0, 7) + '-01', -1);
      return [end.slice(0, 7) + '-01', end];
    }
    return dateFilter === 'custom' ? [dateFrom, dateTo] : ['', ''];
  }, [dateFilter, dateFrom, dateTo, today]);
  const invalidDateRange = Boolean(dateRange[0] && dateRange[1] && dateRange[0] > dateRange[1]);


  const latestFaxPlanByCaseId = useMemo(() => {
    const map = new Map<string, (typeof data.faxPickupItems)[number]>();
    (data.faxPickupItems ?? [])
      .filter((item) => !item.deleted_at)
      .forEach((item) => {
        const current = map.get(item.case_id);
        const currentKey = current ? `${current.expected_pickup_date ?? ''}|${current.created_at ?? ''}` : '';
        const nextKey = `${item.expected_pickup_date ?? ''}|${item.created_at ?? ''}`;
        if (!current || nextKey >= currentKey) map.set(item.case_id, item);
      });
    return map;
  }, [data.faxPickupItems]);

  const handlerOptions = useMemo(() => Array.from(new Set(
    data.cases
      .filter((row) => !row.deleted_at)
      .map((row) => staffFullName(row.handler_name))
      .filter(Boolean)
  )).sort((a, b) => a.localeCompare(b, 'zh-Hant')), [data.cases]);

  // Status counts share the search, handler and date filters, but not the selected status.
  const matchingRows = useMemo(() => data.cases
      .filter((caseRow) => !caseRow.deleted_at)
      .filter((caseRow) => !handlerFilter || staffFullName(caseRow.handler_name) === handlerFilter)
      .filter((caseRow) => {
        if (invalidDateRange) return false;
        if (!dateRange[0] && !dateRange[1]) return true;
        const date = parseDateLoose(caseRow.application_date);
        return Boolean(date && (!dateRange[0] || date >= dateRange[0]) && (!dateRange[1] || date <= dateRange[1]));
      })
      .filter((caseRow) => {
        const faxPlan = latestFaxPlanByCaseId.get(caseRow.id);
        return rowMatchesKeyword(keyword, [
          caseRow.case_no,
          caseRow.employer_name,
          caseRow.worker_name,
          caseRow.group_no,
          data.applicationItems.find((item) => item.id === caseRow.application_item_id)?.name,
          caseRow.receipt_no,
          faxPlan?.receipt_no,
          caseRow.foreign_no_last5,
          faxPlan?.foreign_no_last5,
          caseRow.handler_last4,
          faxPlan?.handler_last4,
          caseRow.copy_count,
          ...staffSearchNames(caseRow.handler_name),
          ...staffSearchNames(paymentHandlerName(caseRow)),
          caseRow.note,
          caseRow.old_card_checked ? '舊卡' : ''
        ]);
      }), [data.applicationItems, data.batches, data.cases, handlerFilter, keyword, latestFaxPlanByCaseId, dateRange, invalidDateRange]);

  const statusCounts = useMemo(() => {
    const counts = new Map<CaseStatus, number>();
    matchingRows.forEach((row) => counts.set(row.status, (counts.get(row.status) ?? 0) + 1));
    return counts;
  }, [matchingRows]);
  const rows = useMemo(() => matchingRows.filter((row) => !status || row.status === status).sort((a, b) => {
    const employerOrder = sortByEmployer ? String(a.employer_name ?? '').trim().localeCompare(String(b.employer_name ?? '').trim(), 'zh-Hant', { numeric: true }) : 0;
    if (employerOrder) return employerOrder;
    const aDate = parseDateLoose(a.application_date), bDate = parseDateLoose(b.application_date);
    if (!aDate || !bDate) return aDate ? -1 : bDate ? 1 : a.case_no.localeCompare(b.case_no);
    return (sortDirection === 'desc' ? -1 : 1) * (aDate.localeCompare(bDate) || a.case_no.localeCompare(b.case_no, 'zh-Hant', { numeric: true }));
  }), [matchingRows, status, sortByEmployer, sortDirection]);

  function clearFilters() {
    setKeyword(''); setStatus(''); setHandlerFilter(''); setDateFilter('all'); setDateFrom(''); setDateTo('');
    // Remount to cancel any pending debounced search before clearing all filters.
    setSearchGeneration((value) => value + 1);
  }
  function toggleExpanded(id: string) {
    setExpandedIds((current) => { const next = new Set(current); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  }

  const employerCounts = useMemo(() => {
    const counts = new Map<string, number>();
    rows.forEach((row) => {
      const employer = String(row.employer_name ?? '').trim() || '未填雇主';
      counts.set(employer, (counts.get(employer) ?? 0) + 1);
    });
    return counts;
  }, [rows]);


  async function remove(row: ArcCase) {
    if (!canDeleteData(profile?.role)) {
      pushToast({ type: 'warning', title: '您沒有刪除權限。' });
      return;
    }
    if (!window.confirm('確定要刪除此筆資料嗎？刪除後不可復原。')) return;
    try {
      await deleteArcCase(row, data, profile, '案件查詢');
      pushToast({ type: 'success', title: '案件已刪除' });
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '刪除失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    }
  }

  function openEdit(row: ArcCase) {
    if (!profile) {
      pushToast({ type: 'warning', title: '請先登入。' });
      return;
    }
    setActionCase(null);
    setEditingCase(row);
    setEditForm(toEditForm(row));
  }

  function updateForm<K extends keyof CaseEditForm>(key: K, value: CaseEditForm[K]) {
    setEditForm((current) => current ? { ...current, [key]: value } : current);
  }

  function normalizeDateField(key: 'entry_date' | 'application_date' | 'payment_date' | 'expected_pickup_date', label: string) {
    if (!editForm) return true;
    const value = editForm[key];
    if (!value && key !== 'application_date') return true;
    const parsed = parseDateLoose(value);
    if (!parsed) {
      pushToast({ type: 'warning', title: `${label}格式不正確，請重新輸入。` });
      return false;
    }
    updateForm(key, parsed);
    return true;
  }

  async function saveEdit() {
    if (!editingCase || !editForm) return;
    if (!editForm.employer_name.trim() || !editForm.worker_name.trim()) {
      pushToast({ type: 'warning', title: '雇主與工人不可空白。' });
      return;
    }
    if (!editForm.group_no.trim()) {
      pushToast({ type: 'warning', title: '團號為必填欄位。' });
      return;
    }
    const applicationDate = parseDateLoose(editForm.application_date);
    if (!applicationDate) {
      pushToast({ type: 'warning', title: '申請日期格式不正確，請重新輸入。' });
      return;
    }
    const entryDate = editForm.entry_date.trim() ? parseDateLoose(editForm.entry_date) : null;
    if (editForm.entry_date.trim() && !entryDate) {
      pushToast({ type: 'warning', title: '入境日格式不正確，請重新輸入。' });
      return;
    }
    const paymentDate = editForm.payment_date.trim() ? parseDateLoose(editForm.payment_date) : null;
    if (editForm.payment_date.trim() && !paymentDate) {
      pushToast({ type: 'warning', title: '收費日期格式不正確，請重新輸入。' });
      return;
    }
    const pickupDate = editForm.expected_pickup_date.trim() ? parseDateLoose(editForm.expected_pickup_date) : null;
    if (editForm.expected_pickup_date.trim() && !pickupDate) {
      pushToast({ type: 'warning', title: '領件日格式不正確，請重新輸入。' });
      return;
    }
    const amount = parseMoney(editForm.amount);
    if (amount === null || amount < 0) {
      pushToast({ type: 'warning', title: '金額格式不正確，請重新輸入。' });
      return;
    }
    const copyCount = Number(String(editForm.copy_count || '1').replace(/,/g, '').trim());
    if (!Number.isInteger(copyCount) || copyCount <= 0) {
      pushToast({ type: 'warning', title: '張數格式不正確，請輸入正整數。' });
      return;
    }
    const receiptOrderText = editForm.receipt_order.trim();
    const receiptOrder = receiptOrderText ? Number(receiptOrderText.replace(/,/g, '')) : null;
    if (receiptOrderText && (!Number.isInteger(receiptOrder) || Number(receiptOrder) <= 0)) {
      pushToast({ type: 'warning', title: '收據順序格式錯誤。' });
      return;
    }
    setSaving(true);
    try {
      await updateCaseFromCaseSearch({
        caseRow: editingCase,
        data,
        actor: profile,
        patch: {
          handler_name: editForm.handler_name.trim(),
          broker_id: editForm.broker_id,
          employer_name: editForm.employer_name.trim(),
          worker_name: editForm.worker_name.trim(),
          entry_date: entryDate,
          application_date: applicationDate,
          group_no: editForm.group_no.trim(),
          application_item_id: editForm.application_item_id,
          amount,
          copy_count: copyCount,
          payment_date: paymentDate,
          receipt_no: editForm.receipt_no.trim() || null,
          foreign_no_last5: editForm.foreign_no_last5.trim() || null,
          handler_last4: editForm.handler_last4.trim().replace(/\D/g, '').slice(0, 4) || null,
          old_card_checked: editForm.old_card_checked,
          receipt_order: receiptOrder,
          expected_pickup_date: pickupDate,
          note: editForm.note.trim() || null
        }
      });
      pushToast({ type: 'success', title: '案件資料已更新' });
      setEditingCase(null);
      setEditForm(null);
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '修改失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    } finally {
      setSaving(false);
    }
  }

  function statusCell(row: ArcCase) {
    let note = '';
    if (row.status === 'pending_pickup') {
      if (row.note?.includes('不需繳費') || row.note?.includes('由居留證繳費頁面手動移入')) note = '不需繳費';
      else if (row.note?.includes('補登')) note = '補登';
      else if (row.note?.includes('現場申請')) note = '現場申請';
    }
    return <div className="case-query-status"><CaseStatusBadge status={row.status} />{note ? <small>{note}</small> : null}</div>;
  }

  function brokerName(row: ArcCase) { return data.brokers.find((item) => item.id === row.broker_id)?.name ?? ''; }
  function applicationItemName(row: ArcCase) { return data.applicationItems.find((item) => item.id === row.application_item_id)?.name ?? ''; }
  function paymentHandlerName(row: ArcCase) { return staffFullName(data.batches.find((item) => item.id === row.payment_batch_id)?.payer_name); }

  function expectedPickupDate(row: ArcCase) {
    if (!['pending_pickup', 'not_received'].includes(row.status)) return null;
    const plan = latestFaxPlanByCaseId.get(row.id);
    return row.expected_pickup_date || (row.pickup_status === 'pending' && plan?.status === 'pending' ? plan.expected_pickup_date : null);
  }
  function actualPickupDate(row: ArcCase) {
    return row.status === 'completed' ? row.pickup_date || row.expected_pickup_date : null;
  }
  function pickupCell(row: ArcCase) {
    if (row.status === 'completed') return <div className="case-query-pickup"><small>已領件</small><span>{displayValue(displayDate(actualPickupDate(row)), '日期未填')}</span></div>;
    const date = expectedPickupDate(row);
    if (date) return <div className="case-query-pickup"><small>預計領件</small><span>{displayDate(date)}</span></div>;
    return <span className="case-query-muted">{['pending_payment', 'paid', 'pending_pickup', 'not_received'].includes(row.status) ? '待排定' : '—'}</span>;
  }
  function detail(label: string, value: string) {
    return <div><dt>{label}</dt><dd>{displayValue(value)}</dd></div>;
  }

  return (
    <div className="page-content case-query-page">
      <PageHeader title="案件查詢" description="快速找到案件，清楚掌握目前進度。" />
      <section className="card full-width-card case-query-card">
        <div className="case-query-search-row">
          <div className="case-query-search"><label className="case-query-sr-only" htmlFor="caseSearchInput">搜尋案件</label><SearchInput key={searchGeneration} id="caseSearchInput" value={keyword} onCommit={setKeyword} placeholder="搜尋雇主、工人、案件編號、收件編號…" /></div>
          <label className="case-query-date-filter"><span>申請日期</span><select aria-label="申請日期" value={dateFilter} onChange={(e) => setDateFilter(e.target.value as DateFilter)}><option value="all">全部日期</option><option value="today">今天</option><option value="month">本月</option><option value="lastMonth">上月</option><option value="custom">自訂區間</option></select></label>
          <button type="button" className="secondary-button" onClick={clearFilters}>清除篩選</button>
        </div>
        {dateFilter === 'custom' ? <div className="case-query-date-range"><label>起日<input type="date" aria-label="申請起日" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} /></label><span>至</span><label>迄日<input type="date" aria-label="申請迄日" value={dateTo} onChange={(e) => setDateTo(e.target.value)} /></label>{invalidDateRange ? <span className="case-query-range-error" role="alert">起日不能晚於迄日。</span> : null}</div> : null}
        <div className="case-query-filters" role="group" aria-label="案件狀態篩選">
          <button type="button" aria-pressed={!status} className={!status ? 'active' : ''} onClick={() => setStatus('')}>全部 <span>{matchingRows.length}</span></button>
          {MAIN_STATUSES.map((value) => <button key={value} type="button" aria-pressed={status === value} className={status === value ? 'active' : ''} onClick={() => setStatus(value)}>{caseStatusLabels[value]} <span>{statusCounts.get(value) ?? 0}</span></button>)}
          <select aria-label="其他案件狀態" className={status && OTHER_STATUSES.includes(status) ? 'active' : ''} value={status && OTHER_STATUSES.includes(status) ? status : ''} onChange={(e) => setStatus(e.target.value as CaseStatus | '')}><option value="">其他狀態</option>{OTHER_STATUSES.map((value) => <option key={value} value={value}>{caseStatusLabels[value]}（{statusCounts.get(value) ?? 0}）</option>)}</select>
        </div>
        <div className="case-query-handler-row">
          <div className="case-query-filters case-query-handler-filters" role="group" aria-label="送件承辦篩選"><span>送件承辦</span><button type="button" aria-pressed={!handlerFilter} className={!handlerFilter ? 'active' : ''} onClick={() => setHandlerFilter('')}>全部</button>{handlerOptions.map((handler) => <button key={handler} type="button" aria-pressed={handlerFilter === handler} className={handlerFilter === handler ? 'active' : ''} onClick={() => setHandlerFilter(handler)}>{handler}</button>)}</div>
          <label className="case-query-group-switch"><input type="checkbox" role="switch" checked={sortByEmployer} onChange={(e) => setSortByEmployer(e.target.checked)} /><span>依雇主分組</span></label>
        </div>
        <div className="case-query-result-heading"><strong aria-live="polite">查詢結果 {rows.length} 筆</strong><select aria-label="案件排序" value={sortDirection} onChange={(e) => setSortDirection(e.target.value as 'desc' | 'asc')}><option value="desc">申請日：新到舊</option><option value="asc">申請日：舊到新</option></select></div>
        <div className="table-wrap case-query-table-wrap">
          <table className="data-table case-query-table">
            <thead><tr><th>雇主／工人</th><th>目前狀態</th><th>申請項目／金額</th><th>送件承辦</th><th>申請日</th><th>領件資訊</th><th>操作</th></tr></thead>
            <tbody>
              {rows.length ? rows.map((row, index) => {
                const employer = row.employer_name?.trim() || '未填雇主';
                const previousEmployer = index > 0 ? rows[index - 1].employer_name?.trim() || '未填雇主' : '';
                const expanded = expandedIds.has(row.id);
                const oldCard = Boolean(row.old_card_checked ?? data.applicationItems.find((item) => item.id === row.application_item_id)?.requires_old_card);
                return <Fragment key={row.id}>
                  {sortByEmployer && employer !== previousEmployer ? <tr className="case-query-employer-group"><th colSpan={7} scope="rowgroup">{displayValue(row.employer_name, '未填雇主')}<span>{employerCounts.get(employer) ?? 0} 件</span></th></tr> : null}
                  <tr className={`case-query-row${expanded ? ' is-expanded' : ''}`} data-case-id={row.id}>
                    <td className="case-query-identity"><span className="case-query-employer">{displayValue(row.employer_name, '未填雇主')}</span><strong className="case-query-worker">{displayValue(row.worker_name, '未填姓名')}</strong><small>{brokerName(row)}<span>｜</span>{row.case_no}</small></td>
                    <td data-label="目前狀態">{statusCell(row)}</td>
                    <td data-label="申請項目／金額"><div className="case-query-item"><strong>{displayValue(applicationItemName(row), '未填項目')}</strong><span>NT${formatMoney(row.amount)} · {row.copy_count ?? 1} 張</span></div></td>
                    <td data-label="送件承辦">{displayValue(staffFullName(row.handler_name))}</td>
                    <td data-label="申請日" className="case-query-date">{displayValue(displayDate(row.application_date))}</td>
                    <td data-label="領件資訊">{pickupCell(row)}</td>
                    <td className="case-query-actions"><button type="button" className="secondary-button mini" aria-label={`${row.worker_name} ${expanded ? '收合明細' : '展開明細'}`} aria-expanded={expanded} aria-controls={`case-details-${row.id}`} onClick={() => toggleExpanded(row.id)}>{expanded ? '收合 ▴' : '展開 ▾'}</button>{profile ? <button type="button" className="case-query-more" aria-label={`${row.worker_name} 更多操作`} onClick={() => setActionCase(row)}>⋯</button> : null}</td>
                  </tr>
                  {expanded ? <tr className="case-query-details-row"><td colSpan={7}><div className="case-query-details" id={`case-details-${row.id}`} role="region" aria-label={`${row.worker_name} 案件明細`}>
                    <dl>
                      {detail('收件編號', row.receipt_no ?? '')}{detail('外字五碼', row.foreign_no_last5 ?? '')}{detail('經手人後四碼', row.handler_last4 ?? '')}{detail('收據序號', row.receipt_order ? String(row.receipt_order).padStart(3, '0') : '')}
                      {detail('團號', row.group_no ?? '')}{detail('收費日期', displayDate(row.payment_date))}{detail('傳真日', displayDate(row.fax_date))}{detail('繳費承辦', paymentHandlerName(row))}
                      {detail('入境日', displayDate(row.entry_date))}{detail(row.status === 'completed' ? '實際領件' : '預計領件', displayDate(row.status === 'completed' ? actualPickupDate(row) : expectedPickupDate(row)))}{detail('舊卡', oldCard ? '已勾選' : '未勾選')}
                    </dl>
                    <div className="case-query-detail-footer"><p>備註：{displayValue(row.note, '無')}{row.cancelled_reason ? <span className="case-query-cancel-reason">取消原因：{row.cancelled_reason}</span> : null}</p>{profile ? <button type="button" className="secondary-button mini" aria-label={`${row.worker_name} 修改資料`} onClick={() => openEdit(row)}>修改資料</button> : null}</div>
                  </div></td></tr> : null}
                </Fragment>;
              }) : <tr><td colSpan={7} className="case-query-empty">查無案件資料，請調整搜尋條件。</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="case-query-help">點選「展開」查看收件資料、完整日期與備註。也可搜尋團號、外字五碼、申請項目與承辦姓名。</p>
      </section>
      {actionCase ? <Modal title={`案件操作｜${actionCase.case_no}`} onClose={() => setActionCase(null)}><p>{actionCase.employer_name}／<strong>{actionCase.worker_name}</strong></p><div className="form-actions"><button type="button" className="secondary-button" onClick={() => openEdit(actionCase)}>修改資料</button>{canDeleteData(profile?.role) ? <button type="button" className="danger-button" onClick={() => { const row = actionCase; setActionCase(null); void remove(row); }}>刪除案件</button> : null}</div></Modal> : null}
      {editingCase && editForm ? (
        <Modal title={`修改案件｜${editingCase.case_no}`} onClose={() => { setEditingCase(null); setEditForm(null); }}>
          <div className="settings-form-grid case-edit-grid">
            <label><span>仲介</span><select aria-label="仲介" value={editForm.broker_id} onChange={(e) => updateForm('broker_id', e.target.value)}>{data.brokers.filter((item) => item.is_enabled).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label><span>承辦</span><select aria-label="承辦" value={editForm.handler_name} onChange={(e) => updateForm('handler_name', e.target.value)}><option value="">請選擇</option>{data.people.filter((item) => item.is_enabled && item.show_as_handler).map((item) => <option key={item.id} value={item.display_name}>{item.display_name}</option>)}</select></label>
            <label><span>雇主</span><input aria-label="雇主" value={editForm.employer_name} onChange={(e) => updateForm('employer_name', e.target.value)} /></label>
            <label><span>工人</span><input aria-label="工人" value={editForm.worker_name} onChange={(e) => updateForm('worker_name', e.target.value)} /></label>
            <label><span>團號</span><input aria-label="團號" value={editForm.group_no} onChange={(e) => updateForm('group_no', e.target.value)} /></label>
            <label><span>申請項目</span><select aria-label="申請項目" value={editForm.application_item_id} onChange={(e) => updateForm('application_item_id', e.target.value)}>{data.applicationItems.filter((item) => item.is_enabled).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label><span>金額</span><input aria-label="金額" value={editForm.amount} onChange={(e) => updateForm('amount', e.target.value)} /></label>
            <label><span>張數</span><input aria-label="張數" inputMode="numeric" value={editForm.copy_count} onChange={(e) => updateForm('copy_count', e.target.value.replace(/\D/g, ''))} /></label>
            <label><span>入境日</span><input aria-label="入境日" value={editForm.entry_date} onChange={(e) => updateForm('entry_date', e.target.value)} onBlur={() => normalizeDateField('entry_date', '入境日')} /></label>
            <label><span>申請日</span><input aria-label="申請日" value={editForm.application_date} onChange={(e) => updateForm('application_date', e.target.value)} onBlur={() => normalizeDateField('application_date', '申請日')} /></label>
            <label><span>收費日期</span><input aria-label="收費日期" value={editForm.payment_date} onChange={(e) => updateForm('payment_date', e.target.value)} onBlur={() => normalizeDateField('payment_date', '收費日期')} /></label>
            <label><span>領件日</span><input aria-label="領件日" value={editForm.expected_pickup_date} onChange={(e) => updateForm('expected_pickup_date', e.target.value)} onBlur={() => normalizeDateField('expected_pickup_date', '領件日')} /></label>
            <label><span>收件編號</span><input aria-label="收件編號" value={editForm.receipt_no} onChange={(e) => updateForm('receipt_no', e.target.value)} /></label>
            <label><span>外字五碼</span><input aria-label="外字五碼" value={editForm.foreign_no_last5} onChange={(e) => updateForm('foreign_no_last5', e.target.value)} /></label>
            <label><span>經手人後四碼</span><input aria-label="經手人後四碼" inputMode="numeric" value={editForm.handler_last4} onChange={(e) => updateForm('handler_last4', e.target.value.replace(/\D/g, '').slice(0, 4))} /></label>
            <label><span>收據順序</span><input aria-label="收據順序" inputMode="numeric" value={editForm.receipt_order} onChange={(e) => updateForm('receipt_order', e.target.value.replace(/\D/g, ''))} /></label>
            <label className="checkbox-line"><input type="checkbox" checked={editForm.old_card_checked} onChange={(e) => updateForm('old_card_checked', e.target.checked)} /><span>舊卡</span></label>
            <label className="wide-field"><span>備註</span><textarea aria-label="備註" value={editForm.note} onChange={(e) => updateForm('note', e.target.value)} /></label>
          </div>
          <div className="form-actions"><button className="primary-button" disabled={saving} onClick={saveEdit}>{saving ? '儲存中...' : '儲存修改'}</button></div>
        </Modal>
      ) : null}
    </div>
  );
}


