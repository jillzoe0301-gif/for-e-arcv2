import { useEffect, useMemo, useState } from 'react';
import { cancelCasePayment, createPaymentBatch, moveCaseFromPaymentToFaxPickup, removeCaseFromPayment, restoreCaseToPayment, updatePendingPaymentAmount } from '../api/repository';
import { ReceiptPdfImport } from '../components/ReceiptPdfImport';
import { faxCategory } from '../utils/faxCategories';
import { DataTable } from '../components/DataTable';
import { Modal } from '../components/Modal';
import { WorkflowHelp } from '../components/WorkflowHelp';
import { staffFullName } from '../utils/personNames';
import { SearchInput } from '../components/SearchInput';
import { CaseStatusBadge } from '../components/StatusBadge';
import { useToast } from '../context/ToastContext';
import type { ArcCase, ArcData, BankAccount, Profile } from '../types';
import { todayTaipei } from '../utils/date';
import { formatMoney, parseMoney } from '../utils/number';
import { canDeleteData } from '../utils/permissions';
import { rowMatchesKeyword } from '../utils/search';
import { sortCasesByApplicationDateAndGroup } from '../utils/sort';

function strictPaymentAmount(value: unknown): number | null {
  const raw = String(value ?? '').normalize('NFKC').trim();
  if (!raw) return null;
  const parsed = parseMoney(raw);
  if (parsed === null || !Number.isFinite(parsed) || parsed < 0) return null;
  return parsed;
}

function isNoBalanceBrokerName(name: string | undefined) {
  return Boolean(name && (name.includes('灃禾') || name.includes('乾坤')));
}

function brokerToneClass(name: string | undefined) {
  if (name?.includes('灃康')) return 'broker-tone-fengkang';
  if (name?.includes('乾坤')) return 'broker-tone-qiankun';
  if (name?.includes('灃禾')) return 'broker-tone-fenghe';
  return 'broker-tone-default';
}

function accountLast5(account: BankAccount) {
  return account.account_last5 || account.account_no.slice(-5);
}

function accountBank(account: BankAccount) {
  return [account.bank_name || account.account_name, account.bank_code].filter(Boolean).join(' ');
}

interface BrokerPaymentMeta {
  paymentDate?: string;
  payerName?: string;
}

export function PaymentPage({ data, profile, reload }: { data: ArcData; profile: Profile | null; reload: () => Promise<void> }) {
  const { pushToast } = useToast();
  const [keyword, setKeyword] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [defaultPaymentDate] = useState(todayTaipei());
  const [cancelTarget, setCancelTarget] = useState<ArcCase | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [amountDrafts, setAmountDrafts] = useState<Record<string, string>>({});
  const [amountErrors, setAmountErrors] = useState<Record<string, string>>({});
  const [accountIdsByBroker, setAccountIdsByBroker] = useState<Record<string, string>>({});
  const [paymentMetaByBroker, setPaymentMetaByBroker] = useState<Record<string, BrokerPaymentMeta>>({});
  const [submittingBrokerId, setSubmittingBrokerId] = useState<string | null>(null);
  const [movingBrokerId, setMovingBrokerId] = useState<string | null>(null);
  const [accountDetailsId, setAccountDetailsId] = useState<string | null>(null);
  const accountDetails = data.accounts.find(account => account.id === accountDetailsId);
  const paymentBusy = Boolean(submittingBrokerId || movingBrokerId);

  const pendingCases = useMemo(() => sortCasesByApplicationDateAndGroup(data.cases.filter((caseRow) =>
    caseRow.status === 'pending_payment' && rowMatchesKeyword(keyword, [caseRow.employer_name, caseRow.worker_name, caseRow.group_no, caseRow.case_no])
  )), [data.cases, keyword]);

  const cancelledCases = useMemo(() => data.cases.filter((caseRow) =>
    caseRow.status === 'cancelled' && rowMatchesKeyword(keyword, [caseRow.employer_name, caseRow.worker_name, caseRow.group_no, caseRow.case_no])
  ), [data.cases, keyword]);

  function amountForCase(row: ArcCase) {
    return strictPaymentAmount(amountDrafts[row.id] ?? String(row.amount ?? 0)) ?? 0;
  }

  function getBrokerMeta(brokerId: string) {
    const meta = paymentMetaByBroker[brokerId] ?? {};
    return {
      paymentDate: meta.paymentDate ?? defaultPaymentDate,
      payerName: meta.payerName ?? profile?.display_name ?? ''
    };
  }

  function updateBrokerMeta(brokerId: string, patch: BrokerPaymentMeta) {
    setPaymentMetaByBroker((current) => ({
      ...current,
      [brokerId]: { ...(current[brokerId] ?? {}), ...patch }
    }));
  }

  useEffect(() => {
    setAccountIdsByBroker((current) => {
      const next = { ...current };
      for (const broker of data.brokers.filter((item) => item.is_enabled)) {
        const accounts = data.accounts.filter((account) => account.is_enabled && account.broker_id === broker.id);
        const currentAccountId = current[broker.id];
        if (currentAccountId && accounts.some((account) => account.id === currentAccountId)) continue;
        delete next[broker.id];
      }
      return next;
    });
  }, [data.accounts, data.brokers]);

  const brokerGroups = useMemo(() => data.brokers
    .filter((broker) => broker.is_enabled)
    .map((broker) => {
      const cases = pendingCases.filter((caseRow) => caseRow.broker_id === broker.id);
      const accounts = data.accounts.filter((account) => account.is_enabled && account.broker_id === broker.id);
      const selectedCases = cases.filter((caseRow) => selectedIds.includes(caseRow.id));
      const selectedAccountId = accountIdsByBroker[broker.id] ?? '';
      const selectedAccount = accounts.find((account) => account.id === selectedAccountId) ?? null;
      const pendingTotal = cases.reduce((sum, caseRow) => sum + amountForCase(caseRow), 0);
      const selectedTotal = selectedCases.reduce((sum, caseRow) => sum + amountForCase(caseRow), 0);
      const accountWarning = accounts.length === 0 ? '此仲介尚未設定扣款帳號，請先至系統設定新增帳戶。' : '';
      return { broker, cases, accounts, selectedCases, selectedAccountId, selectedAccount, pendingTotal, selectedTotal, accountWarning };
    })
    .filter((group) => group.cases.length > 0), [accountIdsByBroker, amountDrafts, data.accounts, data.brokers, pendingCases, selectedIds]);

  async function copyAccount(account: BankAccount) {
    try {
      await navigator.clipboard.writeText(account.account_no);
      pushToast({ type: 'success', title: '已複製銀行帳號', message: account.account_no });
    } catch {
      pushToast({ type: 'warning', title: '無法自動複製，請手動複製。' });
    }
  }

  function setBrokerAccountId(brokerId: string, accountId: string) {
    setAccountIdsByBroker((current) => ({ ...current, [brokerId]: accountId }));
  }

  function toggle(row: ArcCase) {
    setSelectedIds((current) => current.includes(row.id) ? current.filter((id) => id !== row.id) : [...current, row.id]);
  }

  function selectBrokerCases(targetBrokerId: string) {
    const ids = pendingCases.filter((item) => item.broker_id === targetBrokerId).map((item) => item.id);
    setSelectedIds((current) => Array.from(new Set([...current, ...ids])));
  }

  function clearBrokerSelection(targetBrokerId: string) {
    const ids = new Set(pendingCases.filter((item) => item.broker_id === targetBrokerId).map((item) => item.id));
    setSelectedIds((current) => current.filter((id) => !ids.has(id)));
  }

  function clearSelected() {
    setSelectedIds([]);
  }

  function changeAmount(row: ArcCase, value: string) {
    setAmountDrafts((current) => ({ ...current, [row.id]: value }));
    setAmountErrors((current) => {
      const next = { ...current };
      delete next[row.id];
      return next;
    });
  }

  async function saveAmount(row: ArcCase) {
    const raw = amountDrafts[row.id] ?? String(row.amount ?? 0);
    const nextAmount = strictPaymentAmount(raw);
    if (nextAmount === null) {
      setAmountErrors((current) => ({ ...current, [row.id]: '金額格式不正確，請重新輸入。' }));
      pushToast({ type: 'warning', title: '金額格式不正確，請重新輸入。' });
      return;
    }
    setAmountErrors((current) => {
      const next = { ...current };
      delete next[row.id];
      return next;
    });
    if (Number(row.amount ?? 0) === nextAmount) return;
    try {
      await updatePendingPaymentAmount(row, nextAmount, profile);
      pushToast({ type: 'success', title: '待繳金額已更新', message: `${row.case_no}：${formatMoney(nextAmount)} 元` });
      setAmountDrafts((current) => {
        const next = { ...current };
        delete next[row.id];
        return next;
      });
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '金額修改失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    }
  }

  async function submitBrokerBatch(brokerId: string) {
    const broker = data.brokers.find((item) => item.id === brokerId);
    const selectedCases = pendingCases.filter((caseRow) => caseRow.broker_id === brokerId && selectedIds.includes(caseRow.id));
    const accountId = accountIdsByBroker[brokerId] ?? '';
    const selectedAccount = data.accounts.find((item) => item.id === accountId && item.is_enabled);
    const accounts = data.accounts.filter((item) => item.is_enabled && item.broker_id === brokerId);
    const { paymentDate, payerName } = getBrokerMeta(brokerId);

    if (!selectedCases.length) return pushToast({ type: 'warning', title: `請先勾選${broker?.name ?? '此仲介'}待繳案件` });
    if (accounts.length === 0) return pushToast({ type: 'warning', title: '此仲介尚未設定扣款帳號，請先至系統設定新增帳戶。' });
    if (!accountId) return pushToast({ type: 'warning', title: '請選擇扣款帳號' });
    if (!selectedAccount || selectedAccount.broker_id !== brokerId) return pushToast({ type: 'warning', title: '請選擇該仲介的扣款帳號' });
    const invalidCase = selectedCases.find((caseRow) => strictPaymentAmount(amountDrafts[caseRow.id] ?? String(caseRow.amount ?? 0)) === null);
    if (invalidCase) {
      setAmountErrors((current) => ({ ...current, [invalidCase.id]: '金額格式不正確，請重新輸入。' }));
      return pushToast({ type: 'warning', title: '金額格式不正確，請重新輸入。', message: invalidCase.case_no });
    }
    if (selectedCases.some(c => c.receipt_import && c.payment_date !== paymentDate)) return pushToast({ type: 'warning', title: '收據日期與本次繳費日期不同', message: '不同收費日期請分批登錄，並使用收據上的日期。' });
    if (selectedCases.some(c => c.receipt_import && amountForCase(c) !== c.receipt_import.case_amount)) return pushToast({ type: 'warning', title: '案件金額與已核對收據不同', message: '請恢復與收據相符的案件金額後再登錄。' });
    const amountOverrides = Object.fromEntries(selectedCases.map((caseRow) => [caseRow.id, amountForCase(caseRow)]));
    const total = selectedCases.reduce((sum, caseRow) => sum + amountForCase(caseRow), 0);
    setSubmittingBrokerId(brokerId);
    try {
      await createPaymentBatch({ caseIds: selectedCases.map((caseRow) => caseRow.id), brokerId, accountId, paymentDate, payerName, data, actor: profile, amountOverrides });
      pushToast({ type: 'success', title: `${broker?.name ?? '此仲介'}繳費批次已建立`, message: `共 ${selectedCases.length} 筆，金額 ${formatMoney(total)} 元。` });
      clearBrokerSelection(brokerId);
      setAmountDrafts((current) => {
        const next = { ...current };
        for (const caseRow of selectedCases) delete next[caseRow.id];
        return next;
      });
      setAmountErrors((current) => {
        const next = { ...current };
        for (const caseRow of selectedCases) delete next[caseRow.id];
        return next;
      });
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '建立批次失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    } finally {
      setSubmittingBrokerId(null);
    }
  }

  async function moveSelectedToFaxPickup(brokerId: string) {
    if (!profile || !['admin', 'staff'].includes(profile.role)) {
      pushToast({ type: 'warning', title: '您沒有移入傳真/領件的權限。' });
      return;
    }
    const broker = data.brokers.find((item) => item.id === brokerId);
    const selectedCases = pendingCases.filter((caseRow) => caseRow.broker_id === brokerId && selectedIds.includes(caseRow.id));
    if (!selectedCases.length) {
      pushToast({ type: 'warning', title: `請先勾選${broker?.name ?? '此仲介'}要移入傳真/領件的案件` });
      return;
    }
    if (!window.confirm(`確定將已選取的 ${selectedCases.length} 筆案件標記為「無須繳費」並移入傳真/領件嗎？`)) return;

    setMovingBrokerId(brokerId);
    let successCount = 0;
    const failed: string[] = [];
    try {
      for (const caseRow of selectedCases) {
        try {
          await moveCaseFromPaymentToFaxPickup(caseRow, profile);
          successCount += 1;
        } catch (err) {
          failed.push(`${caseRow.case_no}：${err instanceof Error ? err.message : '移入失敗'}`);
        }
      }
      setSelectedIds((ids) => ids.filter((id) => !selectedCases.some((caseRow) => caseRow.id === id)));
      if (successCount) {
        pushToast({
          type: failed.length ? 'warning' : 'success',
          title: `已將 ${successCount} 筆案件移入傳真/領件`,
          message: failed.length ? `另有 ${failed.length} 筆未完成：${failed.join('；')}` : '所選案件已標記為無須繳費，不會建立繳費批次。'
        });
      } else {
        pushToast({ type: 'error', title: '選取案件皆未能移入傳真/領件', message: failed.join('；') });
      }
      await reload();
    } finally {
      setMovingBrokerId(null);
    }
  }

  async function confirmCancel() {
    if (!cancelTarget) return;
    if (!cancelReason.trim()) return pushToast({ type: 'warning', title: '請輸入取消原因' });
    try {
      await cancelCasePayment(cancelTarget, cancelReason.trim(), profile);
      pushToast({ type: 'success', title: '已取消繳費' });
      setCancelTarget(null);
      setCancelReason('');
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '取消失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    }
  }

  async function restore(row: ArcCase) {
    const reason = window.prompt('請輸入恢復待繳原因') || '';
    if (!reason.trim()) return;
    try {
      await restoreCaseToPayment(row, reason, profile);
      pushToast({ type: 'success', title: '已恢復為待繳' });
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '恢復失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    }
  }

  async function removeCancelled(row: ArcCase) {
    if (!canDeleteData(profile?.role)) {
      pushToast({ type: 'warning', title: '您沒有刪除權限。' });
      return;
    }
    if (!window.confirm('確定要刪除此筆資料嗎？刪除後不可復原。')) return;
    try {
      await removeCaseFromPayment(row, profile);
      pushToast({ type: 'success', title: '取消案件已從繳費頁移除' });
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '刪除失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    }
  }

  async function removePending(row: ArcCase) {
    if (!canDeleteData(profile?.role)) {
      pushToast({ type: 'warning', title: '您沒有刪除權限。' });
      return;
    }
    if (!window.confirm('確定要刪除此筆待繳案件嗎？刪除後不可復原。')) return;
    try {
      await removeCaseFromPayment(row, profile);
      pushToast({ type: 'success', title: '已從居留證繳費頁移除', message: '案件主資料仍保留於案件查詢。' });
      setSelectedIds((ids) => ids.filter((id) => id !== row.id));
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '刪除失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    }
  }

  async function moveToFaxPickup(row: ArcCase) {
    if (!profile || !['admin', 'staff'].includes(profile.role)) {
      pushToast({ type: 'warning', title: '您沒有移入傳真/領件的權限。' });
      return;
    }
    if (!window.confirm('確定將此案件移入傳真/領件嗎？此操作代表該筆案件不需繳費，將不會建立繳費批次。')) return;
    try {
      await moveCaseFromPaymentToFaxPickup(row, profile);
      pushToast({ type: 'success', title: '已移入傳真/領件', message: '此案件不會建立繳費批次，已進入移民署傳真領件待處理區。' });
      setSelectedIds((ids) => ids.filter((id) => id !== row.id));
      await reload();
    } catch (err) {
      pushToast({ type: 'error', title: '移入傳真/領件失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    }
  }

  const columns = [
    { key: 'check', title: '選取', render: (row: ArcCase) => <input type="checkbox" aria-label={`${row.worker_name} 選取繳費`} disabled={paymentBusy} checked={selectedIds.includes(row.id)} onChange={() => toggle(row)} /> },
    { key: 'case', title: '案件資料', render: (row: ArcCase) => <div className="payment-case-person"><span>{row.employer_name}</span><strong>{row.worker_name}</strong><small>{row.case_no}{row.group_no ? ` · 團號 ${row.group_no}` : ''}</small></div> },
    { key: 'item', title: '申請項目', render: (row: ArcCase) => { const item = data.applicationItems.find(item => item.id === row.application_item_id); return <span className={`case-category-label category-${faxCategory(item)}`}>{item?.name ?? ''}</span>; } },
    { key: 'handler', title: '送件承辦', render: (row: ArcCase) => staffFullName(row.handler_name) },
    { key: 'date', title: '申請日 / 收費日', render: (row: ArcCase) => <div className="payment-case-dates"><span>{row.application_date}</span><span className={row.payment_date ? '' : 'payment-missing'}>{row.payment_date || '未填'}</span></div> },
    { key: 'amount', title: '金額', render: (row: ArcCase) => <div className="amount-edit-wrap"><input aria-label={`${row.worker_name} 待繳金額`} className={`mini-input payment-amount-field ${amountErrors[row.id] ? 'error' : ''}`} inputMode="decimal" value={amountDrafts[row.id] ?? String(row.amount ?? 0)} onChange={(event) => changeAmount(row, event.target.value)} onBlur={() => saveAmount(row)} disabled={!profile || paymentBusy} />{amountErrors[row.id] ? <span className="inline-error">{amountErrors[row.id]}</span> : null}</div> },
    { key: 'copies', title: '張數', render: (row: ArcCase) => `${row.copy_count ?? 1} 張` },
    { key: 'action', title: '操作', render: (row: ArcCase) => <div className="action-stack horizontal">{profile && ['admin', 'staff'].includes(profile.role) ? <button className="secondary-button mini" type="button" disabled={paymentBusy} onClick={() => moveToFaxPickup(row)}>無須繳費</button> : null}<button className="danger-link" type="button" disabled={paymentBusy} onClick={() => setCancelTarget(row)}>取消繳費</button>{canDeleteData(profile?.role) ? <button className="danger-link" type="button" disabled={paymentBusy} onClick={() => removePending(row)}>刪除</button> : null}</div> }
  ];

  const cancelledColumns = [
    { key: 'case_no', title: '案件編號', render: (row: ArcCase) => row.case_no },
    { key: 'status', title: '狀態', render: (row: ArcCase) => <CaseStatusBadge status={row.status} /> },
    { key: 'employer', title: '雇主', render: (row: ArcCase) => row.employer_name },
    { key: 'worker', title: '工人', render: (row: ArcCase) => row.worker_name },
    { key: 'reason', title: '取消原因', render: (row: ArcCase) => row.cancelled_reason ?? '' },
    { key: 'restore', title: '操作', render: (row: ArcCase) => <div className="action-stack horizontal"><button className="secondary-button mini" onClick={() => restore(row)}>恢復待繳</button>{canDeleteData(profile?.role) ? <button className="danger-link" onClick={() => removeCancelled(row)}>刪除</button> : null}</div> }
  ];

  return (
    <div className="page-content payment-page compact-work-page">
      <header className="compact-page-header">
        <h1>居留證繳費</h1>
        <div className="compact-page-actions">
      <ReceiptPdfImport compact data={data} mode="payment" disabled={!profile || !['admin', 'staff'].includes(profile.role) || Boolean(submittingBrokerId || movingBrokerId)} onImported={async (ids, date) => {
        setKeyword(''); setAccountIdsByBroker({});
        const rows = data.cases.filter(c => ids.includes(c.id));
        setSelectedIds(ids); setPaymentMetaByBroker(current => ({ ...current, ...Object.fromEntries(rows.map(c => [c.broker_id, { paymentDate: date, payerName: profile?.display_name ?? '' }])) }));
        await reload();
        pushToast({ type: 'success', title: `已帶入 ${ids.length} 筆收據資料`, message: '請核對各筆收費日期，人工選擇帳號後完成繳費登錄。不同日期請分批登錄。' });
      }} />
          <WorkflowHelp label="繳費操作說明">
            <strong>手動登錄或上傳收據</strong>
            <p>可照常填寫，或上傳整包 PDF 核對後帶入；繳費帳號仍由人工選擇。</p>
            <p>各仲介獨立選擇帳號與勾選案件。點銀行按鈕選定扣款帳號，點 ⓘ 查看及複製完整帳號。</p>
            <p>收據金額與系統案件金額須一致；不同收費日期請分批登錄。</p>
          </WorkflowHelp>
        </div>
      </header>
      <section className="payment-search-card" aria-label="搜尋待繳案件">
        <div className="search-toolbar payment-search-toolbar">
          <SearchInput id="pendingPaymentSearch" value={keyword} onCommit={setKeyword} placeholder="搜尋待繳案件：雇主、工人、團號、案件編號" />
          <button className="ghost-button" type="button" disabled={paymentBusy} onClick={clearSelected}>全部取消勾選</button>
        </div>
      </section>

      <div className="payment-broker-groups">
        {brokerGroups.length ? brokerGroups.map((group) => {
          const { broker, cases, accounts, selectedCases, selectedAccount, selectedAccountId, pendingTotal, selectedTotal, accountWarning } = group;
          const meta = getBrokerMeta(broker.id);
          const hideBalance = isNoBalanceBrokerName(broker.name);
          return (
            <section className={`broker-payment-card ${brokerToneClass(broker.name)}`} key={broker.id}>
              <div className="broker-payment-head">
                <h2>{broker.name}</h2>
                <span className="broker-payment-total">待繳 {cases.length} 件 · 總額 {formatMoney(pendingTotal)} 元</span>
                {hideBalance ? <span className="broker-finance-notice">繳費前請先與財務確認。</span> : null}
                <strong className="broker-selected-total" aria-live="polite">已選 {selectedCases.length} 件 · {formatMoney(selectedTotal)} 元</strong>
              </div>
              <div className="broker-account-picker">
                <div className="broker-account-caption"><strong>扣款帳號</strong><span>{selectedAccount ? '已選定本次帳號' : '請選擇扣款帳號'}</span></div>
                {accounts.length ? <div className="broker-account-list" role="group" aria-label={`${broker.name} 扣款帳號`}>
                  {accounts.map((account) => <div className={`broker-bank-option${account.id === selectedAccountId ? ' selected' : ''}`} key={account.id}>
                    <button type="button" className="broker-bank-select" aria-pressed={account.id === selectedAccountId} aria-label={`${broker.name} 選擇 ${accountBank(account)} 末五碼 ${accountLast5(account)}`} disabled={paymentBusy} onClick={() => setBrokerAccountId(broker.id, account.id)}>
                      <strong>{accountBank(account)}<span>｜末五碼 {accountLast5(account)}</span></strong>
                      <span className={!hideBalance && Number(account.current_balance) < 0 ? 'bank-negative-balance' : ''}>{!hideBalance ? `餘額 ${formatMoney(account.current_balance)} 元` : '餘額請與財務確認'}{account.id === selectedAccountId ? ' · 已選取' : ''}</span>
                    </button>
                    <button type="button" className="bank-info-button" aria-label={`${broker.name} ${accountBank(account)} 末五碼 ${accountLast5(account)} 完整帳號`} title="查看及複製完整帳號" onClick={() => setAccountDetailsId(account.id)}>ⓘ</button>
                  </div>)}
                </div> : <p className="account-warning">{accountWarning}</p>}
              </div>
              <div className="payment-panel broker-payment-panel">
                <label><span>繳費日期</span><input aria-label={`${broker.name} 繳費日期`} type="date" value={meta.paymentDate} disabled={paymentBusy} onChange={(e) => updateBrokerMeta(broker.id, { paymentDate: e.target.value })} /></label>
                <label><span>繳款人</span><input aria-label={`${broker.name} 繳款人`} value={meta.payerName} disabled={paymentBusy} onChange={(e) => updateBrokerMeta(broker.id, { payerName: e.target.value })} /></label>
                <div className="broker-payment-buttons">
                  <button className="secondary-button" type="button" disabled={paymentBusy} onClick={() => selectBrokerCases(broker.id)}>本區一鍵勾選</button>
                  <button className="ghost-button" type="button" disabled={paymentBusy} onClick={() => clearBrokerSelection(broker.id)}>本區取消</button>
                  {profile && ['admin', 'staff'].includes(profile.role) ? <button className="secondary-button" type="button" onClick={() => moveSelectedToFaxPickup(broker.id)} disabled={paymentBusy || selectedCases.length === 0}>{movingBrokerId === broker.id ? '移入中...' : `無須繳費｜移入傳真/領件（${selectedCases.length}）`}</button> : null}
                  <button className="primary-button" onClick={() => submitBrokerBatch(broker.id)} disabled={paymentBusy || !selectedCases.length || !selectedAccount || !meta.paymentDate}>{submittingBrokerId === broker.id ? '建立中...' : `${broker.name} 繳費扣款`}</button>
                </div>
              </div>

              <div className="result-area scroll-result broker-payment-table-wrap">
                <DataTable columns={columns} rows={cases} rowClassName={row => `category-${faxCategory(data.applicationItems.find(item => item.id === row.application_item_id))}`} rowKey={(row) => row.id} emptyText={`此仲介目前無符合資料`} />
              </div>
            </section>
          );
        }) : <section className="card full-width-card empty-state">目前沒有符合條件的待繳案件</section>}
      </div>

      <section className="card full-width-card">
        <h2>取消案件 / 可恢復待繳</h2>
        <DataTable columns={cancelledColumns} rows={cancelledCases} rowKey={(row) => row.id} emptyText="目前沒有取消案件" />
      </section>
      {accountDetails ? <Modal title="銀行帳號資訊" onClose={() => setAccountDetailsId(null)}>
        <div className="bank-detail-content"><strong>{data.brokers.find(broker => broker.id === accountDetails.broker_id)?.name} · {accountBank(accountDetails)}</strong><span>{accountDetails.account_name}</span><code>{accountDetails.account_no}</code></div>
        <div className="form-actions"><button type="button" className="secondary-button" onClick={() => void copyAccount(accountDetails)}>複製帳號</button></div>
      </Modal> : null}
      {cancelTarget ? (
        <Modal title="取消繳費" onClose={() => setCancelTarget(null)}>
          <p>案件：{cancelTarget.case_no}｜{cancelTarget.employer_name}｜{cancelTarget.worker_name}</p>
          <label><span>取消原因</span><textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} /></label>
          <div className="form-actions"><button className="danger-button" onClick={confirmCancel}>確認取消</button></div>
        </Modal>
      ) : null}
    </div>
  );
}

