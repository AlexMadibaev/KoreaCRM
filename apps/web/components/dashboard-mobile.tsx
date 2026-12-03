'use client';

import Link from 'next/link';
import { AlertTriangle, ChevronRight, Truck, Users } from 'lucide-react';
import { formatCurrencyMinor as money } from '@koreacrm/ui';
import { SalesTrend, type SalesTrendData } from './sales-trend';
import { TopProducts, type TopProductsData } from './top-products';
import { TopCustomers, type TopCustomersData } from './top-customers';

export type DashboardSummary = {
  revenueMinor: string; cogsMinor: string; grossProfitMinor: string; expensesMinor: string; operationalResultMinor: string;
  customerDebtMinor: string | null; supplierDebtMinor: string; checksCount: number;
  averageCheckMinor: string; discountsMinor: string; returnsCount: number; returnsMinor: string;
};
export type DashboardStore = { id: string; name: string; status?: string; deletedAt?: string | null };
export type LowStockItem = { productId: string; name: string; sku: string; quantity: number; minStock: number };
export type StockAttention = { visible: boolean; total: number; items: Array<LowStockItem & { storeId: string; storeName: string }>; error?: string };
export type DashboardPeriod = 'today' | 'week' | 'month';

const periods: [DashboardPeriod, string, string][] = [['today', 'Сегодня', 'сегодня'], ['week', '7 дней', 'за 7 дней'], ['month', '30 дней', 'за 30 дней']];
const count = (value: number | undefined) => Number.isFinite(value) ? new Intl.NumberFormat('ru-RU').format(value!) : '—';
const plural = (n: number, one: string, few: string, many: string) => { const m = n % 100, k = n % 10; return m > 10 && m < 20 ? many : k === 1 ? one : k > 1 && k < 5 ? few : many; };
const isZero = (minor: string | null | undefined) => !minor || /^-?0+$/.test(minor);

/** Сумма для крупной цифры: число отдельно от слова «сомони». */
function heroAmount(minor: string | undefined) {
  if (minor == null) return <>—</>;
  const text = money(minor);
  return <>{text.replace(/ сомони$/, '')} <small>сомони</small></>;
}

export function DashboardMobile(props: {
  period: DashboardPeriod; setPeriod: (value: DashboardPeriod) => void;
  stores: DashboardStore[]; storeId: string; setStoreId: (value: string) => void;
  scope: 'active' | 'all'; setScope: (value: 'active' | 'all') => void;
  summary: DashboardSummary | null; error: string;
  trend: SalesTrendData | null; trendError: string;
  topProducts: TopProductsData | null; topProductsError: string;
  canViewCustomers: boolean; topCustomers: TopCustomersData | null; topCustomersError: string;
  stockAttention: StockAttention | null; stockHref: string;
}) {
  const { period, summary, stockAttention } = props;
  const periodWords = periods.find(item => item[0] === period)?.[2] ?? '';
  const storeName = props.stores.find(store => store.id === props.storeId)?.name ?? (props.scope === 'all' ? 'Вся история сети' : 'Все действующие магазины');
  const attention: { key: string; href: string; icon: typeof AlertTriangle; title: string; sub: string; value?: string }[] = [];
  if (stockAttention?.visible && !stockAttention.error && stockAttention.total > 0) attention.push({ key: 'stock', href: props.stockHref, icon: AlertTriangle, title: `Низкий остаток: ${count(stockAttention.total)} ${plural(stockAttention.total, 'товар', 'товара', 'товаров')}`, sub: stockAttention.items.slice(0, 2).map(item => item.name).join(', ') });
  if (summary && !isZero(summary.customerDebtMinor)) attention.push({ key: 'customers', href: '/customers', icon: Users, title: 'Долг клиентов', sub: '', value: money(summary.customerDebtMinor) });
  if (summary && !isZero(summary.supplierDebtMinor)) attention.push({ key: 'suppliers', href: '/finance', icon: Truck, title: 'Долг поставщикам', sub: '', value: money(summary.supplierDebtMinor) });

  return <div className="crm-mdash">
    <h1 className="sr-only">Обзор бизнеса</h1>
    <section className="crm-m-hero" aria-label="Выручка за период">
      <div><p className="crm-m-hero__label">Выручка {periodWords} · {storeName}</p><p className="crm-m-hero__value" aria-live="polite">{summary ? heroAmount(summary.revenueMinor) : '—'}</p></div>
      <div className="crm-m-hero__meta"><span>{summary ? `${count(summary.checksCount)} ${plural(summary.checksCount, 'чек', 'чека', 'чеков')}` : 'Загружаем…'}</span>{summary && <span>Средний чек <strong>{money(summary.averageCheckMinor)}</strong></span>}</div>
    </section>

    <div className="crm-m-chips" role="group" aria-label="Период отчёта">{periods.map(([key, label]) => <button key={key} type="button" className="ks-control crm-m-chip" aria-pressed={period === key} onClick={() => props.setPeriod(key)}>{label}</button>)}</div>

    <div className="crm-m-filters">
      <label className="crm-m-field"><span>Магазин</span><select value={props.storeId} onChange={event => props.setStoreId(event.target.value)}><option value="">{props.scope === 'all' ? 'Вся история сети' : 'Все действующие магазины'}</option>{props.stores.map(store => <option key={store.id} value={store.id}>{store.name}{store.deletedAt || store.status && store.status !== 'ACTIVE' ? ' (архив)' : ''}</option>)}</select></label>
      <label className="crm-m-check"><input type="checkbox" checked={props.scope === 'all'} onChange={event => { props.setScope(event.target.checked ? 'all' : 'active'); props.setStoreId(''); }} /> Учитывать архивные магазины</label>
    </div>

    {props.error && <div className="crm-alert" role="alert">Не удалось получить показатели: {props.error}</div>}

    <div className="crm-m-stats">
      <div className="crm-m-stat"><span>Валовая прибыль</span><strong>{summary ? money(summary.grossProfitMinor) : '—'}</strong><small>Себестоимость {summary ? money(summary.cogsMinor) : '—'}</small></div>
      <div className="crm-m-stat"><span>Операционный результат</span><strong>{summary ? money(summary.operationalResultMinor) : '—'}</strong><small>После расходов {summary ? money(summary.expensesMinor) : '—'}</small></div>
      <div className="crm-m-stat"><span>Скидки</span><strong>{summary ? money(summary.discountsMinor) : '—'}</strong></div>
      <div className="crm-m-stat"><span>Возвраты</span><strong>{summary ? money(summary.returnsMinor) : '—'}</strong><small>{summary ? `${count(summary.returnsCount)} ${plural(summary.returnsCount, 'операция', 'операции', 'операций')}` : ''}</small></div>
    </div>

    {props.trendError && <div className="crm-alert" role="alert">{props.trendError}</div>}
    {props.trend ? <SalesTrend data={props.trend} /> : !props.trendError && <p role="status" className="crm-panel-note">Загружаем динамику продаж…</p>}

    <section className="crm-m-section" aria-labelledby="mdash-attention">
      <h2 id="mdash-attention" className="crm-m-section__title">Требует внимания</h2>
      {stockAttention?.error && <p role="alert" className="crm-alert">{stockAttention.error}</p>}
      {attention.length ? <div className="crm-m-list">{attention.map(item => { const Icon = item.icon; return <Link key={item.key} href={item.href} className="crm-m-row"><span className="crm-m-row__media crm-m-row__media--warn"><Icon size={20} aria-hidden /></span><span className="crm-m-row__body"><span className="crm-m-row__title">{item.title}</span>{item.value && <strong className="crm-m-row__amount">{item.value}</strong>}{item.sub && <span className="crm-m-row__sub crm-m-row__sub--clip">{item.sub}</span>}</span><ChevronRight size={18} aria-hidden className="crm-m-row__chev" /></Link>; })}</div>
        : summary && <p className="crm-m-calm">Всё спокойно: остатков хватает, долгов нет.</p>}
    </section>

    {props.topProductsError && <div className="crm-alert" role="alert">{props.topProductsError}</div>}
    {props.topProducts && <TopProducts data={props.topProducts} />}
    {props.canViewCustomers && <TopCustomers data={props.topCustomers} error={props.topCustomersError} />}
  </div>;
}
