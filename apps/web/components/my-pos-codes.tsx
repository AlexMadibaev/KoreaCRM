'use client';
import { useRef, useState } from 'react';
import { api } from '../lib/api';
import { changePosBadge, showPosBadge } from '../lib/pos-badge-actions';
import { EmployeePosCodesCard, type EmployeePosCodes } from './employee-pos-codes';
import { PosBadgeConfirmation } from './pos-badge-confirmation';

export function MyPosCodes() {
  const [codes, setCodes] = useState<EmployeePosCodes | null>(null);
  const [missing, setMissing] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [action, setAction] = useState<'issue' | 'replace' | null>(null);
  const requestBusy = useRef(false);
  async function show() {
    if (requestBusy.current) return;
    requestBusy.current = true;
    setBusy(true); setError('');
    setCodes(null); setMissing(null);
    try { const result = await showPosBadge(api, '/employees/me/pos-codes'); if (result.available) { setCodes(result); setMissing(null); } else setMissing(result.hasCodes); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось показать код.'); }
    finally { requestBusy.current = false; setBusy(false); }
  }
  async function issue() {
    if (!action || requestBusy.current) return;
    requestBusy.current = true;
    setBusy(true); setError('');
    setCodes(null); setMissing(null);
    try { const result = await changePosBadge(api, '/employees/me/pos-codes', action, true); if (!result.revoked) setCodes(result.codes); }
    catch (reason) { setError(`${reason instanceof Error ? reason.message : 'Не удалось выдать код.'} Перед повторным изменением нажмите «Показать мой код» и проверьте текущий бейдж.`); }
    finally { requestBusy.current = false; setAction(null); setBusy(false); }
  }
  return <section className="crm-panel mt-6 p-5" aria-labelledby="my-pos-code-title"><h2 id="my-pos-code-title" className="text-lg font-semibold">Мой код входа в кассу</h2><p className="mt-2 text-sm text-slate-600">Покажите QR или штрихкод сканеру кассы либо скачайте личный бейдж. Повторный просмотр и печать сохраняют действующие коды.</p><button type="button" disabled={busy} onClick={() => void show()} className="ks-button ks-button--secondary mt-4">{busy ? 'Загрузка…' : 'Показать мой код'}</button>{missing !== null && <div className="mt-4"><p className="text-sm text-slate-600">{missing ? 'Бейдж уже есть, но его коды сейчас нельзя показать повторно. Если прежний бейдж работает, продолжайте использовать его. Перевыпуск заменит прежние QR-код и штрихкод.' : 'У вас ещё нет действующего бейджа для входа.'}</p><button type="button" disabled={busy} onClick={() => setAction(missing ? 'replace' : 'issue')} className="ks-button ks-button--secondary mt-3">{missing ? 'Перевыпустить мой бейдж…' : 'Выпустить мой бейдж…'}</button></div>}{error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}{codes && <div className="mt-4"><EmployeePosCodesCard codes={codes} onClose={() => setCodes(null)} /><button type="button" disabled={busy} onClick={() => setAction('replace')} className="ks-button ks-button--secondary mt-3">Перевыпустить мой бейдж…</button></div>}{action && <PosBadgeConfirmation key={action} action={action} employeeName={codes?.employeeName ?? 'Мой аккаунт'} busy={busy} onClose={() => { if (!busy) setAction(null); }} onConfirm={() => void issue()} />}</section>;
}
