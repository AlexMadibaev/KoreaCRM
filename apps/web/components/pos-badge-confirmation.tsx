'use client';
import { useEffect, useRef, useState } from 'react';
import type { PosBadgeAction } from '../lib/pos-badge-actions';

const titles: Record<PosBadgeAction, string> = { issue: 'Выпустить бейдж?', replace: 'Заменить действующий бейдж?', revoke: 'Отключить бейдж?' };
const buttons: Record<PosBadgeAction, string> = { issue: 'Выпустить бейдж', replace: 'Перевыпустить бейдж', revoke: 'Отключить бейдж' };

export function PosBadgeConfirmation({ action, employeeName, busy, onConfirm, onClose }: { action: PosBadgeAction; employeeName: string; busy: boolean; onConfirm: () => void; onClose: () => void }) {
  const [confirmed, setConfirmed] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    cancelRef.current?.focus();
    return () => previous?.focus();
  }, []);
  useEffect(() => { if (busy) dialogRef.current?.focus(); }, [busy]);
  return <div className="fixed inset-0 z-50 grid place-items-center overscroll-contain bg-slate-950/45 p-4">
    <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="pos-badge-confirm-title" aria-describedby="pos-badge-confirm-description" className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl" onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); if (!busy) onClose(); }
      if (event.key === 'Tab') {
        const controls = dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled)');
        const first = controls?.[0], last = controls?.[controls.length - 1];
        if (!first || !last) { event.preventDefault(); return; }
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    }}>
      <h2 id="pos-badge-confirm-title" className="text-lg font-semibold">{titles[action]}</h2>
      <div id="pos-badge-confirm-description" className="mt-3 space-y-3 text-sm leading-6 text-slate-600">
        <p>Сотрудник: <strong>{employeeName}</strong>.</p>
        {action === 'issue' ? <p>Будут выпущены личные QR-код и штрихкод для входа в кассу. Если бейдж уже появился, программа сохранит его действующие коды.</p> : <><p>{action === 'replace' ? 'Прежние QR-код и штрихкод перестанут работать. Все ранее напечатанные бейджи и сохранённые PDF нужно заменить новым бейджем.' : 'QR-код и штрихкод перестанут работать во всех ранее напечатанных бейджах и сохранённых PDF.'}</p><p>Сотруднику может потребоваться заново войти в кассу. Пароль сотрудника останется прежним.</p></>}
        {action === 'replace' && <p>Для повторной печати действующего бейджа отмените это действие и выберите «Показать бейдж».</p>}
      </div>
      <label className="mt-4 flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} className="mt-1" />{action === 'issue' ? 'Подтверждаю выпуск личного бейджа.' : 'Понимаю, что прежние QR-код и штрихкод больше не будут работать.'}</label>
      <div className="mt-6 flex flex-wrap justify-end gap-3"><button ref={cancelRef} type="button" disabled={busy} className="ks-button ks-button--secondary" onClick={onClose}>Отмена</button><button type="button" disabled={busy || !confirmed} className="ks-button ks-button--primary" onClick={() => { if (confirmed && !busy) onConfirm(); }}>{busy ? 'Выполняем…' : buttons[action]}</button></div>
    </section>
  </div>;
}
