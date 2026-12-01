import { ClipboardEvent, FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { createCases } from '../api/repository';
import { PageHeader } from '../components/PageHeader';
import { useToast } from '../context/ToastContext';
import type { ArcData, BatchCaseRow, Profile, RegisterCaseInput } from '../types';
import { todayTaipei, parseDateLoose } from '../utils/date';
import { parseMoney } from '../utils/number';
import { staffFullName } from '../utils/personNames';

const DATE_ERROR = '申請日期格式不正確，請重新輸入。';
const ENTRY_DATE_ERROR = '入境日格式不正確，請重新輸入。';
const GROUP_NO_REQUIRED = '請輸入團號，團號為必填欄位。';
const SUPPLEMENT_ARCHIVE_ITEMS = new Set(['新入境初次（紙本）', '報備不製證', '重入境許可']);

const emptyRow: BatchCaseRow = {
  handler_name: '',
  broker_id: '',
  employer_name: '',
  worker_name: '',
  entry_date: '',
  application_date: todayTaipei(),
  group_no: '',
  application_item_id: '',
  amount: '',
  copy_count: '1'
};

const batchColumns: Array<{ key: keyof BatchCaseRow; label: string; type?: string }> = [
  { key: 'broker_id', label: '仲介別' },
  { key: 'employer_name', label: '雇主' },
  { key: 'worker_name', label: '工人' },
  { key: 'entry_date', label: '入境日' },
  { key: 'application_date', label: '申請日' },
  { key: 'group_no', label: '團號' },
  { key: 'application_item_id', label: '申請項目' },
  { key: 'amount', label: '金額' },
  { key: 'copy_count', label: '張數' }
];

type BatchFill = Pick<BatchCaseRow, 'handler_name' | 'broker_id' | 'employer_name' | 'entry_date' | 'application_date' | 'application_item_id' | 'amount'>;

export function CaseRegistrationPage({
  data,
  profile,
  reload,
  onGoFaxPickup
}: {
  data: ArcData;
  profile: Profile | null;
  reload: () => Promise<void>;
  onGoFaxPickup?: () => void;
}) {
  const { pushToast } = useToast();
  const firstBroker = data.brokers.find((item) => item.is_enabled)?.id ?? '';
  const firstAppItem = data.applicationItems.find((item) => item.is_enabled)?.id ?? '';
  const firstHandler = staffFullName(profile?.display_name);
  const makeBatchDefaultRow = (): BatchCaseRow => ({ ...emptyRow, broker_id: firstBroker, application_item_id: firstAppItem, amount: itemAmount(firstAppItem), handler_name: firstHandler, application_date: todayTaipei() });
  const makeSingleDefaultRow = (): BatchCaseRow => makeBatchDefaultRow();
  const makeBatchFill = (): BatchFill => ({ handler_name: firstHandler, broker_id: firstBroker, employer_name: '', entry_date: '', application_date: todayTaipei(), application_item_id: firstAppItem, amount: itemAmount(firstAppItem) });
  const [mode, setMode] = useState<'single' | 'batch'>('single');
  const [single, setSingle] = useState<BatchCaseRow>(makeSingleDefaultRow);
  const [rows, setRows] = useState<BatchCaseRow[]>(() => Array.from({ length: 5 }, makeBatchDefaultRow));
  const [batchFill, setBatchFill] = useState<BatchFill>(makeBatchFill);
  const [submitting, setSubmitting] = useState(false);
  const submitLockRef = useRef(false);
  const dirtyRows = useRef(new Set<number>());
  const defaultsReady = useRef(Boolean(firstAppItem && firstBroker));

  const handlers = useMemo(() => Array.from(new Set([
    firstHandler,
    ...data.people.filter((item) => item.is_enabled && item.show_as_handler).map((item) => staffFullName(item.name))
  ].filter(Boolean))), [data.people, firstHandler]);
  const brokers = useMemo(() => data.brokers.filter((item) => item.is_enabled), [data.brokers]);
  const appItems = useMemo(() => data.applicationItems.filter((item) => item.is_enabled), [data.applicationItems]);

  // Data arrives after the page mounts. Fill missing defaults once, without replacing edits.
  useEffect(() => {
    if (defaultsReady.current || !firstAppItem || !firstBroker) return;
    defaultsReady.current = true;
    const fillMissing = <T extends BatchFill>(row: T): T => ({
      ...row,
      handler_name: row.handler_name || firstHandler,
      broker_id: row.broker_id || firstBroker,
      ...(!row.application_item_id ? { application_item_id: firstAppItem, amount: itemAmount(firstAppItem) } : {})
    });
    setSingle(fillMissing);
    setRows((current) => current.map(fillMissing));
    setBatchFill(fillMissing);
  }, [firstAppItem, firstBroker, firstHandler]);

  function makeAddedRow(): BatchCaseRow {
    const base = makeBatchDefaultRow();
    return { ...base, ...batchFill, application_item_id: batchFill.application_item_id || base.application_item_id, amount: batchFill.amount.trim() || itemAmount(batchFill.application_item_id || base.application_item_id), copy_count: '1' };
  }

  function beginSubmit() {
    if (submitLockRef.current) {
      pushToast({ type: 'info', title: '案件正在送出中，請勿重複送出。' });
      return false;
    }
    submitLockRef.current = true;
    setSubmitting(true);
    return true;
  }

  function endSubmit() {
    submitLockRef.current = false;
    setSubmitting(false);
  }

  function itemAmount(itemId: string): string {
    const item = data.applicationItems.find((entry) => entry.id === itemId);
    return item?.default_amount == null ? '' : String(Number(item.default_amount));
  }

  function resetSingle() {
    setSingle(makeSingleDefaultRow());
    pushToast({ type: 'info', title: '已清除單筆案件內容' });
  }

  function resetBatchRows() {
    dirtyRows.current.clear();
    setBatchFill(makeBatchFill());
    setRows(Array.from({ length: 5 }, makeBatchDefaultRow));
    pushToast({ type: 'info', title: '已清除批次送件內容' });
  }

  function updateSingle(key: keyof BatchCaseRow, value: string) {
    setSingle((current) => ({ ...current, [key]: value, error: '', ...(key === 'application_item_id' ? { amount: itemAmount(value) } : {}) }));
  }

  function updateRow(index: number, key: keyof BatchCaseRow, value: string) {
    if (value.trim()) dirtyRows.current.add(index);
    setRows((current) => current.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: value, error: '', ...(key === 'application_item_id' ? { amount: itemAmount(value) } : {}) } : row));
  }

  function addRows() {
    setRows((current) => [...current, ...Array.from({ length: 5 }, makeAddedRow)]);
  }

  function deleteRow(index: number) {
    dirtyRows.current = new Set([...dirtyRows.current].filter((i) => i !== index).map((i) => i > index ? i - 1 : i));
    setRows((current) => current.filter((_, rowIndex) => rowIndex !== index));
  }

  function applyBatchFill() {
    const parsedEntryDate = batchFill.entry_date ? parseDateLoose(batchFill.entry_date) : '';
    const parsedDate = batchFill.application_date ? parseDateLoose(batchFill.application_date) : '';
    if (batchFill.entry_date && !parsedEntryDate) {
      pushToast({ type: 'warning', title: ENTRY_DATE_ERROR });
      return;
    }
    if (batchFill.application_date && !parsedDate) {
      pushToast({ type: 'warning', title: DATE_ERROR });
      return;
    }
    if (batchFill.amount.trim() && !isValidAmount(batchFill.amount)) {
      pushToast({ type: 'warning', title: '金額格式錯誤，請輸入 0 或正數。' });
      return;
    }
    setRows((current) => current.map((row) => ({
      ...row,
      application_item_id: batchFill.application_item_id || row.application_item_id,
      amount: batchFill.application_item_id ? (batchFill.amount.trim() || itemAmount(batchFill.application_item_id)) : (batchFill.amount.trim() || row.amount),
      handler_name: batchFill.handler_name || row.handler_name,
      broker_id: batchFill.broker_id || row.broker_id,
      employer_name: batchFill.employer_name || row.employer_name,
      entry_date: parsedEntryDate || row.entry_date,
      application_date: parsedDate || row.application_date,
      error: ''
    })));
    if (parsedEntryDate || parsedDate) {
      setBatchFill((current) => ({
        ...current,
        entry_date: parsedEntryDate || current.entry_date,
        application_date: parsedDate || current.application_date
      }));
    }
    pushToast({ type: 'success', title: '已套用全部，可逐列調整' });
  }

  function normalizeSelectValue(key: keyof BatchCaseRow, value: string): string {
    const clean = value.trim();
    if (!clean) return '';
    if (key === 'broker_id') {
      const matched = data.brokers.find((item) => [item.id, item.name, item.full_name, item.code].some((v) => String(v ?? '').trim() === clean));
      return matched?.id ?? clean;
    }
    if (key === 'application_item_id') {
      const matched = data.applicationItems.find((item) => item.id === clean || item.name === clean);
      return matched?.id ?? clean;
    }
    if (key === 'handler_name') {
      const matched = data.people.find((item) => item.name === staffFullName(clean) || item.display_name === staffFullName(clean));
      return matched?.name ?? clean;
    }
    if (key === 'entry_date' || key === 'application_date') {
      return parseDateLoose(clean) ?? clean;
    }
    if (key === 'amount') {
      const money = parseMoney(clean);
      return money === null ? clean : String(money);
    }
    if (key === 'copy_count') {
      const count = Number(clean.replace(/,/g, ''));
      return Number.isInteger(count) && count > 0 ? String(count) : clean;
    }
    return clean;
  }

  function pasteToGrid(event: ClipboardEvent<HTMLElement>, rowIndex: number, columnKey: keyof BatchCaseRow) {
    if (rowIndex < 0) return;
    const text = event.clipboardData.getData('text');
    if (!text.includes('\n') && !text.includes('\t')) return;
    event.preventDefault();
    const startColumn = batchColumns.findIndex((column) => column.key === columnKey);
    const lines = text.replace(/\r/g, '').split('\n').filter((line) => line.length > 0);
    setRows((current) => {
      const next = [...current];
      while (next.length < rowIndex + lines.length) next.push(makeAddedRow());
      lines.forEach((line, lineOffset) => {
        const values = line.split('\t');
        if (values.some((value) => value.trim())) dirtyRows.current.add(rowIndex + lineOffset);
        values.forEach((value, colOffset) => {
          const column = batchColumns[startColumn + colOffset];
          if (!column) return;
          const actualIndex = rowIndex + lineOffset;
          const normalized = normalizeSelectValue(column.key, value);
          next[actualIndex] = { ...next[actualIndex], [column.key]: normalized, error: '', ...(column.key === 'application_item_id' ? { amount: itemAmount(normalized) } : {}) };
        });
      });
      return next;
    });
  }

  function normalizeDateField(row: BatchCaseRow, setRow: (row: BatchCaseRow) => void, key: 'entry_date' | 'application_date') {
    const value = row[key];
    if (!value) return;
    const parsed = parseDateLoose(value);
    if (!parsed) {
      setRow({ ...row, error: key === 'application_date' ? DATE_ERROR : ENTRY_DATE_ERROR });
      pushToast({ type: 'warning', title: key === 'application_date' ? DATE_ERROR : ENTRY_DATE_ERROR });
      return;
    }
    setRow({ ...row, [key]: parsed, error: '' });
  }

  function normalizeRowDate(index: number, key: 'entry_date' | 'application_date') {
    const row = rows[index];
    if (!row?.[key]) return;
    const parsed = parseDateLoose(row[key]);
    setRows((current) => current.map((entry, rowIndex) => rowIndex === index ? { ...entry, [key]: parsed ?? entry[key], error: parsed ? '' : (key === 'application_date' ? DATE_ERROR : ENTRY_DATE_ERROR) } : entry));
    if (!parsed) pushToast({ type: 'warning', title: key === 'application_date' ? DATE_ERROR : ENTRY_DATE_ERROR });
  }

  function validateRows(inputRows: BatchCaseRow[], isBatch = false): { valid: RegisterCaseInput[]; errors: BatchCaseRow[] } {
    const valid: RegisterCaseInput[] = [];
    const errors = inputRows.map((row) => ({ ...row, error: '' }));
    const seenSubmissionKeys = new Set<string>();
    inputRows.forEach((row, index) => {
      // Shared defaults alone do not turn an unused row into a case.
      if (isBatch && !dirtyRows.current.has(index) && !row.worker_name.trim() && !row.group_no.trim()) return;
      const entryDate = row.entry_date ? parseDateLoose(row.entry_date) : null;
      const applicationDate = parseDateLoose(row.application_date);
      const money = parseMoney(row.amount);
      const copyCount = Number(String(row.copy_count ?? '').trim().replace(/,/g, ''));
      if (!applicationDate) {
        errors[index].error = DATE_ERROR;
        return;
      }
      if (row.entry_date && !entryDate) {
        errors[index].error = ENTRY_DATE_ERROR;
        return;
      }
      const groupNo = String(row.group_no ?? '').trim();
      if (!groupNo) {
        errors[index].error = inputRows.length > 1 ? `第 ${index + 1} 列尚未輸入團號，請補齊後再送出。` : GROUP_NO_REQUIRED;
        return;
      }
      const requiredMissing = !String(row.handler_name ?? '').trim() || !String(row.broker_id ?? '').trim() || !String(row.employer_name ?? '').trim() || !String(row.worker_name ?? '').trim() || !String(row.application_item_id ?? '').trim();
      if (requiredMissing) {
        errors[index].error = '必填欄位未完整';
        return;
      }
      if (!data.brokers.some((item) => item.id === row.broker_id)) {
        errors[index].error = '仲介別不正確';
        return;
      }
      if (!data.applicationItems.some((item) => item.id === row.application_item_id)) {
        errors[index].error = '申請項目不正確';
        return;
      }
      if (!row.amount.trim() || money === null || !Number.isFinite(money) || money < 0) {
        errors[index].error = !row.amount.trim() ? '請手動輸入金額，0 元也請填 0。' : '金額格式錯誤，請輸入 0 或正數。';
        return;
      }
      if (!Number.isInteger(copyCount) || copyCount <= 0) {
        errors[index].error = '張數格式不正確，請輸入正整數。';
        return;
      }
      const submissionKey = [
        row.broker_id,
        row.employer_name.trim(),
        row.worker_name.trim(),
        applicationDate,
        groupNo,
        row.application_item_id,
        money,
        copyCount
      ].join('|').toLowerCase();
      if (seenSubmissionKeys.has(submissionKey)) {
        errors[index].error = '同批資料重複，系統已阻止重複新增。';
        return;
      }
      seenSubmissionKeys.add(submissionKey);

      valid.push({
        handler_name: row.handler_name.trim(),
        broker_id: row.broker_id,
        employer_name: row.employer_name.trim(),
        worker_name: row.worker_name.trim(),
        entry_date: entryDate,
        application_date: applicationDate,
        group_no: groupNo,
        application_item_id: row.application_item_id,
        amount: money,
        copy_count: copyCount
      });
      errors[index].entry_date = entryDate ?? '';
      errors[index].application_date = applicationDate;
      errors[index].amount = String(money);
      errors[index].copy_count = String(copyCount);
    });
    return { valid, errors };
  }

  async function submitSingle(event: FormEvent) {
    event.preventDefault();
    const { valid, errors } = validateRows([single]);
    if (!valid.length) {
      setSingle(errors[0]);
      pushToast({ type: 'error', title: '單筆登記失敗', message: errors[0]?.error || '請輸入完整資料' });
      return;
    }
    if (!beginSubmit()) return;
    try {
      await createCases(valid, data, profile);
      pushToast({ type: 'success', title: '案件已登記' });
      setSingle(makeSingleDefaultRow());
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '新增失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    } finally {
      endSubmit();
    }
  }

  async function submitOnsite() {
    const { valid, errors } = validateRows([single]);
    if (!valid.length) {
      setSingle(errors[0]);
      pushToast({ type: 'error', title: '現場申請失敗', message: errors[0]?.error || '請輸入完整資料' });
      return;
    }
    if (!beginSubmit()) return;
    try {
      await createCases(valid, data, profile, {
        forceStatus: 'pending_pickup',
        note: '現場申請 / 待傳真領件',
        auditAction: '現場申請案件建立'
      });
      pushToast({ type: 'success', title: '現場申請已建立', message: '案件已直接帶入傳真/領件。' });
      setSingle(makeSingleDefaultRow());
      await reload();
      onGoFaxPickup?.();
    } catch (err) {
      pushToast({ type: 'error', title: '現場申請失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    } finally {
      endSubmit();
    }
  }


  async function submitSupplementSingle() {
    const { valid, errors } = validateRows([single]);
    if (!valid.length) {
      setSingle(errors[0]);
      pushToast({ type: 'error', title: '補登失敗', message: errors[0]?.error || '請輸入完整資料' });
      return;
    }
    if (!beginSubmit()) return;
    try {
      const itemName = data.applicationItems.find((item) => item.id === valid[0].application_item_id)?.name ?? '';
      const directArchive = SUPPLEMENT_ARCHIVE_ITEMS.has(itemName);
      await createCases(valid, data, profile, {
        forceStatus: directArchive ? 'archive_registered' : 'pending_pickup',
        note: directArchive ? '補登 / 查詢留存' : '補登 / 待加入預計領件',
        auditAction: '補登案件建立'
      });
      pushToast({
        type: 'success',
        title: '補登完成',
        message: directArchive ? '案件已直接移入案件查詢留存。' : '案件已加入傳真/領件待處理區。'
      });
      setSingle(makeSingleDefaultRow());
      await reload();
      if (!directArchive) onGoFaxPickup?.();
    } catch (err) {
      pushToast({ type: 'error', title: '補登失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    } finally {
      endSubmit();
    }
  }

  async function submitBatchSupplement() {
    const { valid, errors } = validateRows(rows, true);
    setRows(errors);
    const firstError = errors.find((row) => row.error)?.error;
    if (firstError) {
      pushToast({ type: 'error', title: '批次補登失敗', message: firstError });
      return;
    }
    if (!valid.length) {
      pushToast({ type: 'error', title: '批次補登失敗', message: '沒有可補登的有效資料，請檢查紅字列。' });
      return;
    }
    if (!beginSubmit()) return;
    try {
      const pickupRows = valid.filter((row) => {
        const itemName = data.applicationItems.find((item) => item.id === row.application_item_id)?.name ?? '';
        return !SUPPLEMENT_ARCHIVE_ITEMS.has(itemName);
      });
      const archiveRows = valid.filter((row) => {
        const itemName = data.applicationItems.find((item) => item.id === row.application_item_id)?.name ?? '';
        return SUPPLEMENT_ARCHIVE_ITEMS.has(itemName);
      });
      if (pickupRows.length) {
        await createCases(pickupRows, data, profile, {
          forceStatus: 'pending_pickup',
          note: '補登 / 待加入預計領件',
          auditAction: valid.length > 1 ? '批次補登案件建立｜傳真領件' : '補登案件建立'
        });
      }
      if (archiveRows.length) {
        await createCases(archiveRows, data, profile, {
          forceStatus: 'archive_registered',
          note: '補登 / 查詢留存',
          auditAction: valid.length > 1 ? '批次補登案件建立｜查詢留存' : '補登案件建立'
        });
      }
      pushToast({
        type: 'success',
        title: '批次補登完成',
        message: `已補登 ${valid.length} 筆：${pickupRows.length} 筆已加入傳真/領件，${archiveRows.length} 筆已直接移入案件查詢。`
      });
      dirtyRows.current.clear();
      setBatchFill(makeBatchFill());
      setRows(Array.from({ length: 5 }, makeBatchDefaultRow));
      await reload();
      if (pickupRows.length) onGoFaxPickup?.();
    } catch (err) {
      pushToast({ type: 'error', title: '批次補登失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    } finally {
      endSubmit();
    }
  }

  async function submitBatch() {
    const { valid, errors } = validateRows(rows, true);
    setRows(errors);
    const firstError = errors.find((row) => row.error)?.error;
    if (firstError) {
      pushToast({ type: 'error', title: '批次送件失敗', message: firstError });
      return;
    }
    if (!valid.length) {
      pushToast({ type: 'error', title: '批次送件失敗', message: '沒有可送出的有效資料，請檢查紅字列。' });
      return;
    }
    if (!beginSubmit()) return;
    try {
      await createCases(valid, data, profile);
      pushToast({ type: 'success', title: `批次送件完成`, message: `已新增 ${valid.length} 筆案件。` });
      dirtyRows.current.clear();
      setBatchFill(makeBatchFill());
      setRows(Array.from({ length: 5 }, makeBatchDefaultRow));
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '批次新增失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    } finally {
      endSubmit();
    }
  }

  function isValidAmount(value: string) {
    const amount = parseMoney(value);
    return Boolean(value.trim()) && amount !== null && Number.isFinite(amount) && amount >= 0;
  }

  function brokerButtons(value: string, onChange: (value: string) => void, label: string, rowIndex = -1) {
    return <div className="registration-brokers" role="group" aria-label={label} onPaste={(event) => pasteToGrid(event, rowIndex, 'broker_id')}>
      {brokers.map((broker) => <button key={broker.id} type="button" aria-pressed={value === broker.id} className={value === broker.id ? 'selected' : ''} onClick={() => onChange(broker.id)}>{broker.name}</button>)}
    </div>;
  }

  function handlerSelect(value: string, onChange: (value: string) => void, label: string) {
    return <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">請選擇承辦</option>{handlers.map((name) => <option key={name} value={name}>{name}</option>)}
    </select>;
  }

  function itemSelect(value: string, onChange: (value: string) => void, label: string, rowIndex = -1, optional = false) {
    return <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} onPaste={(event) => pasteToGrid(event, rowIndex, 'application_item_id')}>
      <option value="">{optional ? '不變更項目' : '請選擇項目'}</option>
      {appItems.map((item) => <option key={item.id} value={item.id}>{item.name}｜{item.default_amount == null ? '手動輸入' : `${Number(item.default_amount).toLocaleString('zh-TW')} 元`}</option>)}
    </select>;
  }

  const renderField = (row: BatchCaseRow, onChange: (key: keyof BatchCaseRow, value: string) => void, key: keyof BatchCaseRow, rowIndex = -1) => {
    const label = `${rowIndex < 0 ? '' : `第 ${rowIndex + 1} 列 `}${key === 'handler_name' ? '送件承辦' : batchColumns.find((column) => column.key === key)?.label || key}`;
    if (key === 'handler_name') return handlerSelect(row.handler_name, (value) => onChange(key, value), label);
    if (key === 'broker_id') return brokerButtons(row.broker_id, (value) => onChange(key, value), label, rowIndex);
    if (key === 'application_item_id') return itemSelect(row.application_item_id, (value) => onChange(key, value), label, rowIndex);
    const dateKey = key === 'entry_date' || key === 'application_date' ? key : null;
    if (dateKey) return <div className="registration-date">
      <input aria-label={label} value={row[dateKey]} placeholder="YYYY-MM-DD" inputMode="numeric" onChange={(event) => onChange(key, event.target.value)} onBlur={() => rowIndex < 0 ? normalizeDateField(row, setSingle, dateKey) : normalizeRowDate(rowIndex, dateKey)} onPaste={(event) => pasteToGrid(event, rowIndex, key)} />
      {rowIndex < 0 && dateKey === 'application_date' ? <button className="secondary-button" type="button" onClick={() => onChange(key, todayTaipei())}>今天</button> : null}
    </div>;
    const input = <input aria-label={label} value={String(row[key] ?? '')} type={key === 'copy_count' ? 'number' : 'text'} min={key === 'copy_count' ? 1 : undefined} step={key === 'copy_count' ? 1 : undefined} inputMode={key === 'amount' ? 'decimal' : key === 'copy_count' ? 'numeric' : undefined} placeholder={key === 'amount' ? '請輸入金額' : undefined} onChange={(event) => onChange(key, event.target.value)} onPaste={(event) => pasteToGrid(event, rowIndex, key)} />;
    return key === 'copy_count' ? <div className="registration-quantity">{input}<span>張</span></div> : input;
  };

  const singleFields: Array<{ key: keyof BatchCaseRow; label: string }> = [
    { key: 'handler_name', label: '送件承辦' }, { key: 'broker_id', label: '仲介別' },
    { key: 'employer_name', label: '雇主名稱' }, { key: 'worker_name', label: '工人姓名' }, { key: 'group_no', label: '團號' },
    { key: 'entry_date', label: '入境日（選填）' }, { key: 'application_date', label: '申請日' },
    { key: 'application_item_id', label: '申請項目' }, { key: 'amount', label: '金額' }, { key: 'copy_count', label: '張數' }
  ];

  return <div className="page-content case-registration-page">
    <PageHeader title="居留案件登記" description="填寫案件資料後送出；多筆案件可使用批次送件。" />
    <div className="tabs">
      <button disabled={submitting} className={mode === 'single' ? 'active' : ''} onClick={() => setMode('single')}>單筆案件登記</button>
      <button disabled={submitting} className={mode === 'batch' ? 'active' : ''} onClick={() => setMode('batch')}>批次送件</button>
    </div>
    {mode === 'single' ? <form className="card full-width-card registration-card" onSubmit={submitSingle} noValidate>
      <fieldset disabled={submitting}>
        <div className="registration-fields">
          {singleFields.map((field) => <div className="registration-field" key={field.key}>
            <span>{field.label}</span>{renderField(single, updateSingle, field.key)}
          </div>)}
        </div>
        {single.error ? <div className="inline-error" role="alert">{single.error}</div> : null}
        <div className="registration-actions">
          <button type="button" className="ghost-button" onClick={resetSingle}>清除內容</button>
          <div>
            <button type="button" className="secondary-button" onClick={submitOnsite}>現場申請</button>
            <button type="button" className="supplement-button" onClick={submitSupplementSingle}>補登</button>
            <button type="submit" className="primary-button">{submitting ? '送出中…' : '送出登記'}</button>
          </div>
        </div>
      </fieldset>
    </form> : <section className="card full-width-card registration-card">
      <fieldset disabled={submitting}>
        <div className="registration-fields registration-shared-fields">
          <div className="registration-field"><span>送件承辦</span>{handlerSelect(batchFill.handler_name, (value) => {
            setBatchFill((current) => ({ ...current, handler_name: value }));
            setRows((current) => current.map((row) => ({ ...row, handler_name: value })));
          }, '批次送件承辦')}</div>
          <div className="registration-field"><span>仲介別</span>{brokerButtons(batchFill.broker_id, (value) => setBatchFill((current) => ({ ...current, broker_id: value })), '批次仲介別')}</div>
          <label className="registration-field"><span>雇主名稱</span><input aria-label="批次雇主名稱" value={batchFill.employer_name} onChange={(event) => setBatchFill((current) => ({ ...current, employer_name: event.target.value }))} placeholder="同一雇主可一次帶入" /></label>
          <label className="registration-field"><span>入境日（選填）</span><input aria-label="批次入境日" placeholder="YYYY-MM-DD" value={batchFill.entry_date} onChange={(event) => setBatchFill((current) => ({ ...current, entry_date: event.target.value }))} /></label>
          <label className="registration-field"><span>申請日</span><div className="registration-date"><input aria-label="批次申請日" placeholder="YYYY-MM-DD" value={batchFill.application_date} onChange={(event) => setBatchFill((current) => ({ ...current, application_date: event.target.value }))} /><button type="button" className="secondary-button" onClick={() => setBatchFill((current) => ({ ...current, application_date: todayTaipei() }))}>今天</button></div></label>
        </div>
        <div className="registration-batch-defaults">
          <div className="registration-field"><span>批次申請項目</span>{itemSelect(batchFill.application_item_id, (value) => setBatchFill((current) => ({ ...current, application_item_id: value, amount: itemAmount(value) })), '批次申請項目', -1, true)}</div>
          <label className="registration-field"><span>批次金額</span><input aria-label="批次金額" inputMode="decimal" placeholder="請輸入金額" value={batchFill.amount} onChange={(event) => setBatchFill((current) => ({ ...current, amount: event.target.value }))} /></label>
          <button type="button" className="secondary-button" onClick={applyBatchFill}>套用全部</button>
          <p>套用後仍可逐列修改；張數預設 1 張，可自行調整。</p>
        </div>
        <div className="registration-table-heading"><strong>案件明細</strong><span>可從 Excel 貼上多筆資料，未填寫的空白列不會送出。</span><button type="button" className="secondary-button" onClick={addRows}>＋ 增加 5 列</button></div>
        <div className="table-wrap registration-table-wrap">
          <table className="data-table registration-batch-table">
            <thead><tr><th>序</th>{batchColumns.map((column) => <th key={column.key}>{column.label}</th>)}<th>操作</th></tr></thead>
            <tbody>{rows.map((row, index) => <tr key={index} className={row.error ? 'row-error' : ''}>
              <td>{index + 1}</td>{batchColumns.map((column) => <td key={column.key}>{renderField(row, (key, value) => updateRow(index, key, value), column.key, index)}{column.key === 'worker_name' && row.error ? <div className="cell-error" role="alert">{row.error}</div> : null}</td>)}
              <td><button className="danger-link" type="button" aria-label={`刪除第 ${index + 1} 列`} onClick={() => deleteRow(index)}>刪除</button></td>
            </tr>)}</tbody>
          </table>
        </div>
        <div className="registration-actions"><button type="button" className="ghost-button" onClick={resetBatchRows}>清除全部</button><div><button className="supplement-button" type="button" onClick={submitBatchSupplement}>批次補登</button><button className="primary-button" type="button" onClick={submitBatch}>{submitting ? '送出中…' : '批次送出'}</button></div></div>
      </fieldset>
    </section>}
  </div>;
}
