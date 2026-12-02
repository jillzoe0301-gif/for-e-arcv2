import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  createStampBatch,
  createStampOrder,
  createStampOrders,
  deleteStampOrder,
  updateStampOrder
} from '../api/repository';
import { Modal } from '../components/Modal';
import { PageHeader } from '../components/PageHeader';
import { useToast } from '../context/ToastContext';
import type { ArcData, Profile, StampBatch, StampOrder } from '../types';
import { formatDate, parseDateLoose, todayTaipei } from '../utils/date';
import { formatMoney } from '../utils/number';
import { staffFullName } from '../utils/personNames';
import { rowMatchesKeyword } from '../utils/search';

const STAMP_TYPES = [
  '木頭章',
  '連續章（姓名章）',
  '藍色連續章',
  '特殊印章'
] as const;

const DEPARTMENTS = ['一部', '二部'] as const;

const SENDER_OPTIONS = [
  { name: '徐嘉陽', extension: '113' },
  { name: '蔡佩珊', extension: '117' },
  { name: '劉詩涵', extension: '175' },
  { name: '郭奕君', extension: '111' },
  { name: '胡晏婷', extension: '119' },
  { name: '林莞', extension: '114' },
  { name: '蘇若儀', extension: '184' }
] as const;

const ADMIN_DEPARTMENT_MAP: Record<string, string> = {
  '林莞': '二部',
  '郭奕君': '二部',
  '蔡佩珊': '二部',
  '徐嘉陽': '一部',
  '劉詩涵': '一部',
  '胡晏婷': '一部'
};

function profileAdminName(displayName?: string | null) {
  const text = staffFullName(displayName);
  return [...Object.keys(ADMIN_DEPARTMENT_MAP), '蘇若儀'].find((name) => text.includes(name)) ?? text;
}

function defaultDepartmentForAdmin(adminName: string) {
  return ADMIN_DEPARTMENT_MAP[staffFullName(adminName)] ?? '';
}

type Draft = {
  stamp_date: string;
  department: string;
  admin_name: string;
  employer_department: string;
  name_content: string;
  stamp_type: string;
  spec_note: string;
  quantity: string;
  unit_price: string;
};

function orderToDraft(order: StampOrder): Draft {
  return {
    stamp_date: order.stamp_date,
    department: order.department,
    admin_name: order.admin_name,
    employer_department: order.employer_department,
    name_content: order.name_content,
    stamp_type: order.stamp_type,
    spec_note: order.spec_note ?? '',
    quantity: String(order.quantity ?? 1),
    unit_price: String(order.unit_price ?? 0)
  };
}


function draftChanged(order: StampOrder, draft: Draft) {
  return (
    draft.stamp_date !== String(order.stamp_date ?? '') ||
    draft.department !== String(order.department ?? '') ||
    draft.admin_name !== String(order.admin_name ?? '') ||
    draft.employer_department.trim() !== String(order.employer_department ?? '').trim() ||
    draft.name_content.trim() !== String(order.name_content ?? '').trim() ||
    draft.stamp_type !== String(order.stamp_type ?? '') ||
    (draft.stamp_type === '木頭章' ? '' : draft.spec_note.trim()) !== (order.stamp_type === '木頭章' ? '' : String(order.spec_note ?? '').trim()) ||
    Number(draft.quantity || 0) !== Number(order.quantity ?? 0) ||
    Number(draft.unit_price || 0) !== Number(order.unit_price ?? 0)
  );
}

function addDays(dateText: string, days: number) {
  const [year, month, day] = dateText.split('-').map(Number);
  const date = new Date(year, month - 1, day, 12, 0, 0);
  date.setDate(date.getDate() + days);
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function lineDate(dateText: string) {
  if (!dateText) return '';
  const [year, month, day] = dateText.split('-').map(Number);
  const date = new Date(year, month - 1, day, 12, 0, 0);
  const weekday = ['日', '一', '二', '三', '四', '五', '六'][date.getDay()];
  return `${month}/${day}(${weekday})`;
}

function stampPreset(type: string) {
  if (type === '木頭章') return { spec: '', price: 40 };
  if (type === '連續章（姓名章）') return { spec: '長 1.2 × 寬 0.8', price: 0 };
  if (type === '藍色連續章') return { spec: '不加框｜長 3 × 寬 1', price: 140 };
  return { spec: '', price: 0 };
}

function orderAmount(order: Pick<StampOrder, 'quantity' | 'unit_price'>) {
  return Number(order.quantity ?? 0) * Number(order.unit_price ?? 0);
}

function makeLineMessage(params: {
  senderName: string;
  senderExtension: string;
  requiredDate: string;
  orders: StampOrder[];
}) {
  const woodOrders = params.orders.filter((order) => order.stamp_type === '木頭章');
  const specialOrders = params.orders.filter((order) => order.stamp_type !== '木頭章');
  const woodDept1Amount = woodOrders
    .filter((order) => order.department === '一部')
    .reduce((sum, order) => sum + orderAmount(order), 0);
  const woodDept2Amount = woodOrders
    .filter((order) => order.department === '二部')
    .reduce((sum, order) => sum + orderAmount(order), 0);

  const specialDept1Orders = specialOrders.filter((order) => order.department === '一部');
  const specialDept2Orders = specialOrders.filter((order) => order.department === '二部');
  const specialDept1Amount = specialDept1Orders.reduce((sum, order) => sum + orderAmount(order), 0);
  const specialDept2Amount = specialDept2Orders.reduce((sum, order) => sum + orderAmount(order), 0);
  const unassignedSpecialOrders = specialOrders.filter((order) => order.department !== '一部' && order.department !== '二部');
  const unassignedSpecialAmount = unassignedSpecialOrders.reduce((sum, order) => sum + orderAmount(order), 0);
  const receiptCount =
    (woodDept1Amount > 0 ? 1 : 0) +
    (woodDept2Amount > 0 ? 1 : 0) +
    (specialDept1Amount > 0 ? 1 : 0) +
    (specialDept2Amount > 0 ? 1 : 0) +
    (unassignedSpecialAmount > 0 ? 1 : 0);
  const receiptLines: string[] = [`收據請協助開立：(${receiptCount}張)`];
  const woodReceiptParts: string[] = [];
  if (woodDept1Amount > 0) woodReceiptParts.push(`一張(一部)$${formatMoney(woodDept1Amount)}`);
  if (woodDept2Amount > 0) woodReceiptParts.push(`一張(二部)$${formatMoney(woodDept2Amount)}`);
  if (woodReceiptParts.length) receiptLines.push(woodReceiptParts.join('、'));

  const specialGroups = [
    { label: '一部', amount: specialDept1Amount, orders: specialDept1Orders },
    { label: '二部', amount: specialDept2Amount, orders: specialDept2Orders },
    { label: '未指定部門', amount: unassignedSpecialAmount, orders: unassignedSpecialOrders }
  ].filter((group) => group.amount > 0);

  if (specialGroups.length) {
    receiptLines.push(`其他印章請開立(${specialGroups.length}張收據)：`);
    specialGroups.forEach((group) => {
      receiptLines.push(`一張(${group.label}－其他印章)$${formatMoney(group.amount)}`);
    });
  }

  const orderLines = params.orders
    .map((order) => {
      const name = order.name_content.trim();
      if (!name) return '';
      if (order.stamp_type === '木頭章') return name;
      const spec = String(order.spec_note ?? '').trim();
      return [name, order.stamp_type, spec].filter(Boolean).join('｜');
    })
    .filter(Boolean);

  const intro = params.senderExtension.trim()
    ? `您好，我是分機 ${params.senderExtension.trim()} ${params.senderName.trim()}`
    : `您好，我是 ${params.senderName.trim()}`;
  return [
    intro,
    '麻煩您協助刻章，謝謝您。',
    `請幫忙${lineDate(params.requiredDate)}下午4點以前，方便時協助送來即可。`,
    ...receiptLines,
    '工人姓名如下：',
    ...orderLines
  ].join('\n');
}

function receiptHtml(rows: StampOrder[]) {
  const count = rows.reduce((sum, row) => sum + Number(row.quantity ?? 0), 0);
  const amount = rows.reduce((sum, row) => sum + orderAmount(row), 0);
  const stampDates = Array.from(new Set(rows.map((row) => row.stamp_date).filter(Boolean))).sort();
  const stampDateText = stampDates.length === 1 ? stampDates[0] : stampDates.join('、');
  const adminNames = Array.from(new Set(rows.map((row) => row.admin_name?.trim() || '未指定').filter(Boolean)));

  const adminSections = adminNames.map((adminName) => {
    const adminRows = rows.filter((row) => (row.admin_name?.trim() || '未指定') === adminName);
    const departments = Array.from(new Set(adminRows.map((row) => row.department?.trim()).filter(Boolean)));
    const departmentText = departments.length ? departments.join('、') : '未指定部門';
    const adminAmount = adminRows.reduce((sum, row) => sum + orderAmount(row), 0);
    const detailRows = adminRows.map((row, index) => `
      <tr>
        <td>${index + 1}</td>
        <td>${escapeHtml(row.employer_department)}</td>
        <td>${escapeHtml(row.name_content)}</td>
        <td>${escapeHtml(row.stamp_type)}</td>
        <td>${row.stamp_type === '木頭章' ? '' : escapeHtml(row.spec_note ?? '')}</td>
        <td>$${formatMoney(orderAmount(row))}</td>
      </tr>`).join('');

    return `
      <section class="admin-section">
        <div class="admin-heading">
          <strong>${escapeHtml(departmentText)}｜${escapeHtml(adminName)}</strong>
          <span>共 ${adminRows.length} 筆｜金額 $${formatMoney(adminAmount)}</span>
        </div>
        <table>
          <thead><tr><th>#</th><th>雇主 / 部門</th><th>姓名 / 內容</th><th>印章種類</th><th>規格 / 備註</th><th>金額</th></tr></thead>
          <tbody>${detailRows}</tbody>
        </table>
        <div class="admin-sign">${escapeHtml(adminName)} 簽收：______________________　簽收日期：________________</div>
      </section>`;
  }).join('');

  return `<!doctype html><html><head><meta charset="utf-8"><title>印章送刻簽收單</title><style>
    @page { size:A4 portrait; margin:0.5cm; }
    * { box-sizing:border-box; }
    body { font-family: Arial, "Microsoft JhengHei", sans-serif; color:#1f2d3d; margin:0; }
    .page { width:100%; }
    h1 { text-align:center; font-size:20px; margin:2px 0 8px; }
    .meta { display:flex; justify-content:space-between; gap:12px; margin-bottom:10px; font-size:12px; border-bottom:1px solid #aab2bd; padding-bottom:7px; }
    .meta-left,.meta-right { white-space:nowrap; }
    .admin-section { break-inside:avoid; page-break-inside:avoid; margin:0 0 12px; }
    .admin-heading { display:flex; justify-content:space-between; align-items:center; gap:12px; background:#e9f1df; border:1px solid #7d8793; border-bottom:0; padding:6px 8px; font-size:12px; }
    .admin-heading strong { font-size:13px; }
    .admin-heading span { color:#596579; font-weight:600; white-space:nowrap; }
    table { width:100%; border-collapse:collapse; table-layout:fixed; font-size:10.5px; }
    th,td { border:1px solid #7d8793; padding:4px 4px; vertical-align:middle; word-break:break-word; }
    th { background:#f3f6ef; font-weight:800; }
    th:nth-child(1),td:nth-child(1){width:5%}
    th:nth-child(2),td:nth-child(2){width:21%}
    th:nth-child(3),td:nth-child(3){width:24%}
    th:nth-child(4),td:nth-child(4){width:15%}
    th:nth-child(5),td:nth-child(5){width:25%}
    th:nth-child(6),td:nth-child(6){width:10%; text-align:right}
    .admin-sign { border:1px solid #7d8793; border-top:0; padding:8px 7px; font-size:12px; font-weight:700; text-align:right; background:#fafbf8; }
    .summary { font-size:10.5px; color:#667085; margin-top:4px; }
  </style></head><body><section class="page">
    <h1>印章送刻簽收單</h1>
    <div class="meta">
      <div class="meta-left"><strong>送刻日期：</strong>${escapeHtml(stampDateText || '—')}</div>
      <div class="meta-right"><strong>總筆數：</strong>${rows.length}　<strong>總金額：</strong>$${formatMoney(amount)}</div>
    </div>
    ${adminSections}
    <div class="summary">同一份簽收單依行政分區簽收；列印換頁時不拆分同一行政區塊。</div>
  </section><script>setTimeout(()=>window.print(),250)<\/script></body></html>`;
}

function claimSpecialItemName(order: StampOrder) {
  return [
    order.employer_department?.trim(),
    order.name_content?.trim(),
    order.stamp_type?.trim(),
    order.spec_note?.trim()
  ].filter(Boolean).join('｜');
}

function claimGroupLabel(department: string, kind: 'wood' | 'special') {
  return `${department}｜${kind === 'wood' ? '一般木頭章' : '特殊印章'}`;
}

function claimFormHtml(params: { rows: StampOrder[]; requester: string; requestDate: string }) {
  const departmentOrder = ['一部', '二部'];
  const departments = Array.from(new Set(params.rows.map((row) => row.department?.trim() || '未指定')))
    .sort((a, b) => {
      const ai = departmentOrder.indexOf(a);
      const bi = departmentOrder.indexOf(b);
      if (ai >= 0 || bi >= 0) return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
      return a.localeCompare(b, 'zh-Hant');
    });

  const groups = departments.flatMap((department) => {
    const deptRows = params.rows.filter((row) => (row.department?.trim() || '未指定') === department);
    const woodRows = deptRows.filter((row) => row.stamp_type === '木頭章');
    const specialRows = deptRows.filter((row) => row.stamp_type !== '木頭章');
    const output: Array<{ department: string; kind: 'wood' | 'special'; rows: StampOrder[] }> = [];
    if (woodRows.length) output.push({ department, kind: 'wood', rows: woodRows });
    if (specialRows.length) output.push({ department, kind: 'special', rows: specialRows });
    return output;
  });

  const pages = groups.map(({ department, kind, rows }) => {
    const quantity = rows.reduce((sum, row) => sum + Math.max(1, Number(row.quantity ?? 1)), 0);
    const total = rows.reduce((sum, row) => sum + orderAmount(row), 0);
    const requestDate = formatDate(params.requestDate || rows[0]?.stamp_date || todayTaipei());
    const unitPrices = Array.from(new Set(rows.map((row) => Number(row.unit_price ?? 0))));
    const unitPriceText = unitPrices.length === 1 ? formatMoney(unitPrices[0]) : '詳附件';
    const itemText = kind === 'wood' ? '工人開戶印章一批詳附件明細' : '特殊印章一批詳附件明細';

    const detailLines = Array.from({ length: 6 }, (_, index) => {
      if (index === 0) {
        return `<tr>
          <td class="claim-seq">1</td>
          <td class="claim-item">${escapeHtml(itemText)}</td>
          <td class="claim-num">${quantity}</td>
          <td class="claim-money">${escapeHtml(unitPriceText)}</td>
          <td class="claim-money">${formatMoney(total)}</td>
        </tr>`;
      }
      return `<tr><td class="claim-seq">${index + 1}</td><td></td><td></td><td></td><td></td></tr>`;
    }).join('');

    const checked = (label: string) => {
      if (label === '營運一') return department === '一部' ? '☑' : '□';
      if (label === '營運二') return department === '二部' ? '☑' : '□';
      return '□';
    };

    const detailRows = rows.map((row, index) => `<tr>
      <td class="d-seq">${index + 1}</td>
      <td>${escapeHtml(row.admin_name || '')}</td>
      <td>${escapeHtml(row.employer_department || '')}</td>
      <td>${escapeHtml(row.name_content || '')}</td>
      <td>${escapeHtml(row.stamp_type || '')}</td>
      <td>${row.stamp_type === '木頭章' ? '' : escapeHtml(row.spec_note || '')}</td>
      <td class="d-num">${Math.max(1, Number(row.quantity ?? 1))}</td>
      <td class="d-money">$${formatMoney(Number(row.unit_price ?? 0))}</td>
      <td class="d-money">$${formatMoney(orderAmount(row))}</td>
    </tr>`).join('');

    return `<section class="a4-page">
      <section class="claim-half">
        <div class="claim-header-wrap"><img class="claim-header" src="/claim-header.jpg" alt="灃禾集團" /></div>
        <div class="claim-title">請 款 單</div>

        <div class="claim-dept-date">
          <div class="dept-label">請款<br>部門:</div>
          <div class="dept-options">
            <div>□總經理室　□數位行銷　□財務稽核　□業務處　□營運處　□協會</div>
            <div>□營管處　□營運處　${checked('營運一')}營運一　${checked('營運二')}營運二　□美·時光　□好·時光診所　□管顧　□人才</div>
          </div>
          <div class="date-box">日期：<span>${escapeHtml(requestDate)}</span></div>
        </div>

        <table class="claim-table">
          <thead>
            <tr><th class="claim-seq">序號</th><th>品 名 / 規 格</th><th class="claim-num">數量</th><th class="claim-money">單價</th><th class="claim-money">金額</th></tr>
          </thead>
          <tbody>${detailLines}</tbody>
          <tfoot><tr><td colspan="2" class="payee">領款人簽章</td><td colspan="2" class="total-label">總計</td><td class="claim-money total">${formatMoney(total)}</td></tr></tfoot>
        </table>
        <div class="sign-row"><span>總經理室：</span><span>單位主管：</span><span>請款人：${escapeHtml(params.requester || '')}</span></div>
        <div class="form-code">FW-QR-M043&nbsp;&nbsp;A/1</div>
      </section>

      <section class="detail-half">
        <div class="detail-title">附件明細</div>
        <div class="detail-meta">
          <span>送刻日期：${escapeHtml(formatDate(rows[0]?.stamp_date || params.requestDate || todayTaipei()))}</span>
          <span>${escapeHtml(department)}｜${kind === 'wood' ? '木頭章' : '特殊印章'}</span>
          <span>總金額：$${formatMoney(total)}</span>
        </div>
        <table class="detail-table">
          <thead><tr><th>#</th><th>行政</th><th>雇主</th><th>工人 / 內容</th><th>項目</th><th>規格</th><th>數量</th><th>單價</th><th>金額</th></tr></thead>
          <tbody>${detailRows}</tbody>
        </table>
      </section>
    </section>`;
  }).join('');

  return `<!doctype html><html><head><meta charset="utf-8"><title>印章請款單</title><style>
    @page { size:A4 portrait; margin:0; }
    * { box-sizing:border-box; }
    body { margin:0; font-family:"Microsoft JhengHei", Arial, sans-serif; color:#000; background:#fff; }
    .a4-page { position:relative; width:21cm; height:29.7cm; page-break-after:always; overflow:hidden; background:#fff; }
    .a4-page:last-child { page-break-after:auto; }
    .a4-page::before { content:""; position:absolute; left:0; right:0; top:14.85cm; border-top:1px dashed #777; z-index:20; }
    .a4-page::after { content:"A5 裁切線"; position:absolute; right:0.18cm; top:14.85cm; transform:translateY(-50%); background:#fff; padding:0 2px; font-size:6.5pt; color:#777; z-index:21; }

    .claim-half { position:absolute; left:0; top:0; width:21cm; height:14.85cm; padding:0.22cm 0.75cm 0.25cm; overflow:hidden; }
    .claim-header-wrap { width:100%; margin:0 0 0.08cm; overflow:hidden; }
    .claim-header { display:block; width:100%; height:auto; max-height:2.35cm; object-fit:contain; }
.claim-title { text-align:center; font-weight:900; font-size:17.5pt; letter-spacing:7px; line-height:1.05; margin:0.08cm 0 0.1cm; }

    .claim-dept-date { display:grid; grid-template-columns:1.3cm 1fr 3.55cm; min-height:1.45cm; border-bottom:2px solid #111; align-items:stretch; }
    .dept-label { font-size:11.5pt; font-weight:900; line-height:1.15; display:flex; align-items:center; padding-left:0.04cm; }
    .dept-options { font-size:9.5pt; font-weight:700; line-height:1.55; padding:0.08cm 0.08cm; overflow:hidden; white-space:nowrap; }
    .date-box { font-size:12pt; font-weight:900; display:flex; justify-content:center; align-items:center; white-space:nowrap; }
    .date-box span { margin-left:0.12cm; font-size:10.5pt; }

    .claim-table { width:100%; border-collapse:collapse; table-layout:fixed; font-size:11.5pt; }
    .claim-table th, .claim-table td { border:1.35px solid #111; padding:0.04cm 0.08cm; height:0.73cm; vertical-align:middle; }
    .claim-table th { text-align:center; font-size:12.5pt; font-weight:900; }
    .claim-seq { width:1.3cm; text-align:right; font-weight:800; }
    .claim-table th.claim-seq { text-align:center; }
    .claim-item { text-align:left; font-weight:700; }
    .claim-num { width:2.4cm; text-align:center; }
    .claim-money { width:2.25cm; text-align:center; white-space:nowrap; }
    .total-label { text-align:center; font-size:12pt; font-weight:900; }
    .total { font-weight:900; }
.form-code { text-align:right; font-size:9.5pt; margin-top:0.08cm; padding-right:1.1cm; }

    .detail-half { position:absolute; left:0; top:14.85cm; width:21cm; height:14.85cm; padding:0.55cm 0.75cm 0.45cm; overflow:hidden; }
    .detail-title { text-align:center; font-weight:900; font-size:15pt; margin-bottom:0.12cm; }
    .detail-meta { display:flex; justify-content:space-between; gap:0.25cm; font-size:9.5pt; font-weight:700; margin-bottom:0.12cm; }
    .detail-table { width:100%; border-collapse:collapse; table-layout:fixed; font-size:8.6pt; }
    .detail-table th,.detail-table td { border:1px solid #333; padding:0.06cm 0.06cm; vertical-align:middle; word-break:break-word; }
    .detail-table th { background:#f3f3f3; font-weight:900; text-align:center; }
    .detail-table th:nth-child(1),.detail-table td:nth-child(1){width:4%}
    .detail-table th:nth-child(2),.detail-table td:nth-child(2){width:9%}
    .detail-table th:nth-child(3),.detail-table td:nth-child(3){width:15%}
    .detail-table th:nth-child(4),.detail-table td:nth-child(4){width:18%}
    .detail-table th:nth-child(5),.detail-table td:nth-child(5){width:14%}
    .detail-table th:nth-child(6),.detail-table td:nth-child(6){width:18%}
    .detail-table th:nth-child(7),.detail-table td:nth-child(7){width:6%}
    .detail-table th:nth-child(8),.detail-table td:nth-child(8){width:8%}
    .detail-table th:nth-child(9),.detail-table td:nth-child(9){width:8%}
    .d-seq,.d-num { text-align:center; }
    .d-money { text-align:right; white-space:nowrap; }
    @media print { body { print-color-adjust:exact; -webkit-print-color-adjust:exact; } }

    .payee { position:relative; text-align:left !important; padding-left:0.18cm !important; padding-right:0.18cm !important; font-size:12pt; font-weight:900; vertical-align:middle; }
    .payee::after { content:""; position:absolute; top:-1px; bottom:-1px; left:39%; border-left:1.2px solid #111; }
    .sign-row { display:grid; grid-template-columns:1fr 1fr 1fr; width:100%; font-size:12.5pt; font-weight:900; margin-top:0.08cm; padding:0 0.02cm; }
    .sign-row > span { min-height:0.68cm; display:flex; align-items:center; justify-content:flex-start; white-space:nowrap; }
    .sign-row > span:nth-child(2) { justify-content:center; }
    .sign-row > span:nth-child(3) { justify-content:flex-start; }
</style></head><body>${pages}<script>setTimeout(()=>window.print(),250)<\/script></body></html>`;
}

function escapeHtml(value: string) {
  return String(value ?? '').replace(/[&<>'"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[char] ?? char));
}

export function StampOrderPage({ data, profile, reload }: { data: ArcData; profile: Profile | null; reload: () => Promise<void> }) {
  const { pushToast } = useToast();
  const [tab, setTab] = useState<'pending' | 'history'>('pending');
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const loginAdminName = profileAdminName(profile?.display_name);
  const loginDepartment = defaultDepartmentForAdmin(loginAdminName);
  const initialSender = SENDER_OPTIONS.find((item) => profile?.display_name?.includes(item.name));
  const [senderName, setSenderName] = useState(initialSender?.name ?? '');
  const [senderExtension, setSenderExtension] = useState(initialSender?.extension ?? '');
  const [requiredDate, setRequiredDate] = useState(addDays(todayTaipei(), 1));
  const [pasteText, setPasteText] = useState('');
  const [importingPaste, setImportingPaste] = useState(false);
  const [expandedBatchIds, setExpandedBatchIds] = useState<Set<string>>(new Set());
  const [savingId, setSavingId] = useState<string | null>(null);
  const [creatingBatch, setCreatingBatch] = useState(false);
  const [linePreview, setLinePreview] = useState<string | null>(null);
  const [singleEmployer, setSingleEmployer] = useState('');
  const [singleWorker, setSingleWorker] = useState('');
  const [addingSingle, setAddingSingle] = useState(false);
  const [entryMode, setEntryMode] = useState<'single' | 'paste'>('single');
  const [singleType, setSingleType] = useState<string>('木頭章');
  const [singleQuantity, setSingleQuantity] = useState('1');
  const [keyword, setKeyword] = useState('');
  const [expandedOrderIds, setExpandedOrderIds] = useState<Set<string>>(new Set());
  const [actionBusy, setActionBusy] = useState(false);
  const actionLock = useRef(false);

  async function runAction(action: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true;
    setActionBusy(true);
    try { await action(); } finally { actionLock.current = false; setActionBusy(false); }
  }
  function expandOrder(id: string) { setExpandedOrderIds((current) => new Set([...current, id])); }


  const pendingOrders = useMemo(() => data.stampOrders
    .filter((order) => !order.deleted_at && order.status === 'pending')
    .sort((a, b) => `${b.stamp_date}${b.created_at ?? ''}`.localeCompare(`${a.stamp_date}${a.created_at ?? ''}`)), [data.stampOrders]);

  const sentBatches = useMemo(() => data.stampBatches
    .filter((batch) => !batch.deleted_at)
    .sort((a, b) => `${b.sent_date}${b.batch_no}`.localeCompare(`${a.sent_date}${a.batch_no}`)), [data.stampBatches]);

  useEffect(() => {
    setDrafts((current) => {
      const next: Record<string, Draft> = {};
      data.stampOrders.filter((order) => !order.deleted_at).forEach((order) => {
        const currentDraft = current[order.id];
        // 如果畫面上有尚未儲存的修改，資料重新載入時保留使用者正在編輯的值。
        next[order.id] = currentDraft && draftChanged(order, currentDraft) ? currentDraft : orderToDraft(order);
      });
      return next;
    });
  }, [data.stampOrders]);

  const adminOptions = useMemo(() => data.people.filter((person) => person.is_enabled && person.show_as_admin), [data.people]);

  const effectivePendingOrders = useMemo(() => pendingOrders.map((order) => {
    const draft = drafts[order.id];
    if (!draft) return order;
    return {
      ...order,
      stamp_date: draft.stamp_date,
      department: draft.department,
      admin_name: draft.admin_name,
      employer_department: draft.employer_department,
      name_content: draft.name_content,
      stamp_type: draft.stamp_type,
      spec_note: draft.spec_note,
      quantity: Number(draft.quantity || 0),
      unit_price: Number(draft.unit_price || 0)
    } as StampOrder;
  }), [drafts, pendingOrders]);

  const pendingStats = useMemo(() => {
    const calc = (department: string) => {
      const rows = effectivePendingOrders.filter((order) => order.department === department);
      return {
        count: rows.reduce((sum, row) => sum + Number(row.quantity ?? 0), 0),
        amount: rows.reduce((sum, row) => sum + orderAmount(row), 0)
      };
    };
    const one = calc('一部');
    const two = calc('二部');
    const unassignedRows = effectivePendingOrders.filter((order) => !DEPARTMENTS.includes(order.department as typeof DEPARTMENTS[number]));
    const unassigned = { count: unassignedRows.reduce((sum, row) => sum + Number(row.quantity ?? 0), 0), amount: unassignedRows.reduce((sum, row) => sum + orderAmount(row), 0) };
    return { one, two, unassigned, totalCount: one.count + two.count + unassigned.count, totalAmount: one.amount + two.amount + unassigned.amount };
  }, [effectivePendingOrders]);

  const visibleIds = useMemo(() => new Set(effectivePendingOrders.filter((order) => rowMatchesKeyword(keyword, [order.employer_department, order.name_content, order.admin_name, order.department])).map((order) => order.id)), [effectivePendingOrders, keyword]);
  const visiblePendingOrders = pendingOrders.filter((order) => visibleIds.has(order.id));
  const allVisibleSelected = visiblePendingOrders.length > 0 && visiblePendingOrders.every((order) => selectedIds.has(order.id));
  const workingOrders = useMemo(() => effectivePendingOrders.filter((order) => selectedIds.has(order.id) && visibleIds.has(order.id)), [effectivePendingOrders, selectedIds, visibleIds]);
  const selectedStats = { count: workingOrders.reduce((sum, row) => sum + row.quantity, 0), amount: workingOrders.reduce((sum, row) => sum + orderAmount(row), 0) };
  const selectedDirtyCount = pendingOrders.filter((order) => selectedIds.has(order.id) && visibleIds.has(order.id) && draftChanged(order, drafts[order.id] ?? orderToDraft(order))).length;
  const lineMessage = useMemo(() => makeLineMessage({ senderName, senderExtension, requiredDate, orders: workingOrders }), [requiredDate, senderExtension, senderName, workingOrders]);

  function patchDraft(id: string, patch: Partial<Draft>) {
    setDrafts((current) => ({ ...current, [id]: { ...(current[id] ?? orderToDraft(data.stampOrders.find((order) => order.id === id)!)), ...patch } }));
  }

  function changeSender(value: string) {
    const selected = SENDER_OPTIONS.find((item) => item.name === value);
    setSenderName(selected?.name ?? '');
    setSenderExtension(selected?.extension ?? '');
  }

  function parsePasteRows(text: string) {
    const lines = text.replace(/\r/g, '').split('\n').map((line) => line.trimEnd()).filter((line) => line.trim());
    if (!lines.length) return [];

    const rows = lines.map((line) => {
      let cells = line.split('\t');
      if (cells.length === 1) cells = line.split(/[,，|]/);
      if (cells.length === 1) cells = line.trim().split(/\s{2,}/);
      if (cells.length === 1) {
        const parts = line.trim().split(/\s+/);
        if (parts.length === 2) cells = parts;
      }
      return cells.map((cell) => cell.trim());
    });
    const normalizedHeader = (value: string) => value.replace(/\s+/g, '').replace(/[／/]/g, '/').toLowerCase();
    const headerAliases: Record<string, keyof Draft> = {
      '送刻日期': 'stamp_date',
      '日期': 'stamp_date',
      '部門': 'department',
      '行政': 'admin_name',
      '雇主': 'employer_department',
      '雇主/部門': 'employer_department',
      '雇主部門': 'employer_department',
      '工人': 'name_content',
      '姓名': 'name_content',
      '內容': 'name_content',
      '姓名/內容': 'name_content',
      '工人姓名/內容': 'name_content',
      '工人姓名': 'name_content',
      '印章種類': 'stamp_type',
      '種類': 'stamp_type',
      '規格/備註': 'spec_note',
      '規格': 'spec_note',
      '備註': 'spec_note',
      '數量': 'quantity',
      '單價': 'unit_price',
      '金額': 'unit_price'
    };

    const headerKeys = rows[0].map((cell) => headerAliases[normalizedHeader(cell)] ?? null);
    const hasHeader = headerKeys.some(Boolean);
    const dataRows = hasHeader ? rows.slice(1) : rows;

    return dataRows.map((cells, index) => {
      const base = {
        lineNo: index + 1,
        stamp_date: todayTaipei(),
        department: loginDepartment,
        admin_name: loginAdminName,
        employer_department: '',
        name_content: '',
        stamp_type: '木頭章',
        spec_note: '',
        quantity: 1,
        unit_price: 40
      };

      if (hasHeader) {
        const row: Record<string, unknown> = { ...base };
        cells.forEach((cell, cellIndex) => {
          const key = headerKeys[cellIndex];
          if (!key) return;
          if (key === 'stamp_date') {
            row[key] = cell ? (parseDateLoose(cell) ?? todayTaipei()) : base.stamp_date;
          } else if (key === 'quantity') {
            const parsed = Number(cell.replace(/,/g, ''));
            row[key] = Number.isInteger(parsed) && parsed > 0 ? parsed : base.quantity;
          } else if (key === 'unit_price') {
            const parsed = Number(cell.replace(/[$,]/g, ''));
            row[key] = Number.isFinite(parsed) && parsed >= 0 ? parsed : base.unit_price;
          } else if (key === 'stamp_type') {
            row[key] = cell || base.stamp_type;
            if (cell) {
              const preset = stampPreset(cell);
              if (!cells.some((_, i) => headerKeys[i] === 'spec_note')) row.spec_note = preset.spec;
              if (!cells.some((_, i) => headerKeys[i] === 'unit_price')) row.unit_price = cell === '木頭章' ? 40 : preset.price;
            }
          } else {
            row[key] = cell;
          }
        });
        const admin = String(row.admin_name ?? '');
        if (!String(row.department ?? '').trim()) row.department = defaultDepartmentForAdmin(admin) || loginDepartment;
        return row as typeof base;
      }

      // 無標題時依欄數判斷，不把一般文字誤當成日期/部門。
      // 1欄：姓名/內容
      // 2欄：雇主｜姓名/內容
      // 3欄：行政｜雇主｜姓名/內容
      // 4欄：部門｜行政｜雇主｜姓名/內容
      // 5欄以上：送刻日期｜部門｜行政｜雇主｜姓名/內容｜印章種類｜規格/備註｜數量｜單價
      if (cells.length === 1) {
        return { ...base, name_content: cells[0] ?? '' };
      }
      if (cells.length === 2) {
        return { ...base, employer_department: cells[0] ?? '', name_content: cells[1] ?? '' };
      }
      if (cells.length === 3) {
        const [adminName = '', employer = '', worker = ''] = cells;
        const resolvedAdmin = adminName || loginAdminName;
        return {
          ...base,
          admin_name: resolvedAdmin,
          department: defaultDepartmentForAdmin(resolvedAdmin) || loginDepartment,
          employer_department: employer,
          name_content: worker
        };
      }
      if (cells.length === 4) {
        const [department = '', adminName = '', employer = '', worker = ''] = cells;
        const resolvedAdmin = adminName || loginAdminName;
        const validDepartment = department === '一部' || department === '二部' ? department : '';
        return {
          ...base,
          department: validDepartment || defaultDepartmentForAdmin(resolvedAdmin) || loginDepartment,
          admin_name: resolvedAdmin,
          employer_department: employer,
          name_content: worker
        };
      }

      const [rawDate = '', department = '', adminName = '', employer = '', worker = '', rawType = '', rawSpec = '', rawQuantity = '', rawPrice = ''] = cells;
      const resolvedAdmin = adminName || loginAdminName;
      const validDepartment = department === '一部' || department === '二部' ? department : '';
      const resolvedDepartment = validDepartment || defaultDepartmentForAdmin(resolvedAdmin) || loginDepartment;
      const date = rawDate ? (parseDateLoose(rawDate) ?? todayTaipei()) : todayTaipei();
      const stampType = rawType || '木頭章';
      const preset = stampPreset(stampType);
      const quantityNumber = rawQuantity ? Number(rawQuantity.replace(/,/g, '')) : 1;
      const priceNumber = rawPrice ? Number(rawPrice.replace(/[$,]/g, '')) : (stampType === '木頭章' ? 40 : preset.price);
      return {
        lineNo: index + 1,
        stamp_date: date,
        department: resolvedDepartment,
        admin_name: resolvedAdmin,
        employer_department: employer,
        name_content: worker,
        stamp_type: stampType,
        spec_note: rawSpec || preset.spec,
        quantity: Number.isInteger(quantityNumber) && quantityNumber > 0 ? quantityNumber : 1,
        unit_price: Number.isFinite(priceNumber) && priceNumber >= 0 ? priceNumber : 40
      };
    });
  }

  async function importPasteRows() {
    const parsed = parsePasteRows(pasteText);
    if (!parsed.length) {
      pushToast({ type: 'warning', title: '請先貼上要新增的印章資料。' });
      return;
    }
    setImportingPaste(true);
    try {
      await createStampOrders(parsed.map(({ lineNo: _lineNo, ...row }) => row), profile);
      setPasteText('');
      setKeyword('');
      await reload();
      pushToast({ type: 'success', title: `已批次新增 ${parsed.length} 筆印章資料` });
    } catch (err) {
      pushToast({ type: 'error', title: '批次新增失敗', message: err instanceof Error ? err.message : '批次新增失敗，請檢查貼上資料內容。' });
    } finally {
      setImportingPaste(false);
    }
  }

  async function addSingleQuick() {
    const employer = singleEmployer.trim();
    const worker = singleWorker.trim();
    if (!employer || !worker) {
      pushToast({ type: 'warning', title: '請輸入雇主與工人姓名 / 內容。' });
      return;
    }
    const quantity = Number(singleQuantity);
    if (!Number.isInteger(quantity) || quantity <= 0) { pushToast({ type: 'warning', title: '數量請輸入正整數。' }); return; }
    const preset = stampPreset(singleType);
    setAddingSingle(true);
    try {
      const created = await createStampOrder({
        stamp_date: todayTaipei(),
        department: loginDepartment,
        admin_name: loginAdminName,
        employer_department: employer,
        name_content: worker,
        stamp_type: singleType,
        spec_note: preset.spec,
        quantity,
        unit_price: preset.price
      }, profile);
      setSingleEmployer('');
      setSingleWorker('');
      setKeyword('');
      if (!loginDepartment || preset.price === 0) expandOrder(created.id);
      await reload();
      pushToast({ type: 'success', title: `已新增 ${quantity} 顆印章資料` });
    } catch (err) {
      pushToast({ type: 'error', title: '新增失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    } finally {
      setAddingSingle(false);
    }
  }

  async function addRow() {
    try {
      const created = await createStampOrder({
        stamp_date: todayTaipei(),
        department: loginDepartment,
        admin_name: loginAdminName,
        employer_department: '',
        name_content: '',
        stamp_type: '木頭章',
        spec_note: '',
        quantity: 1,
        unit_price: 40
      }, profile);
      setKeyword('');
      expandOrder(created.id);
      await reload();
      pushToast({ type: 'success', title: '已新增印章送刻資料' });
    } catch (err) {
      pushToast({ type: 'error', title: '新增失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    }
  }

  async function saveRow(order: StampOrder) {
    const draft = drafts[order.id];
    if (!draft) return;
    const quantity = Number(draft.quantity);
    const unitPrice = Number(draft.unit_price);
    if (!draft.stamp_date || !draft.department || !draft.admin_name || !draft.employer_department.trim() || !draft.name_content.trim()) {
      pushToast({ type: 'warning', title: '送刻日期、部門、行政、雇主、工人姓名 / 內容為必填。' });
      return;
    }
    if (!Number.isInteger(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0) {
      pushToast({ type: 'warning', title: '數量或單價格式不正確。' });
      return;
    }
    setSavingId(order.id);
    try {
      await updateStampOrder(order.id, {
        stamp_date: draft.stamp_date,
        department: draft.department,
        admin_name: draft.admin_name,
        employer_department: draft.employer_department.trim(),
        name_content: draft.name_content.trim(),
        stamp_type: draft.stamp_type,
        spec_note: draft.stamp_type === '木頭章' ? null : (draft.spec_note.trim() || null),
        quantity,
        unit_price: unitPrice
      }, profile);
      await reload();
      pushToast({ type: 'success', title: '印章資料已儲存' });
    } catch (err) {
      pushToast({ type: 'error', title: '儲存失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    } finally {
      setSavingId(null);
    }
  }

  async function saveSentBatchChanges(rows: StampOrder[]) {
    const dirtyRows = rows.filter((row) => draftChanged(row, drafts[row.id] ?? orderToDraft(row)));
    if (!dirtyRows.length) {
      pushToast({ type: 'info', title: '目前沒有尚未儲存的修改。' });
      return;
    }
    setSavingId('__batch__');
    try {
      for (const row of dirtyRows) {
        const draft = drafts[row.id] ?? orderToDraft(row);
        const quantity = Number(draft.quantity);
        const unitPrice = Number(draft.unit_price);
        if (!draft.stamp_date || !draft.department || !draft.admin_name || !draft.employer_department.trim() || !draft.name_content.trim()) {
          throw new Error(`「${draft.name_content || row.name_content || '未命名'}」資料不完整，請先補齊日期、部門、行政、雇主與工人姓名 / 內容。`);
        }
        if (!Number.isInteger(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0) {
          throw new Error(`「${draft.name_content || row.name_content || '未命名'}」數量或單價格式不正確。`);
        }
        await updateStampOrder(row.id, {
          stamp_date: draft.stamp_date,
          department: draft.department,
          admin_name: draft.admin_name,
          employer_department: draft.employer_department.trim(),
          name_content: draft.name_content.trim(),
          stamp_type: draft.stamp_type,
          spec_note: draft.stamp_type === '木頭章' ? null : (draft.spec_note.trim() || null),
          quantity,
          unit_price: unitPrice
        }, profile);
      }
      await reload();
      pushToast({ type: 'success', title: `已儲存 ${dirtyRows.length} 筆已送刻修改` });
    } catch (err) {
      pushToast({ type: 'error', title: '批次儲存失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    } finally {
      setSavingId(null);
    }
  }

  async function removeRow(order: StampOrder) {
    if (!window.confirm(`確定刪除「${order.name_content || '此筆印章'}」嗎？`)) return;
    try {
      await deleteStampOrder(order.id, profile);
      setSelectedIds((current) => { const next = new Set(current); next.delete(order.id); return next; });
      await reload();
      pushToast({ type: 'success', title: '已刪除' });
    } catch (err) {
      pushToast({ type: 'error', title: '刪除失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    }
  }

  function toggleSelected(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelectedIds(allVisibleSelected ? new Set() : new Set(visiblePendingOrders.map((order) => order.id)));
  }

  async function copyLineText(message: string) {
    try {
      await navigator.clipboard.writeText(message);
      pushToast({ type: 'success', title: 'LINE 訊息已複製' });
      return true;
    } catch {
      pushToast({ type: 'warning', title: '無法自動複製', message: 'LINE 訊息已開啟，請按視窗內的「再次複製」。' });
      return false;
    }
  }

  async function openLineMessage(message = lineMessage) {
    setLinePreview(message);
    await copyLineText(message);
  }

  function currentOrderValue(order: StampOrder): StampOrder {
    const draft = drafts[order.id];
    if (!draft) return order;
    return {
      ...order,
      stamp_date: draft.stamp_date,
      department: draft.department,
      admin_name: draft.admin_name,
      employer_department: draft.employer_department,
      name_content: draft.name_content,
      stamp_type: draft.stamp_type,
      spec_note: draft.stamp_type === '木頭章' ? null : (draft.spec_note || null),
      quantity: Number(draft.quantity || 0),
      unit_price: Number(draft.unit_price || 0)
    };
  }

  function currentOrderValues(rows: StampOrder[]) {
    return rows.map(currentOrderValue);
  }

  function printReceipt(rows = workingOrders) {
    if (!rows.length) {
      pushToast({ type: 'warning', title: '目前沒有可列印的印章資料。' });
      return;
    }
    const popup = window.open('', '_blank', 'width=1200,height=850');
    if (!popup) {
      pushToast({ type: 'warning', title: '瀏覽器阻擋列印視窗，請允許彈出視窗。' });
      return;
    }
    popup.document.open();
    popup.document.write(receiptHtml(currentOrderValues(rows)));
    popup.document.close();
  }

  function printClaimForm(rows = workingOrders, requester = senderName, requestDate = todayTaipei()) {
    if (!rows.length) {
      pushToast({ type: 'warning', title: '目前沒有可列印的請款資料。' });
      return;
    }
    const popup = window.open('', '_blank', 'width=1200,height=900');
    if (!popup) {
      pushToast({ type: 'warning', title: '瀏覽器阻擋列印視窗，請允許彈出視窗。' });
      return;
    }
    popup.document.open();
    popup.document.write(claimFormHtml({ rows: currentOrderValues(rows), requester, requestDate }));
    popup.document.close();
  }

  async function markSent() {
    const rows = workingOrders;
    if (!rows.length) {
      pushToast({ type: 'warning', title: '目前沒有待送刻資料。' });
      return;
    }
    const invalid = rows.find((order) => !parseDateLoose(order.stamp_date) || !DEPARTMENTS.includes(order.department as typeof DEPARTMENTS[number]) || !order.admin_name.trim() || !order.employer_department.trim() || !order.name_content.trim() || !Number.isInteger(order.quantity) || order.quantity <= 0 || !Number.isFinite(order.unit_price) || order.unit_price < 0 || !String(drafts[order.id]?.unit_price ?? order.unit_price).trim());
    if (invalid) {
      expandOrder(invalid.id);
      pushToast({ type: 'warning', title: '請先補齊選取資料的必填欄位，並確認數量與單價。' });
      return;
    }
    if (!parseDateLoose(requiredDate)) { pushToast({ type: 'warning', title: '請選擇有效的希望送達日。' }); return; }
    if (!senderName || !senderExtension) {
      pushToast({ type: 'warning', title: '請先選擇送刻者。' });
      return;
    }
    if (!window.confirm(`確定將 ${rows.length} 筆資料建立為已送刻批次嗎？`)) return;
    setCreatingBatch(true);
    try {
      for (const row of rows) {
        const stored = pendingOrders.find((order) => order.id === row.id)!;
        const draft = drafts[row.id] ?? orderToDraft(stored);
        if (draftChanged(stored, draft)) {
          const updated = await updateStampOrder(row.id, {
            stamp_date: row.stamp_date, department: row.department, admin_name: row.admin_name,
            employer_department: row.employer_department.trim(), name_content: row.name_content.trim(),
            stamp_type: row.stamp_type, spec_note: row.stamp_type === '木頭章' ? null : (row.spec_note?.trim() || null),
            quantity: row.quantity, unit_price: row.unit_price
          }, profile);
          setDrafts((current) => ({ ...current, [row.id]: orderToDraft(updated) }));
        }
      }
      const batch = await createStampBatch({
        orderIds: rows.map((row) => row.id),
        sentDate: todayTaipei(),
        requiredDate,
        senderName: senderName.trim() || profile?.display_name || '',
        senderExtension: senderExtension.trim(),
        lineMessage
      }, profile);
      setSelectedIds(new Set());
      await reload();
      setTab('history');
      setExpandedBatchIds(new Set([batch.id]));
      pushToast({ type: 'success', title: `已建立送刻批次 ${batch.batch_no}` });
    } catch (err) {
      pushToast({ type: 'error', title: '建立送刻批次失敗', message: err instanceof Error ? err.message : '請稍後再試' });
    } finally {
      setCreatingBatch(false);
    }
  }

  function changeStampType(id: string, value: string) {
    const preset = stampPreset(value);
    patchDraft(id, { stamp_type: value, spec_note: preset.spec, unit_price: String(preset.price) });
  }

  const inputStyle = { minHeight: 36, padding: '6px 8px', fontSize: 13 } as const;
  const tableStyle = { width: '100%', borderCollapse: 'collapse' as const, tableLayout: 'fixed' as const };
  const thStyle = { background: '#f0f4f9', color: '#315985', padding: '8px 6px', borderBottom: '1px solid #dce5d4', fontSize: 13, textAlign: 'left' as const };
  const tdStyle = { padding: '7px 6px', borderBottom: '1px solid #e7ece3', verticalAlign: 'top' as const };

  return (
    <div className="page-content stamp-page">
      <PageHeader title="印章送刻" description="新增印章、確認清單，再建立送刻批次。" />
      <fieldset className="stamp-workspace" disabled={actionBusy}>
      <div className="stamp-tab-heading"><div className="tabs" role="tablist" aria-label="印章流程">
        <button role="tab" aria-selected={tab === 'pending'} className={tab === 'pending' ? 'active' : ''} onClick={() => setTab('pending')}>待送刻</button>
        <button role="tab" aria-selected={tab === 'history'} className={tab === 'history' ? 'active' : ''} onClick={() => setTab('history')}>已送刻批次</button>
      </div>{tab === 'pending' ? <strong className="stamp-total">共 {pendingStats.totalCount} 顆 · NT${formatMoney(pendingStats.totalAmount)}</strong> : null}</div>

      {tab === 'pending' ? (
        <>
          <section className="card stamp-entry-card" aria-label="新增印章">
            <div className="stamp-entry-tabs" role="tablist" aria-label="新增方式">
              <button type="button" role="tab" aria-selected={entryMode === 'single'} className={entryMode === 'single' ? 'active' : ''} onClick={() => setEntryMode('single')}>單筆新增</button>
              <button type="button" role="tab" aria-selected={entryMode === 'paste'} className={entryMode === 'paste' ? 'active' : ''} onClick={() => setEntryMode('paste')}>批次貼上</button>
            </div>
            {entryMode === 'single' ? <form onSubmit={(event) => { event.preventDefault(); void runAction(addSingleQuick); }}>
              <div className="stamp-single-fields">
                <label><span>雇主</span><input aria-label="新增雇主" list="stamp-employer-options" value={singleEmployer} onChange={(e) => setSingleEmployer(e.target.value)} placeholder="輸入雇主名稱" /></label>
                <label><span>工人姓名／刻印內容</span><input aria-label="新增工人姓名／刻印內容" value={singleWorker} onChange={(e) => setSingleWorker(e.target.value)} placeholder="輸入姓名或內容" /></label>
                <label><span>印章種類</span><select aria-label="新增印章種類" value={singleType} onChange={(e) => setSingleType(e.target.value)}>{STAMP_TYPES.map((type) => <option key={type}>{type}</option>)}</select></label>
                <label><span>數量</span><input aria-label="新增數量" type="number" min="1" step="1" value={singleQuantity} onChange={(e) => setSingleQuantity(e.target.value)} /></label>
                <button type="submit" className="primary-button">{addingSingle ? '新增中…' : '＋ 加入清單'}</button>
              </div>
              <p className="stamp-help">{singleType === '木頭章' ? '預設木頭章每顆 $40' : singleType === '藍色連續章' ? '藍色連續章每顆 $140，不加框、長 3 × 寬 1' : '新增後請依報價填寫單價'}；日期與行政自動帶入，新增後可修改。{!loginDepartment ? '請在「更多」選擇部門。' : ''}</p>
            </form> : <div className="stamp-paste-panel">
              <label><span>從 Excel 複製後，直接貼上</span><textarea aria-label="批次印章資料" value={pasteText} onChange={(e) => setPasteText(e.target.value)} rows={4} placeholder={'雇主\t工人姓名／內容\n宏電\t阿沙里\n美德耐\t黃美奈秀'} /></label>
              <div className="stamp-paste-footer"><p className="stamp-help">一欄填姓名／內容；兩欄填雇主、姓名／內容。其他欄位可附標題一起貼上，新增後仍可修改。</p><button type="button" className="primary-button" disabled={!pasteText.trim()} onClick={() => void runAction(importPasteRows)}>{importingPaste ? '新增中…' : '批次加入清單'}</button></div>
            </div>}
          </section>

          <section className="card stamp-list-card" aria-label="待送刻清單">
            <div className="stamp-list-heading">
              <h2>待送刻清單</h2>
              <div className="stamp-department-totals"><span>一部 {pendingStats.one.count} 顆 · ${formatMoney(pendingStats.one.amount)}</span><span>二部 {pendingStats.two.count} 顆 · ${formatMoney(pendingStats.two.amount)}</span>{pendingStats.unassigned.count ? <span className="stamp-needs-department">未分部 {pendingStats.unassigned.count} 顆 · ${formatMoney(pendingStats.unassigned.amount)}</span> : null}</div>
              <input className="stamp-search" type="search" aria-label="搜尋印章" value={keyword} onChange={(e) => { setKeyword(e.target.value); setSelectedIds(new Set()); }} placeholder="搜尋雇主／姓名" />
              <button type="button" className="ghost-button mini" onClick={() => void runAction(addRow)}>＋ 空白列</button>
            </div>
            <datalist id="stamp-admin-options">{[...new Set([...adminOptions.map((admin) => admin.display_name), ...SENDER_OPTIONS.map((item) => item.name), loginAdminName].filter(Boolean))].map((name) => <option key={name} value={name} />)}</datalist>
            <datalist id="stamp-employer-options">{[...new Set(data.stampOrders.map((order) => order.employer_department).filter(Boolean))].map((name) => <option key={name} value={name} />)}</datalist>
            <div className="table-wrap stamp-table-wrap">
              <table className="data-table stamp-pending-table">
                <thead><tr><th><input type="checkbox" aria-label="全選目前清單" checked={allVisibleSelected} disabled={!visiblePendingOrders.length} onChange={toggleAll} /></th>{['雇主', '工人姓名／刻印內容', '印章種類', '數量', '單價', '金額', '操作'].map((title) => <th key={title}>{title}</th>)}</tr></thead>
                <tbody>{visiblePendingOrders.length ? visiblePendingOrders.map((order) => {
                  const draft = drafts[order.id] ?? orderToDraft(order);
                  const expanded = expandedOrderIds.has(order.id);
                  const dirty = draftChanged(order, draft);
                  const amount = Number(draft.quantity || 0) * Number(draft.unit_price || 0);
                  const label = (field: string) => `${order.name_content || '空白印章'} ${field}`;
                  return <Fragment key={order.id}>
                    <tr className={expanded ? 'stamp-expanded-row' : ''}>
                      <td><input type="checkbox" aria-label={label('選取')} checked={selectedIds.has(order.id)} onChange={() => toggleSelected(order.id)} /></td>
                      <td><input aria-label={label('雇主')} list="stamp-employer-options" value={draft.employer_department} onChange={(e) => patchDraft(order.id, { employer_department: e.target.value })} /></td>
                      <td><input aria-label={label('姓名／內容')} value={draft.name_content} onChange={(e) => patchDraft(order.id, { name_content: e.target.value })} />{!draft.department || !draft.admin_name ? <button className="stamp-missing-info" onClick={() => expandOrder(order.id)}>請補齊部門／行政</button> : null}</td>
                      <td><select aria-label={label('印章種類')} value={draft.stamp_type} onChange={(e) => changeStampType(order.id, e.target.value)}>{STAMP_TYPES.map((type) => <option key={type}>{type}</option>)}</select></td>
                      <td><input aria-label={label('數量')} type="number" min="1" step="1" value={draft.quantity} onChange={(e) => patchDraft(order.id, { quantity: e.target.value })} /></td>
                      <td><input aria-label={label('單價')} type="number" min="0" step="any" value={draft.unit_price} onChange={(e) => patchDraft(order.id, { unit_price: e.target.value })} /></td>
                      <td><strong className="stamp-amount">${formatMoney(amount)}</strong></td>
                      <td><div className="stamp-row-actions"><button type="button" className="secondary-button mini" aria-label={label('更多')} aria-expanded={expanded} aria-controls={`stamp-details-${order.id}`} onClick={() => setExpandedOrderIds((current) => { const next = new Set(current); if (next.has(order.id)) next.delete(order.id); else next.add(order.id); return next; })}>更多 {expanded ? '▴' : '▾'}</button>{dirty && !expanded ? <button className="stamp-save-link" aria-label={label('儲存修改')} onClick={() => void runAction(() => saveRow(order))}>儲存修改</button> : null}</div></td>
                    </tr>
                    {expanded ? <tr className="stamp-details-row"><td colSpan={8}><div className="stamp-details" id={`stamp-details-${order.id}`}>
                      <label><span>送刻日期</span><input aria-label={label('送刻日期')} type="date" value={draft.stamp_date} onChange={(e) => patchDraft(order.id, { stamp_date: e.target.value })} /></label>
                      <label><span>部門</span><select aria-label={label('部門')} value={draft.department} onChange={(e) => patchDraft(order.id, { department: e.target.value })}><option value="">請選擇</option>{DEPARTMENTS.map((dept) => <option key={dept}>{dept}</option>)}</select></label>
                      <label><span>行政</span><input aria-label={label('行政')} list="stamp-admin-options" value={draft.admin_name} onChange={(e) => { const name = e.target.value; const dept = defaultDepartmentForAdmin(name); patchDraft(order.id, { admin_name: name, ...(dept ? { department: dept } : {}) }); }} /></label>
                      <label className="stamp-spec"><span>規格／備註</span>{draft.stamp_type === '木頭章' ? <span className="stamp-no-spec">—</span> : <input aria-label={label('規格／備註')} value={draft.spec_note} onChange={(e) => patchDraft(order.id, { spec_note: e.target.value })} />}</label>
                      <div className="stamp-detail-actions"><button className="primary-button mini" disabled={!dirty} aria-label={label('儲存修改')} onClick={() => void runAction(() => saveRow(order))}>{savingId === order.id ? '儲存中…' : dirty ? '儲存修改' : '已儲存'}</button><button className="danger-link" aria-label={label('刪除')} onClick={() => void runAction(() => removeRow(order))}>刪除</button></div>
                    </div></td></tr> : null}
                  </Fragment>;
                }) : <tr><td colSpan={8} className="stamp-empty">{keyword ? '沒有符合搜尋條件的印章資料' : '目前沒有待送刻資料，請從上方新增。'}</td></tr>}</tbody>
              </table>
            </div>
          </section>

          <section className="card stamp-send-card" aria-label="本次送刻">
            <div className="stamp-send-fields"><h2>本次送刻</h2>
              <label><span>希望送達日</span><input aria-label="希望送達日" type="date" value={requiredDate} onChange={(e) => setRequiredDate(e.target.value)} /></label>
              <label><span>送刻者</span><select aria-label="送刻者" value={senderName} onChange={(e) => changeSender(e.target.value)}><option value="">請選擇</option>{SENDER_OPTIONS.map((item) => <option key={item.name}>{item.name}</option>)}</select></label>
              <label className="stamp-extension"><span>分機</span><input aria-label="送刻者分機" value={senderExtension} readOnly placeholder="自動帶入" /></label>
            </div>
            <div className="stamp-send-actions"><div className="stamp-selected-summary"><label><input type="checkbox" aria-label="全選待送刻" checked={allVisibleSelected} disabled={!visiblePendingOrders.length} onChange={toggleAll} />全選{keyword ? '搜尋結果' : ''}</label><span>已選 {selectedStats.count} 顆</span><strong>合計 NT${formatMoney(selectedStats.amount)}</strong></div>
              <div className="stamp-batch-buttons"><button className="secondary-button" disabled={!workingOrders.length} onClick={() => printReceipt()}>列印簽收單</button><button className="secondary-button" disabled={!workingOrders.length} onClick={() => printClaimForm()}>列印請款單</button><button className="secondary-button" disabled={!workingOrders.length} onClick={() => void openLineMessage()}>LINE 訊息</button><button className="primary-button" disabled={!workingOrders.length} onClick={() => void runAction(markSent)}>{creatingBatch ? '建立中…' : '建立已送刻批次'}</button></div>
            </div>
            {selectedDirtyCount ? <p className="stamp-help">已選取資料有 {selectedDirtyCount} 筆修改，建立批次時會一併儲存。</p> : null}
          </section>
        </>
      ) : (
        <section className="card full-width-card" style={{ padding: 16 }}>
          {sentBatches.length ? sentBatches.map((batch: StampBatch) => {
            const expanded = expandedBatchIds.has(batch.id);
            const rows = data.stampOrders.filter((order) => order.batch_id === batch.id && !order.deleted_at);
            return (
              <article key={batch.id} style={{ border: '1px solid #dbe4d6', borderRadius: 16, marginBottom: 12, overflow: 'hidden', background: '#fff' }}>
                <div className="stamp-history-heading">
                  <button type="button" className="secondary-button mini" onClick={() => setExpandedBatchIds((current) => { const next = new Set(current); if (next.has(batch.id)) next.delete(batch.id); else next.add(batch.id); return next; })}>{expanded ? '收合' : '展開'}</button>
                  <strong style={{ color: '#2f6198', fontSize: 18 }}>{batch.batch_no}</strong>
                  <div><span style={{ display: 'block', color: '#7b8494', fontSize: 11 }}>送刻日期</span><b>{formatDate(batch.sent_date)}</b></div>
                  <div><span style={{ display: 'block', color: '#7b8494', fontSize: 11 }}>送刻者</span><b>{batch.sender_name}</b></div>
                  <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap' }}><span>一部 {batch.dept1_count} 顆｜${formatMoney(batch.dept1_amount)}</span><span>二部 {batch.dept2_count} 顆｜${formatMoney(batch.dept2_amount)}</span><strong>總計 {batch.total_count} 顆｜${formatMoney(batch.total_amount)}</strong></div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button type="button" className="primary-button mini" disabled={savingId === '__batch__'} onClick={() => void runAction(() => saveSentBatchChanges(rows))}>{savingId === '__batch__' ? '儲存中...' : '儲存全部修改'}</button><button type="button" className="secondary-button mini" onClick={() => openLineMessage(makeLineMessage({ senderName: batch.sender_name, senderExtension: batch.sender_extension ?? '', requiredDate: batch.required_date, orders: currentOrderValues(rows) }))}>LINE 訊息</button><button type="button" className="secondary-button mini" onClick={() => printReceipt(rows)}>列印簽收單</button><button type="button" className="secondary-button mini" onClick={() => printClaimForm(rows, batch.sender_name, batch.sent_date)}>列印請款單</button></div>
                </div>
                {expanded ? (
                  <div style={{ borderTop: '1px solid #e7ece3', padding: 14, overflowX: 'auto' }}>
                    <table style={{ ...tableStyle, minWidth: 1450 }}>
                      <thead><tr><th style={thStyle}>送刻日期</th><th style={thStyle}>部門</th><th style={thStyle}>行政</th><th style={thStyle}>雇主</th><th style={thStyle}>工人姓名 / 內容</th><th style={thStyle}>印章種類</th><th style={thStyle}>規格 / 備註</th><th style={thStyle}>數量</th><th style={thStyle}>單價</th><th style={thStyle}>金額</th><th style={thStyle}>操作</th></tr></thead>
                      <tbody>{rows.map((row) => {
                        const draft = drafts[row.id] ?? orderToDraft(row);
                        const amount = Number(draft.quantity || 0) * Number(draft.unit_price || 0);
                        return <tr key={row.id}>
                          <td style={tdStyle}><input style={inputStyle} type="date" value={draft.stamp_date} onChange={(e) => patchDraft(row.id, { stamp_date: e.target.value })} /></td>
                          <td style={tdStyle}><select style={inputStyle} value={draft.department} onChange={(e) => patchDraft(row.id, { department: e.target.value })}><option value="">請選擇</option>{DEPARTMENTS.map((department) => <option key={department} value={department}>{department}</option>)}</select></td>
                          <td style={tdStyle}><input style={inputStyle} value={draft.admin_name} onChange={(e) => { const adminName = e.target.value; const mappedDepartment = defaultDepartmentForAdmin(adminName); patchDraft(row.id, { admin_name: adminName, ...(mappedDepartment ? { department: mappedDepartment } : {}) }); }} /></td>
                          <td style={tdStyle}><input style={inputStyle} value={draft.employer_department} onChange={(e) => patchDraft(row.id, { employer_department: e.target.value })} /></td>
                          <td style={tdStyle}><input style={inputStyle} value={draft.name_content} onChange={(e) => patchDraft(row.id, { name_content: e.target.value })} /></td>
                          <td style={tdStyle}><select style={inputStyle} value={draft.stamp_type} onChange={(e) => changeStampType(row.id, e.target.value)}>{STAMP_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}</select></td>
                          <td style={tdStyle}>{draft.stamp_type === '木頭章' ? <span style={{ color: '#9aa4b2' }}>—</span> : <input style={inputStyle} value={draft.spec_note} onChange={(e) => patchDraft(row.id, { spec_note: e.target.value })} />}</td>
                          <td style={tdStyle}><input style={inputStyle} inputMode="numeric" value={draft.quantity} onChange={(e) => patchDraft(row.id, { quantity: e.target.value.replace(/\D/g, '') })} /></td>
                          <td style={tdStyle}><input style={inputStyle} inputMode="numeric" value={draft.unit_price} onChange={(e) => patchDraft(row.id, { unit_price: e.target.value.replace(/[^\d.]/g, '') })} /></td>
                          <td style={{ ...tdStyle, fontWeight: 900, color: '#27548a', whiteSpace: 'nowrap' }}>${formatMoney(amount)}</td>
                          <td style={tdStyle}><div style={{ display: 'flex', gap: 6 }}><button type="button" className={draftChanged(row, draft) ? 'primary-button mini' : 'secondary-button mini'} disabled={savingId === row.id || !draftChanged(row, draft)} onClick={() => void runAction(() => saveRow(row))}>{savingId === row.id ? '儲存中' : (draftChanged(row, draft) ? '儲存修改' : '已儲存')}</button><button type="button" className="danger-button mini" onClick={() => void runAction(() => removeRow(row))}>刪除</button></div></td>
                        </tr>;
                      })}</tbody>
                    </table>
                  </div>
                ) : null}
              </article>
            );
          }) : <div style={{ padding: 28, textAlign: 'center', color: '#7b8494' }}>目前沒有已送刻批次紀錄。</div>}
        </section>
      )}
      </fieldset>
      {linePreview !== null ? (
        <Modal title="LINE 訊息" onClose={() => setLinePreview(null)}>
          <textarea
            value={linePreview}
            readOnly
            rows={12}
            style={{ width: '100%', resize: 'vertical', minHeight: 260, lineHeight: 1.65, fontSize: 14 }}
          />
          <div className="form-actions" style={{ marginTop: 12 }}>
            <button type="button" className="secondary-button" onClick={() => copyLineText(linePreview)}>再次複製</button>
            <button type="button" className="primary-button" onClick={() => setLinePreview(null)}>完成</button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}


