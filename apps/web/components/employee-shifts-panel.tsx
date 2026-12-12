'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PosPage, PosShiftReport } from '@koreacrm/types';
import { api } from '../lib/api';
import { CabinetDrawer } from './cabinet-drawer';
import { amount, shiftMoment } from './shift-card';

type Row = { id: string; employeeName: string; status: 'OPEN' | 'CLOSED'; openedAt: string; closedAt: string | null; storeId: string; storeName: string };
export function EmployeeShiftsPanel({ stores, storeId, canManage, revision }: { stores: { id: string; name: string }[]; storeId: string; canManage: boolean; revision: number }) {
  const [rows, setRows] = useState<Row[]>([]), [selected, setSelected] = useState<Row | null>(null);
  const [report, setReport] = useState<PosShiftReport | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), [confirmed, setConfirmed] = useState(false);
  const [loading, setLoading] = useState(false);
  const listRequest = useRef(0), reportRequest = useRef(0), selectedId = useRef<string | null>(null);
  const chooseRow = useCallback((row: Row | null) => {
    selectedId.current = row?.id ?? null;
    reportRequest.current += 1;
    setSelected(row); setReport(null); setConfirmed(false); setError('');
  }, []);
  const load = useCallback(async () => {
    const request = ++listRequest.current;
    setLoading(true);
    try {
      const pages = await Promise.all(stores.filter(store => !storeId || store.id === storeId).map(async store => {
        const page = await api<PosPage<Omit<Row, 'storeId' | 'storeName'>>>(`/stores/${store.id}/employee-shifts?limit=50`);
        return page.items.map(row => ({ ...row, storeId: store.id, storeName: store.name }));
      }));
      if (request === listRequest.current) setRows(pages.flat().sort((a, b) => b.openedAt.localeCompare(a.openedAt)));
    } catch (caught) { if (request === listRequest.current) setError(caught instanceof Error ? caught.message : 'Не удалось загрузить личные смены'); }
    finally { if (request === listRequest.current) setLoading(false); }
  }, [stores, storeId]);
  useEffect(() => { void load(); }, [load, revision]);
  const loadReport = useCallback(async () => {
    if (!selected || selectedId.current !== selected.id) return;
    const request = ++reportRequest.current;
    setConfirmed(false);
    try {
      const loaded = await api<PosShiftReport>(`/stores/${selected.storeId}/employee-shifts/${selected.id}/report`);
      if (request === reportRequest.current && selectedId.current === selected.id) setReport(loaded);
    } catch (caught) {
      if (request === reportRequest.current && selectedId.current === selected.id) throw caught;
    }
  }, [selected]);
  useEffect(() => { setReport(null); if (selected) void loadReport().catch(caught => setError(caught instanceof Error ? caught.message : 'Не удалось загрузить отчёт')); }, [selected, loadReport]);
  const payable = BigInt(report?.reward?.payableMinor ?? '0'), cash = BigInt(report?.cash.expectedMinor ?? '0');
  const payout = cash < payable ? cash : payable;
  async function close() {
    if (!selected || !confirmed || report?.shift.id !== selected.id) return;
    setBusy(true); setError('');
    try {
      await api(`/stores/${selected.storeId}/employee-shifts/${selected.id}/close`, { method: 'POST', body: JSON.stringify({ rewardPayoutMinor: payout.toString() }) });
      await Promise.all([load(), loadReport()]);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Не удалось завершить смену'); await loadReport().catch(() => undefined); }
    finally { setBusy(false); }
  }
  return <section className="ks-card p-4 space-y-4" aria-label="Личные смены сотрудников">
    <div><h2 className="text-lg font-semibold">Личные смены сотрудников</h2><p>Последние 50 смен каждого магазина. Продажи и проценты личные, денежный ящик общий. Кассовые смены и история ящика — в таблице ниже.</p></div>
    {error && <p role="alert" className="crm-alert">{error}</p>}
    {loading ? <p role="status">Загружаем личные смены…</p> : rows.length ? <div className="crm-table-region"><table className="crm-shift-table"><thead><tr><th>Сотрудник</th><th>Магазин</th><th>Открыта</th><th>Статус</th></tr></thead><tbody>{rows.map(row => <tr key={row.id}><td><button type="button" className="ks-button ks-button--ghost" onClick={() => chooseRow(row)}>{row.employeeName}</button></td><td>{row.storeName}</td><td>{shiftMoment(row.openedAt)}</td><td>{row.status === 'OPEN' ? 'Работает' : `Завершена ${shiftMoment(row.closedAt!)}`}</td></tr>)}</tbody></table></div> : <p>Личных смен пока нет. Сотрудник открывает свою смену в кассе.</p>}
    {selected && <CabinetDrawer title={`Личная смена: ${selected.employeeName}`} onClose={() => chooseRow(null)}>
      {report ? <div className="space-y-4 p-4"><p>{selected.storeName} · {shiftMoment(report.shift.openedAt)}</p><p>Статус: {report.shift.status === 'OPEN' ? 'Работает' : 'Завершена'}</p><p>Личные продажи: {report.sales.count} · {amount(report.sales.totalMinor)} смн.</p><p>Возвраты: {amount(report.returns.amountMinor)} смн.</p><p>Начислено по чекам смены: {amount(report.reward?.earnedMinor ?? '0')} смн.</p><p>{report.shift.status === 'OPEN' ? 'Личный баланс к выплате' : 'Выплачено'}: {amount(report.shift.status === 'OPEN' ? report.reward?.payableMinor ?? '0' : report.reward?.paidMinor ?? '0')} смн.</p><p>Общий остаток магазина{report.shift.status === 'CLOSED' ? ' на момент завершения' : ''}: {amount(report.cash.expectedMinor)} смн.</p>
        {canManage && report.shift.status === 'OPEN' && <><p>Выплатить сейчас: {amount(payout.toString())} смн. Остаток долга сотруднику: {amount((payable - payout).toString())} смн.</p><label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />Подтверждаю отправку чеков сотрудника со всех его устройств и выплату процентов.</label><button type="button" className="ks-button ks-button--primary" disabled={busy || !confirmed} onClick={() => void close()}>Завершить личную смену</button><button type="button" className="ks-button ks-button--secondary" disabled={busy} onClick={() => void loadReport().catch(caught => setError(caught.message))}>Обновить суммы</button></>}
        {error && <p role="alert" className="crm-alert">{error}</p>}
      </div> : <p role="status">Загружаем отчёт…</p>}
    </CabinetDrawer>}
  </section>;
}
