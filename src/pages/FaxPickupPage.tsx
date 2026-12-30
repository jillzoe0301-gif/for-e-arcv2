import { Fragment, useMemo, useRef, useState } from 'react';
import { addFaxPickupPlan, createPickupRecord, deletePickupRecord, markCasePickedUp, markPickupNotReceived, removeFaxPickupPlan } from '../api/repository';
import {GroupPickup} from '../components/GroupPickup';
import { ReceiptPdfImport } from '../components/ReceiptPdfImport';
import { Modal } from '../components/Modal';
import { WorkflowHelp } from '../components/WorkflowHelp';
import { SearchInput } from '../components/SearchInput';
import { PickupRecordHistory } from '../components/PickupRecordHistory';
import { FaxHandlerFilter, faxHandlerName } from '../components/FaxHandlerFilter';
import { pickupHistoryEntries, pickupSignatureEntries } from '../utils/pickupHistory';
import { useToast } from '../context/ToastContext';
import type { ArcCase, ArcData, FaxPickupItem, PickupRecord, PickupRecordItem, Profile } from '../types';
import { formatDate, nextWeekThursday, parseDateLoose, todayTaipei } from '../utils/date';
import { canCompletePickup } from '../utils/permissions';
import { printFaxAndSignatureSheets, printFaxPickupSheet, printSignatureSheet } from '../utils/print';
import type { PrintRow, SignaturePrintRow } from '../utils/print';
import { rowMatchesKeyword } from '../utils/search';
import { staffFullName } from '../utils/personNames';
import { sortPeople } from '../utils/sort';
import { groupFaxRows } from '../utils/faxCategories';

import { useFaxDrafts } from '../hooks/useFaxDrafts';
import { faxDraftError, positiveIntegerText } from '../utils/faxDraft';

export function FaxPickupPage({ data, profile, reload }: { data: ArcData; profile: Profile | null; reload: () => Promise<void> }) {
  const { pushToast } = useToast();
  const [keyword, setKeyword] = useState('');
  const [handlerFilter, setHandlerFilter] = useState('');
  const [planDate, setPlanDate] = useState(nextWeekThursday());
  const [defaultPickupDate, setDefaultPickupDate] = useState(nextWeekThursday());
  const { drafts, draftFor, setDraft, save, flush, forget, saveStates } = useFaxDrafts(data, defaultPickupDate, reload);
  const [activeTab, setActiveTab] = useState<'ready' | 'planned' | 'records'>('ready');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  const [selectedReadyIds, setSelectedReadyIds] = useState<string[]>([]);
  const [selectedPlanIds, setSelectedPlanIds] = useState<string[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<PickupRecord | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [printHandler, setPrintHandler] = useState(profile?.display_name ?? '');
  const [pickedUpTarget, setPickedUpTarget] = useState<ArcCase | null>(null);
  const [pickedUpDate, setPickedUpDate] = useState(todayTaipei());

  async function runAction(action: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    try {
      if (!await flush()) {
        pushToast({ type: 'warning', title: '尚有資料未儲存', message: '請修正欄位或按重試，再執行領件操作。' });
        return;
      }
      await action();
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  }

  function errorMessage(err: unknown, fallback: string) {
    if (err instanceof Error) return err.message;
    if (err && typeof err === 'object' && 'message' in err) return String((err as { message?: unknown }).message ?? fallback);
    return fallback;
  }

  function isActivePendingPlan(item: FaxPickupItem) {
    if (item.status !== 'pending' || item.deleted_at) return false;
    const caseRow = data.cases.find((row) => row.id === item.case_id);
    if (!caseRow || caseRow.deleted_at) return false;
    return ['pending_pickup', 'not_received'].includes(caseRow.status) && caseRow.pickup_status === 'pending';
  }

  const activePendingPlans = useMemo(() => data.faxPickupItems.filter((item) => isActivePendingPlan(item)), [data.faxPickupItems, data.cases]);

  const pendingPlanCaseIds = useMemo(() => new Set(activePendingPlans.map((item) => item.case_id)), [activePendingPlans]);

  const matchingReadyCases = useMemo(() => data.cases
    .filter((caseRow) => !caseRow.deleted_at && ['pending_pickup', 'not_received'].includes(caseRow.status))
    .filter((caseRow) => !pendingPlanCaseIds.has(caseRow.id))
    .filter((caseRow) => rowMatchesKeyword(keyword, [caseRow.employer_name, caseRow.worker_name, caseRow.group_no, caseRow.case_no, draftFor(caseRow).receipt_no, draftFor(caseRow).foreign_no_last5]))
    .sort((a, b) =>
      String(a.payment_date ?? a.application_date).localeCompare(String(b.payment_date ?? b.application_date)) ||
      String(a.created_at ?? a.id).localeCompare(String(b.created_at ?? b.id))
    ), [data.cases, keyword, pendingPlanCaseIds, drafts]);

  const readyCases = useMemo(() => matchingReadyCases.filter((row) => !handlerFilter || faxHandlerName(row) === handlerFilter), [matchingReadyCases, handlerFilter]);

  const datedPlannedItems = useMemo(() => activePendingPlans
    .filter((item) => normalizePickupDateValue(item.expected_pickup_date) === normalizePickupDateValue(planDate))
    .sort((a, b) =>
      String(data.cases.find((caseRow) => caseRow.id === a.case_id)?.payment_date ?? '').localeCompare(String(data.cases.find((caseRow) => caseRow.id === b.case_id)?.payment_date ?? '')) ||
      String(a.receipt_no).localeCompare(String(b.receipt_no), 'zh-Hant', { numeric: true }) ||
      String(a.foreign_no_last5).localeCompare(String(b.foreign_no_last5), 'zh-Hant', { numeric: true })
    ), [data.cases, activePendingPlans, planDate]);

  const plannedItems = useMemo(() => datedPlannedItems.filter((item) => {
    const row = data.cases.find((caseRow) => caseRow.id === item.case_id);
    return row && (!handlerFilter || faxHandlerName(row) === handlerFilter);
  }), [datedPlannedItems, data.cases, handlerFilter]);

  const handlerOptions = useMemo(() => [...new Set([
    ...sortPeople(data.people.filter((person) => person.is_enabled && person.show_as_handler && !person.deleted_at)).map((person) => staffFullName(person.display_name || person.name)).filter(Boolean),
    ...data.cases.filter((row) => !row.deleted_at && ['pending_pickup', 'not_received'].includes(row.status)).map(faxHandlerName).sort((a, b) => a.localeCompare(b, 'zh-Hant'))
  ])], [data.people, data.cases]);

  function changeHandler(value: string) {
    if (value === handlerFilter) return;
    setHandlerFilter(value);
    setSelectedReadyIds([]);
    setSelectedPlanIds([]);
  }

  function isOldCardChecked(caseRow: ArcCase) {
    const appItem = data.applicationItems.find((item) => item.id === caseRow.application_item_id);
    return Boolean(caseRow.old_card_checked ?? appItem?.requires_old_card ?? false);
  }

  function normalizeLast4(value: string) {
    return value.trim().replace(/\D/g, '').slice(0, 4);
  }

  function normalizePickupDateValue(value?: string | null) {
    if (!value) return '';
    return parseDateLoose(value) ?? String(value).slice(0, 10);
  }

  function normalizeReceiptOrderValue(value: unknown) {
    const text = String(value ?? '').trim();
    if (!/^\d+$/.test(text)) return '';
    const order = Number(text);
    if (!Number.isInteger(order) || order <= 0) return '';
    return String(order);
  }

  function changeReceiptOrder(caseRow: ArcCase, value: string) {
    const clean = value.trim().replace(/\D/g, '');
    setDraft(caseRow.id, 'receipt_order', clean);
  }

  function validateReceiptOrderOnBlur(caseRow: ArcCase) {
    const draft = draftFor(caseRow);
    const order = normalizeReceiptOrderValue(draft.receipt_order);
    if (draft.receipt_order && !order) setDraft(caseRow.id, 'receipt_order', '');
    if (order) setDraft(caseRow.id, 'receipt_order', order);
  }

  function changeExpectedPickupDate(caseRow: ArcCase, value: string) {
    const nextDate = value || nextWeekThursday();
    setDraft(caseRow.id, 'expected_pickup_date', nextDate);
  }

  function validateDraftBasics(caseRow: ArcCase) {
    const draft = draftFor(caseRow);
    const draftError = faxDraftError(draft, true);
    if (draftError) { pushToast({ type: 'warning', title: '請補齊資料', message: draftError }); return null; }
    return { draft, paymentDate: parseDateLoose(draft.payment_date)!, order: Number(draft.receipt_order), copyCount: Number(draft.copy_count), expectedPickupDate: parseDateLoose(draft.expected_pickup_date)! };
  }

  function togglePlan(planId: string) {
    setSelectedPlanIds((current) => current.includes(planId) ? current.filter((id) => id !== planId) : [...current, planId]);
  }

  function selectAllPlans() {
    setSelectedPlanIds(plannedItems.map((item) => item.id));
  }

  async function addFilledDraftsToPlan() {
    const eligible = readyCases.filter((row) => !faxDraftError(draftFor(row), true));
    let success = 0;
    const failures: string[] = [];
    const dates = new Set<string>();
    for (const caseRow of eligible) {
      const draft = draftFor(caseRow);
      try {
        await addFaxPickupPlan({
          caseRow, receiptNo: draft.receipt_no.trim(), foreignNoLast5: draft.foreign_no_last5.trim(),
          receiptOrder: Number(draft.receipt_order), faxDate: parseDateLoose(draft.fax_date)!,
          expectedPickupDate: parseDateLoose(draft.expected_pickup_date)!, data, actor: profile,
          oldCardChecked: draft.old_card_checked, handlerLast4: draft.handler_last4,
          paymentDate: parseDateLoose(draft.payment_date)!, copyCount: Number(draft.copy_count)
        });
        dates.add(draft.expected_pickup_date);
        forget(caseRow.id);
        success += 1;
      } catch (error) {
        failures.push(`${caseRow.worker_name}：${errorMessage(error, '請重試')}`);
      }
    }
    pushToast({ type: failures.length ? 'warning' : success ? 'success' : 'info', title: `已加入預計領件 ${success} 筆`, message: failures.length ? failures.join('；') : dates.size > 1 ? '已依各案件領件日加入，可切換日期查看。' : undefined });
    if (success) {
      setPlanDate([...dates][0]);
      if (!failures.length) setActiveTab('planned');
    }
    await reload();
  }

  async function removePlan(row: { plan: FaxPickupItem; caseRow: ArcCase }) {
    if (!window.confirm('確定要將此案件移出預計領件區嗎？移除後會回到移民署傳真領件。')) return;
    try {
      await removeFaxPickupPlan({ plan: row.plan, caseRow: row.caseRow, actor: profile });
      pushToast({ type: 'success', title: '已移出預計領件區', message: '案件已回到移民署傳真領件。' });
      setSelectedPlanIds((current) => current.filter((id) => id !== row.plan.id));
      forget(row.caseRow.id);
      setActiveTab('ready');
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '移除失敗', message: errorMessage(err, '請稍後再試') });
    }
  }

  async function createRecordForPlanIds(planIds: string[]) {
    const selectedPlans = plannedItems.filter((item) => planIds.includes(item.id));
    const caseIds = selectedPlans.map((item) => item.case_id);
    if (!caseIds.length) return;
    try {
      const record = await createPickupRecord({ caseIds, pickupDate: planDate, data, actor: profile });
      pushToast({ type: 'success', title: '已建立傳真領件紀錄', message: record.record_no });
      setSelectedPlanIds([]);
      setActiveTab('records');
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '建立紀錄失敗', message: errorMessage(err, '請稍後再試') });
    }
  }

  async function pickupReadyCases(rows: ArcCase[]) {
    if (!canCompletePickup(profile?.role) || !rows.length) return;
    // Validate the whole selection before creating any plans or a batch.
    const entries = rows.map((caseRow) => ({ caseRow, valid: validateDraftBasics(caseRow) }));
    if (entries.some((entry) => !entry.valid)) return;
    const dates = new Set(entries.map((entry) => entry.valid!.expectedPickupDate));
    if (dates.size !== 1) {
      pushToast({ type: 'warning', title: '請選擇同一領件日的案件', message: '不同領件日請分批建立紀錄。' });
      return;
    }
    const pickupDate = entries[0].valid!.expectedPickupDate;
    let prepared = 0;
    try {
      for (const { caseRow, valid } of entries) {
        const { draft, paymentDate, order, copyCount, expectedPickupDate } = valid!;
        await addFaxPickupPlan({
          caseRow, receiptNo: draft.receipt_no.trim(), foreignNoLast5: draft.foreign_no_last5.trim(),
          receiptOrder: order, faxDate: draft.fax_date, expectedPickupDate, data, actor: profile,
          oldCardChecked: draft.old_card_checked, handlerLast4: draft.handler_last4, paymentDate, copyCount
        });
        prepared += 1;
        forget(caseRow.id);
      }
      // One record call for the entire selection, using the freshly saved plans.
      const record = await createPickupRecord({ caseIds: rows.map((row) => row.id), pickupDate, data, actor: profile });
      pushToast({ type: 'success', title: rows.length === 1 ? '單筆領件已建立' : `已將 ${rows.length} 筆建立為同一批`, message: record.record_no });
      setSelectedReadyIds([]);
      setPlanDate(pickupDate);
      setActiveTab('records');
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '領件操作未完成', message: `${errorMessage(err, '請稍後再試')}。${prepared ? '已加入預計的案件會保留；請至預計領件核對後，勾選同一天案件建立同一批。' : '請核對資料後重試。'}` });
      setSelectedReadyIds([]);
      setPlanDate(pickupDate);
      await reload();
    }
  }


  function openPickedUp(row: ArcCase) {
    if (!canCompletePickup(profile?.role)) {
      pushToast({ type: 'warning', title: '您沒有操作已領件的權限。' });
      return;
    }
    setPickedUpTarget(row);
    setPickedUpDate(todayTaipei());
  }

  async function confirmPickedUp() {
    if (!pickedUpTarget) return;
    const parsedDate = parseDateLoose(pickedUpDate);
    if (!parsedDate) {
      pushToast({ type: 'warning', title: '領件日格式不正確，請重新輸入。' });
      return;
    }
    try {
      await markCasePickedUp({ caseRow: pickedUpTarget, pickupDate: parsedDate, data, actor: profile });
      pushToast({ type: 'success', title: '已領件完成', message: `${pickedUpTarget.employer_name}｜${pickedUpTarget.worker_name}` });
      forget(pickedUpTarget.id);
      setPickedUpTarget(null);
      setPickedUpDate(todayTaipei());
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '已領件失敗', message: errorMessage(err, '請稍後再試') });
    }
  }

  function caseWithFaxPlan(foundCase: ArcCase, plan: FaxPickupItem | undefined): ArcCase {
    if (!plan) return foundCase;
    return {
      ...foundCase,
      receipt_no: plan.receipt_no ?? foundCase.receipt_no,
      foreign_no_last5: plan.foreign_no_last5 ?? foundCase.foreign_no_last5,
      receipt_order: plan.receipt_order ?? foundCase.receipt_order,
      copy_count: plan.copy_count ?? foundCase.copy_count ?? 1,
      old_card_checked: plan.old_card_checked ?? foundCase.old_card_checked,
      handler_last4: plan.handler_last4 ?? foundCase.handler_last4,
      fax_date: plan.fax_date ?? foundCase.fax_date,
      expected_pickup_date: plan.expected_pickup_date ?? foundCase.expected_pickup_date
    };
  }

  function printableRows(): PrintRow[] {
    const rows: PrintRow[] = [];
    plannedItems
      .filter((item) => selectedPlanIds.includes(item.id))
      .forEach((plan) => {
        const foundCase = data.cases.find((item) => item.id === plan.case_id);
        if (!foundCase) return;
        const caseRow = caseWithFaxPlan(foundCase, plan);
        rows.push({
          caseRow,
          appItem: data.applicationItems.find((item) => item.id === caseRow.application_item_id),
          brokerName: data.brokers.find((item) => item.id === caseRow.broker_id)?.name
        });
      });
    return rows;
  }

  function printOptions() {
    const fwBroker = data.brokers.find((item) => item.code === 'FW' || item.name.includes('灃康'));
    const taoyuan = data.serviceStations.find((item) => String(item.city ?? '').includes('桃園') || item.name.includes('桃園'));
    return {
      brokerName: '灃康',
      brokerPhone: fwBroker?.phone ?? '',
      handlerName: printHandler,
      stationInfo: taoyuan ? `桃園移民署電話：${taoyuan.phone ?? ''}　傳真：${taoyuan.fax ?? ''}` : '桃園移民署電話：__________　傳真：__________'
    };
  }

  function ensurePrintableRows() {
    const rows = printableRows();
    if (!rows.length) {
      pushToast({ type: 'warning', title: '請先勾選預計領件資料' });
      return null;
    }
    const plans = plannedItems.filter((item) => selectedPlanIds.includes(item.id));
    return rows;
  }

  function printFaxOnly() {
    const rows = ensurePrintableRows();
    if (!rows) return;
    try {
      printFaxPickupSheet(rows, planDate, printOptions());
    } catch (err) {
      pushToast({ type: 'error', title: '列印失敗', message: errorMessage(err, '請稍後再試') });
    }
  }

  function printSignOnly() {
    const rows = ensurePrintableRows();
    if (!rows) return;
    try {
      printSignatureSheet(rows, planDate);
    } catch (err) {
      pushToast({ type: 'error', title: '列印失敗', message: errorMessage(err, '請確認張數後再試') });
    }
  }

  function printBoth() {
    const rows = ensurePrintableRows();
    if (!rows) return;
    try {
      printFaxAndSignatureSheets(rows, planDate, printOptions());
    } catch (err) {
      pushToast({ type: 'error', title: '列印失敗', message: errorMessage(err, '請稍後再試') });
    }
  }

  async function markNotReceived(entry: { recordItem: PickupRecordItem; caseRow: ArcCase }) {
    try {
      await markPickupNotReceived({ recordItem: entry.recordItem, caseRow: entry.caseRow, data, actor: profile });
      pushToast({ type: 'success', title: '已標記本次未領到' });
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '更新失敗', message: errorMessage(err, '請稍後再試') });
    }
  }

  async function confirmDeleteRecord() {
    if (!deleteTarget) return;
    try {
      await deletePickupRecord(deleteTarget, deleteReason.trim() || '管理員刪除傳真領件紀錄', profile);
      pushToast({ type: 'success', title: '已刪除傳真領件紀錄' });
      setDeleteTarget(null);
      setDeleteReason('');
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '刪除失敗', message: errorMessage(err, '請稍後再試') });
    }
  }

  function rowsForPickupRecord(record: PickupRecord): PrintRow[] {
    const rows: PrintRow[] = [];
    pickupHistoryEntries(data, record).forEach((entry) => {
        if (!entry.caseRow) return;
        const caseRow = { ...entry.caseRow, ...entry.display };
        rows.push({
          caseRow,
          appItem: data.applicationItems.find((item) => item.id === caseRow.application_item_id),
          brokerName: data.brokers.find((item) => item.id === caseRow.broker_id)?.name
        });
      });
    return rows;
  }

  function printRecordFax(record: PickupRecord) {
    const rows = rowsForPickupRecord(record);
    if (!rows.length) {
      pushToast({ type: 'warning', title: '此筆領件紀錄沒有可列印明細' });
      return;
    }
    try {
      printFaxPickupSheet(rows, record.pickup_date, printOptions());
    } catch (err) {
      pushToast({ type: 'error', title: '列印失敗', message: errorMessage(err, '請稍後再試') });
    }
  }

  function printRecordSignature(record: PickupRecord) {
    printRecordSignatures([record]);
  }

  function printRecordSignatures(records: PickupRecord[]) {
    const selected = records.filter((record) => !record.deleted_at);
    if (!selected.length || new Set(selected.map((record) => record.pickup_date)).size !== 1) {
      pushToast({ type: 'warning', title: '請選擇同一天的領件批次' });
      return;
    }
    const rows: SignaturePrintRow[] = pickupSignatureEntries(data, selected).map((entry) => {
      // Historical snapshots remain printable even when the current case is unavailable.
      const caseRow = { ...entry.caseRow, ...entry.display, id: entry.recordItem.case_id } as ArcCase;
      return { caseRow, appItem: data.applicationItems.find((item) => item.id === caseRow.application_item_id) };
    });
    if (!rows.length) {
      pushToast({ type: 'warning', title: '此筆領件紀錄沒有可列印明細' });
      return;
    }
    try {
      printSignatureSheet(rows, selected[0].pickup_date);
    } catch (err) {
      pushToast({ type: 'error', title: '列印失敗', message: errorMessage(err, '請確認張數後再試') });
    }
  }

  const filledCases = readyCases.filter((row) => !faxDraftError(draftFor(row), true));
  const filledCount = filledCases.length;
  const selectedReadyCases = readyCases.filter((row) => selectedReadyIds.includes(row.id));
  const selectedDates = new Set(selectedReadyCases.map((row) => parseDateLoose(draftFor(row).expected_pickup_date)));
  const selectedInvalid = selectedReadyCases.some((row) => Boolean(faxDraftError(draftFor(row), true)));
  const selectedCopies = selectedReadyCases.reduce((sum, row) => sum + (Number(draftFor(row).copy_count) || 0), 0);
  const allFilledSelected = filledCount > 0 && filledCases.every((row) => selectedReadyIds.includes(row.id));
  function changeKeyword(value: string) { setKeyword(value); setSelectedReadyIds([]); }
  function toggleReady(id: string) {
    setSelectedReadyIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }
  const waitingForSave = Object.values(saveStates).some((state) => state.status === 'pending' || state.status === 'saving');

  function rowStatus(row: ArcCase) {
    const draft = draftFor(row);
    const state = saveStates[row.id];
    if (state?.status === 'error') return <button type="button" className="fax-save-error" title={state.message} onClick={() => void save(row.id)}>未儲存 · 重試</button>;
    if (state?.status === 'saving' || state?.status === 'pending') return <span className="fax-entry-status">儲存中…</span>;
    if (!faxDraftError(draft, true)) return <span className="fax-entry-status complete">已填妥</span>;
    if (draft.receipt_no.trim() && draft.foreign_no_last5.trim().length !== 5) return <span className="fax-entry-status incomplete">待補外字</span>;
    return <span className="fax-entry-status">待填寫</span>;
  }

  function changeDefaultDate(value: string) {
    if (!value) return;
    const previous = defaultPickupDate;
    setDefaultPickupDate(value);
    // Only untouched rows follow the new default. Existing numbers/dates never move silently.
    for (const row of matchingReadyCases) {
      const draft = draftFor(row);
      if (!draft.receipt_no && !draft.foreign_no_last5 && !draft.receipt_order && draft.expected_pickup_date === previous && drafts[row.id]) {
        setDraft(row.id, 'expected_pickup_date', value);
      }
    }
  }

  const planRows = plannedItems.map((plan) => ({ plan, caseRow: data.cases.find((item) => item.id === plan.case_id)! })).filter((row) => row.caseRow);
  const appItemsById = new Map(data.applicationItems.map((item) => [item.id, item]));
  const readyGroups = groupFaxRows(readyCases, (row) => {
    const draft = draftFor(row);
    return { caseRow: { ...row, payment_date: draft.payment_date, receipt_no: draft.receipt_no, foreign_no_last5: draft.foreign_no_last5, copy_count: Number(draft.copy_count) }, appItem: appItemsById.get(row.application_item_id) };
  });
  const planGroups = groupFaxRows(planRows, (row) => ({ caseRow: caseWithFaxPlan(row.caseRow, row.plan), appItem: appItemsById.get(row.caseRow.application_item_id) }));
  const plannedFilterCases = datedPlannedItems.map((item) => data.cases.find((row) => row.id === item.case_id)).filter((row): row is ArcCase => Boolean(row));
  const selectedVisiblePlans = plannedItems.filter((item) => selectedPlanIds.includes(item.id));
  const groupPickupCases = activeTab === 'ready' && (handlerFilter || keyword) ? readyCases
    : activeTab === 'planned' && handlerFilter ? planRows.map((row) => row.caseRow) : data.cases;
  const planColumns = [
    { key: 'check', title: '選取', render: (row: { plan: FaxPickupItem; caseRow: ArcCase }) => <input type="checkbox" aria-label={`${row.caseRow.worker_name} 選取預計領件`} checked={selectedPlanIds.includes(row.plan.id)} onChange={() => togglePlan(row.plan.id)} /> },
    { key: 'date', title: '領件日', render: (row: { plan: FaxPickupItem }) => formatDate(row.plan.expected_pickup_date) },
    { key: 'receipt', title: '收件編號', render: (row: { plan: FaxPickupItem }) => row.plan.receipt_no },
    { key: 'foreign', title: '外字五碼', render: (row: { plan: FaxPickupItem }) => row.plan.foreign_no_last5 },
    { key: 'count', title: '張數', render: (row: { plan: FaxPickupItem; caseRow: ArcCase }) => row.plan.copy_count ?? row.caseRow.copy_count ?? 1 },
    { key: 'last4', title: '經手人後四碼', render: (row: { caseRow: ArcCase }) => row.caseRow.handler_last4 ?? '' },
    { key: 'old', title: '舊卡', render: (row: { caseRow: ArcCase }) => isOldCardChecked(row.caseRow) ? 'V' : '' },
    { key: 'order', title: '收據序號', render: (row: { plan: FaxPickupItem }) => row.plan.receipt_order },
    { key: 'employer', title: '雇主', className: 'prominent-person-cell', render: (row: { caseRow: ArcCase }) => row.caseRow.employer_name },
    { key: 'worker', title: '工人', className: 'prominent-person-cell', render: (row: { caseRow: ArcCase }) => row.caseRow.worker_name },
    { key: 'handler', title: '送件承辦', render: (row: { caseRow: ArcCase }) => faxHandlerName(row.caseRow) },
    { key: 'action', title: '操作', render: (row: { plan: FaxPickupItem; caseRow: ArcCase }) => <button className="danger-link" disabled={busy} onClick={() => void runAction(() => removePlan(row))}>移除</button> }
  ];


  return (
    <div className="page-content fax-page compact-work-page">
      <header className="compact-page-header">
        <h1>傳真／領件</h1>
        <div className="tabs fax-work-tabs" role="tablist" aria-label="傳真領件流程">
          {([['ready', '待填資料'], ['planned', '預計領件'], ['records', '領件紀錄']] as const).map(([key, label]) => <button key={key} role="tab" aria-selected={activeTab === key} className={activeTab === key ? 'active' : ''} disabled={busy} onClick={() => setActiveTab(key)}>{label}</button>)}
        </div>
        <div className="compact-page-actions">
          {canCompletePickup(profile?.role) && <GroupPickup key={`${activeTab}:${handlerFilter}:${keyword}`} cases={groupPickupCases} busy={busy} run={runAction} completed={async ids => {
            ids.forEach(forget);
            pushToast({ type: 'success', title: '整團領件已登記', message: ids.length + ' 人已領件' });
            await reload();
          }} />}
          <ReceiptPdfImport compact data={data} mode="fax" disabled={busy || !canCompletePickup(profile?.role)} beforeImport={() => flush()} onImported={async ids => {
            ids.forEach(forget); setKeyword(''); setHandlerFilter(''); setActiveTab('ready'); await reload();
            pushToast({ type: 'success', title: `已帶入 ${ids.length} 筆收據資料` });
          }} />
          <WorkflowHelp label="傳真領件操作說明">
            <strong>手動登錄或上傳收據</strong>
            <p>可直接填寫，或上傳整包 PDF 核對後帶入。</p>
            <p>收件編號與外字五碼填齊後，依領件日接續帶入序號；更改領件日會重新編號。收據序號請寫在領件單右上角。</p>
            <p>藍領、中階、雙語可勾選為同一批，須為同一領件日。列印時依類別分區，保留原收據序號。</p>
            <p>全選、列印與批次領件僅套用目前篩選結果。</p>
          </WorkflowHelp>
        </div>
      </header>
      {activeTab === 'ready' ? <section className="card full-width-card fax-entry-card" aria-label="待填資料">
        <fieldset disabled={busy}>
          <div className="fax-entry-toolbar">
            <SearchInput id="faxPickupSearch" value={keyword} onCommit={changeKeyword} placeholder="搜尋雇主、工人、團號或收件編號" />
            <label className="fax-default-date"><span>預設領件日</span><input aria-label="預設領件日" type="date" value={defaultPickupDate} onChange={(event) => changeDefaultDate(event.target.value)} /></label>
            <button type="button" className="primary-button" disabled={!filledCount || waitingForSave || busy} onClick={() => void runAction(addFilledDraftsToPlan)}>{busy ? '處理中…' : `將已填妥 ${filledCount} 筆加入預計`}</button>
          </div>
          <FaxHandlerFilter rows={matchingReadyCases} handlers={handlerOptions} value={handlerFilter} disabled={busy} onChange={changeHandler} />
          {canCompletePickup(profile?.role) ? <div className="fax-bulk-toolbar" aria-label="多筆領件">
            <label className="fax-check-label"><input type="checkbox" aria-label="全選目前已填妥案件" disabled={!filledCount} checked={allFilledSelected} ref={(node) => { if (node) node.indeterminate = selectedReadyCases.length > 0 && !allFilledSelected; }} onChange={(event) => setSelectedReadyIds(event.target.checked ? filledCases.map((row) => row.id) : [])} />全選已填妥</label>
            <span aria-live="polite">已選 {selectedReadyCases.length} 件 · {selectedCopies} 張</span>
            {selectedReadyCases.length ? <button type="button" className="ghost-button" onClick={() => setSelectedReadyIds([])}>取消勾選</button> : null}
            <button type="button" className="primary-button" disabled={!selectedReadyCases.length || selectedInvalid || selectedDates.size !== 1 || waitingForSave || busy} onClick={() => void runAction(() => pickupReadyCases(selectedReadyCases))}>勾選領件（{selectedReadyCases.length} 筆同一批）</button>
            <small>{selectedInvalid ? '請先補齊勾選案件的資料。' : selectedDates.size > 1 ? '領件日不同，請調整為同一天或分批勾選。' : selectedReadyCases.length ? `領件日 ${formatDate([...selectedDates][0])}，三種類別可同批，列印分區。` : '藍領／中階／雙語可同批領件，領件單分區。'}</small>
          </div> : null}
          <div className="table-wrap fax-entry-table-wrap">
            <table className="data-table fax-entry-table">
              <thead><tr>{['案件', '收件編號', '外字五碼', '收據序號', '張數', '領件日', '送件承辦', '狀態', '操作'].map((label) => <th key={label}>{label}</th>)}</tr></thead>
              {readyGroups.map((group) => <tbody key={group.key} data-fax-category={group.key}>
                <tr className="fax-category-row"><th scope="rowgroup" colSpan={9}><strong>{group.label}</strong><span>{group.rows.length} 件 · {group.copies} 張</span></th></tr>
                {group.rows.map((row) => {
                const draft = draftFor(row);
                const expanded = expandedIds.has(row.id);
                const label = (field: string) => `${row.worker_name} ${field}`;
                const savedError = saveStates[row.id]?.status === 'error' ? saveStates[row.id].message : '';
                return <Fragment key={row.id}>
                  <tr className={`fax-case-row${expanded || selectedReadyIds.includes(row.id) ? ' fax-expanded-row' : ''}`}>
                    <td><div className="fax-person-select">{canCompletePickup(profile?.role) ? <input type="checkbox" aria-label={label('選取領件')} checked={selectedReadyIds.includes(row.id)} disabled={!selectedReadyIds.includes(row.id) && Boolean(faxDraftError(draft, true))} onChange={() => toggleReady(row.id)} /> : null}<div className="fax-person"><span>{row.employer_name}</span><strong>{row.worker_name}</strong></div></div></td>
                    <td><input aria-label={label('收件編號')} value={draft.receipt_no} placeholder="輸入收件編號" onChange={(event) => setDraft(row.id, 'receipt_no', event.target.value)} onBlur={() => void save(row.id)} /></td>
                    <td><input aria-label={label('外字五碼')} value={draft.foreign_no_last5} placeholder="輸入 5 碼" maxLength={5} onChange={(event) => setDraft(row.id, 'foreign_no_last5', event.target.value.normalize('NFKC'))} onBlur={() => void save(row.id)} /></td>
                    <td><input aria-label={label('收據序號')} className="fax-order-input" value={draft.receipt_order} inputMode="numeric" placeholder={draft.receipt_no.trim() && draft.foreign_no_last5.trim().length === 5 ? '編號中…' : '待填齊'} disabled={!draft.receipt_order && (!draft.receipt_no.trim() || draft.foreign_no_last5.trim().length !== 5)} onChange={(event) => changeReceiptOrder(row, event.target.value)} onBlur={() => { validateReceiptOrderOnBlur(row); void save(row.id); }} /></td>
                    <td><div className="fax-quantity"><input aria-label={label('張數')} value={draft.copy_count} type="number" min="1" step="1" onChange={(event) => setDraft(row.id, 'copy_count', event.target.value)} onBlur={() => void save(row.id)} /><span>張</span></div></td>
                    <td><input aria-label={label('領件日')} type="date" value={draft.expected_pickup_date} onChange={(event) => changeExpectedPickupDate(row, event.target.value)} onBlur={() => void save(row.id)} /></td>
                    <td className="fax-handler-cell">{faxHandlerName(row)}</td>
                    <td aria-live="polite">{rowStatus(row)}{savedError ? <small className="fax-row-error" role="alert">{savedError}</small> : null}</td>
                    <td><button type="button" className="fax-more-button" aria-expanded={expanded} aria-controls={`fax-details-${row.id}`} aria-label={label('更多')} onClick={() => setExpandedIds((current) => { const next = new Set(current); if (next.has(row.id)) next.delete(row.id); else next.add(row.id); return next; })}>更多 {expanded ? '▴' : '▾'}</button></td>
                  </tr>
                  {expanded ? <tr className="fax-details-row"><td colSpan={9}><div className="fax-details" id={`fax-details-${row.id}`}>
                    <label><span>收費日期</span><input aria-label={label('收費日期')} type="date" value={draft.payment_date} onChange={(event) => setDraft(row.id, 'payment_date', event.target.value)} onBlur={() => void save(row.id)} /></label>
                    <div className="fax-card-checks"><label>IC 卡<input aria-label={label('IC 卡')} type="checkbox" checked={Boolean(data.applicationItems.find((item) => item.id === row.application_item_id)?.requires_ic_card)} disabled /></label><label>舊卡<input aria-label={label('舊卡')} type="checkbox" checked={draft.old_card_checked} onChange={(event) => setDraft(row.id, 'old_card_checked', event.target.checked)} /></label></div>
                    <label><span>經手人後四碼</span><input aria-label={label('經手人後四碼')} className="fax-last4" inputMode="numeric" maxLength={4} value={draft.handler_last4} onChange={(event) => setDraft(row.id, 'handler_last4', normalizeLast4(event.target.value))} onBlur={() => void save(row.id)} /></label>
                    <div className="fax-detail-actions"><button type="button" className="secondary-button" disabled={!canCompletePickup(profile?.role) || !positiveIntegerText(draft.receipt_order) || busy} onClick={() => void runAction(() => pickupReadyCases([row]))}>單筆領件</button><button type="button" className="secondary-button" onClick={() => openPickedUp(row)}>標記已領件</button></div>
                  </div></td></tr> : null}
                </Fragment>;
              })}</tbody>)}
            </table>
            {!readyCases.length ? <p className="fax-empty">目前沒有符合條件的待填案件</p> : null}
          </div>
          <div className="fax-entry-footer"><span>收件編號＋外字五碼填齊，自動帶入序號；資料會自動儲存。</span><strong>收據序號請寫在領件單右上角</strong></div>
        </fieldset>
      </section> : null}
      {activeTab === 'planned' ? <section className="card full-width-card fax-planned-card" aria-label="預計領件">
        <div className="toolbar-row fax-planned-toolbar">
          <label className="inline-field"><span>領件日</span><input type="date" value={planDate} onChange={(e) => { setPlanDate(e.target.value); setSelectedPlanIds([]); }} /></label>
          <label className="inline-field"><span>列印承辦</span><select value={printHandler} onChange={(e) => setPrintHandler(e.target.value)}><option value="">請選擇</option>{data.people.filter((item) => item.is_enabled && item.show_as_handler).map((item) => <option key={item.id} value={item.display_name}>{item.display_name}</option>)}</select></label>
          <button className="secondary-button" onClick={selectAllPlans}>一鍵勾選</button>
          <button className="ghost-button" onClick={() => setSelectedPlanIds([])}>一鍵取消</button>
          <button className="secondary-button" onClick={printFaxOnly}>列印傳真領件單</button>
          <button className="secondary-button" onClick={printSignOnly}>列印簽收單</button>
          <button className="secondary-button" onClick={printBoth}>列印傳真+簽收</button>
          <button className="primary-button" disabled={busy || !selectedVisiblePlans.length} onClick={() => void runAction(() => createRecordForPlanIds(selectedPlanIds))}>建立領件紀錄</button>
        </div>
        <FaxHandlerFilter rows={plannedFilterCases} handlers={handlerOptions} value={handlerFilter} disabled={busy} onChange={changeHandler} />
        <p className="fax-filter-note">已選 {selectedVisiblePlans.length} 件 · {selectedVisiblePlans.reduce((sum, item) => sum + Number(item.copy_count ?? 1), 0)} 張；藍領／中階／雙語可同批，領件單分區。</p>
        <div className="table-wrap"><table className="data-table fax-plan-table">
          <thead><tr>{planColumns.map((column) => <th key={column.key}>{column.title}</th>)}</tr></thead>
          {planGroups.map((group) => <tbody key={group.key} data-fax-category={group.key}>
            <tr className="fax-category-row"><th scope="rowgroup" colSpan={planColumns.length}><strong>{group.label}</strong><span>{group.rows.length} 件 · {group.copies} 張</span></th></tr>
            {group.rows.map((row) => <tr key={row.plan.id} className="fax-case-row">{planColumns.map((column) => <td key={column.key} className={'className' in column ? column.className : undefined}>{column.render(row)}</td>)}</tr>)}
          </tbody>)}
        </table></div>
        {!planRows.length ? <p className="fax-empty">此領件日沒有預計領件資料</p> : null}
      </section> : null}
      {activeTab === 'records' ? <PickupRecordHistory data={data} profile={profile} busy={busy}
        onPrintFax={printRecordFax} onPrintSignature={printRecordSignature} onPrintSignatures={printRecordSignatures} onDelete={setDeleteTarget}
        onNotReceived={(entry) => void runAction(() => markNotReceived(entry))} /> : null}
      {pickedUpTarget ? (
        <Modal title="確認已領件" onClose={() => setPickedUpTarget(null)}>
          <p>請輸入實際領件日，完成後案件會自移民署傳真領件與預計領件區移除，並保留於案件查詢。</p>
          <div className="summary-box">
            <strong>{pickedUpTarget.employer_name}｜{pickedUpTarget.worker_name}</strong>
            <span>團號：{pickedUpTarget.group_no ?? ''}</span>
          </div>
          <label><span>領件日</span><input value={pickedUpDate} onChange={(e) => setPickedUpDate(e.target.value)} onBlur={() => setPickedUpDate((current) => parseDateLoose(current) ?? current)} placeholder="YYYY-MM-DD" /></label>
          <div className="form-actions"><button className="primary-button" disabled={busy} onClick={() => void runAction(confirmPickedUp)}>確認已領件</button></div>
        </Modal>
      ) : null}
      {deleteTarget ? (
        <Modal title="刪除傳真領件紀錄" onClose={() => setDeleteTarget(null)}>
          <p>確定要刪除此筆傳真領件紀錄嗎？刪除後不可復原。</p>
          <label><span>刪除原因</span><textarea value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} /></label>
          <div className="form-actions"><button className="danger-button" disabled={busy} onClick={() => void runAction(confirmDeleteRecord)}>確認刪除</button></div>
        </Modal>
      ) : null}
    </div>
  );
}



