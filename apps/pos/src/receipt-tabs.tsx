import { useEffect, useRef } from 'react';
import { formatMinor } from './calculations';

export type ReceiptTab = { id: string; label: string; quantity: number; customerName: string; returning?: boolean; total?: bigint };

export function ReceiptTabs({ tabs, activeId, disabled, canCreate, onPick, onNew, onClose }: { tabs: ReceiptTab[]; activeId: string; disabled: boolean; canCreate: boolean; onPick: (id: string) => void; onNew: () => void; onClose: (id: string) => void }) {
  const active = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Scroll only the horizontal list: scrollIntoView would also move the phone's page.
    const button = active.current, viewport = list.current;
    if (!button || !viewport) return;
    const start = button.offsetLeft, end = start + button.offsetWidth + 28;
    if (start < viewport.scrollLeft) viewport.scrollLeft = start;
    else if (end > viewport.scrollLeft + viewport.clientWidth) viewport.scrollLeft = end - viewport.clientWidth;
  }, [activeId]);
  return <nav className="cs-check-switcher" aria-label="Переключение чеков">
    <div className="cs-check-list" ref={list}>
      {tabs.map(tab => <div key={tab.id} className={`cs-check-tab${tab.id === activeId ? ' is-active' : ''}`}>
        <button type="button" ref={tab.id === activeId ? active : undefined} aria-current={tab.id === activeId ? 'page' : undefined} disabled={disabled} onClick={() => onPick(tab.id)} aria-label={`Открыть ${tab.label}${tab.id === activeId ? ', текущий' : ''}`}>
          <strong>{tab.label}{tab.returning ? ' · возврат' : ''}</strong>
          <small>{tab.quantity ? `${tab.quantity} шт.` : 'Пустой чек'}{tab.total !== undefined ? ` · ${formatMinor(tab.total)} смн.` : ''}</small>
          {tab.customerName && <small className="cs-check-customer">{tab.customerName}</small>}
        </button>
        <button type="button" className="cs-close-check" aria-label={`Закрыть ${tab.label}`} title="Закрыть чек" disabled={disabled} onClick={() => onClose(tab.id)}>×</button>
      </div>)}
    </div>
    <button type="button" className="cs-create-check" disabled={disabled || !canCreate} onClick={onNew} title="Новый чек (F6)">+ Новый</button>
  </nav>;
}
