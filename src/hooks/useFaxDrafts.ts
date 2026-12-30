import { useEffect, useRef, useState } from 'react';
import { saveFaxPickupDraft } from '../api/repository';
import type { ArcCase, ArcData } from '../types';
import { faxDraftError, faxDraftForCase, hasFaxReceiptFields, type FaxDraft } from '../utils/faxDraft';

type SaveState = { status: 'pending' | 'saving' | 'saved' | 'error'; message?: string };

/** Keep numbering separate from row order; serialize saves so completion order is stable. */
export function useFaxDrafts(data: ArcData, defaultDate: string, reload: () => Promise<void>) {
  const [drafts, setDrafts] = useState<Record<string, FaxDraft>>({});
  const [saveStates, setSaveStates] = useState<Record<string, SaveState>>({});
  const draftRef = useRef(drafts);
  const latest = useRef({ data, defaultDate, reload });
  latest.current = { data, defaultDate, reload };
  const dirty = useRef(new Set<string>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const pending = useRef(new Map<string, Promise<boolean>>());
  const queue = useRef(Promise.resolve());
  const mounted = useRef(true);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  function draftFor(row: ArcCase): FaxDraft {
    return draftRef.current[row.id] ?? faxDraftForCase(row, latest.current.data.applicationItems, latest.current.defaultDate);
  }
  function state(id: string, value: SaveState) {
    if (mounted.current) setSaveStates((current) => ({ ...current, [id]: value }));
  }
  function publish() {
    if (mounted.current) setDrafts({ ...draftRef.current });
  }
  function refresh() {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => { refreshTimer.current = null; void latest.current.reload().catch(() => undefined); }, 800);
  }

  function save(caseId: string): Promise<boolean> {
    const timer = timers.current.get(caseId);
    if (timer) clearTimeout(timer);
    timers.current.delete(caseId);
    const running = pending.current.get(caseId);
    if (running) return running;
    if (!dirty.current.has(caseId)) return Promise.resolve(true);
    const task = queue.current.then(async () => {
      while (dirty.current.has(caseId)) {
        const snapshot = { ...draftRef.current[caseId] };
        const error = faxDraftError(snapshot);
        if (error) { state(caseId, { status: 'error', message: error }); return false; }
        dirty.current.delete(caseId);
        state(caseId, { status: 'saving' });
        try {
          const saved = await saveFaxPickupDraft(caseId, snapshot);
          const current = draftRef.current[caseId];
          // A late allocation must not revive an order after its identifying fields were cleared.
          if (current.receipt_order === snapshot.receipt_order && current.expected_pickup_date === snapshot.expected_pickup_date
            && current.receipt_no === snapshot.receipt_no && current.foreign_no_last5 === snapshot.foreign_no_last5) {
            draftRef.current[caseId] = { ...current, receipt_order: hasFaxReceiptFields(current) && saved.receipt_order ? String(saved.receipt_order).padStart(3, '0') : '' };
            publish();
          }
          refresh();
        } catch (error) {
          dirty.current.add(caseId);
          state(caseId, { status: 'error', message: error instanceof Error ? error.message : (error as { message?: string })?.message || '儲存失敗，請重試。' });
          return false;
        }
      }
      state(caseId, { status: 'saved' });
      return true;
    });
    pending.current.set(caseId, task);
    queue.current = task.then(() => undefined, () => undefined);
    void task.finally(() => pending.current.delete(caseId));
    return task;
  }

  function setDraft<K extends keyof FaxDraft>(caseId: string, key: K, value: FaxDraft[K]) {
    const row = latest.current.data.cases.find((item) => item.id === caseId);
    if (!row) return;
    const current = draftFor(row);
    if (current[key] === value) return;
    const next = { ...current, [key]: value };
    if (key === 'expected_pickup_date' || !hasFaxReceiptFields(next)) next.receipt_order = '';
    draftRef.current[caseId] = next;
    dirty.current.add(caseId);
    publish();
    state(caseId, { status: 'pending' });
    const timer = timers.current.get(caseId);
    if (timer) clearTimeout(timer);
    timers.current.set(caseId, setTimeout(() => { void save(caseId); }, 450));
  }

  async function flush(caseIds?: string[]): Promise<boolean> {
    const ids = caseIds ?? [...new Set([...dirty.current, ...pending.current.keys()])];
    const results = await Promise.all(ids.map(save));
    return results.every(Boolean);
  }

  function forget(caseId: string) {
    const timer = timers.current.get(caseId);
    if (timer) clearTimeout(timer);
    timers.current.delete(caseId);
    dirty.current.delete(caseId);
    delete draftRef.current[caseId];
    publish();
    if (mounted.current) setSaveStates((current) => { const next = { ...current }; delete next[caseId]; return next; });
  }

  useEffect(() => {
    // A receipt imported before payment gets a sequence only when it reaches this page.
    for (const row of data.cases) {
      if (!row.receipt_import || row.receipt_order || !['pending_pickup', 'not_received'].includes(row.status)
        || data.faxPickupItems.some(p => p.case_id === row.id && p.status === 'pending' && !p.deleted_at)
        || draftRef.current[row.id] || pending.current.has(row.id)) continue;
      const draft = faxDraftForCase(row, data.applicationItems, defaultDate);
      if (!hasFaxReceiptFields(draft)) continue;
      draftRef.current[row.id] = draft; dirty.current.add(row.id); publish(); void save(row.id);
    }
  }, [data.cases]);

  useEffect(() => {
    mounted.current = true;
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty.current.size && !pending.current.size) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      mounted.current = false;
      window.removeEventListener('beforeunload', beforeUnload);
      for (const timer of timers.current.values()) clearTimeout(timer);
      const needsRefresh = Boolean(refreshTimer.current);
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      if (dirty.current.size || pending.current.size || needsRefresh) void flush().then(() => latest.current.reload()).catch(() => undefined);
    };
  }, []);

  return { drafts, draftFor, setDraft, save, flush, forget, saveStates };
}

