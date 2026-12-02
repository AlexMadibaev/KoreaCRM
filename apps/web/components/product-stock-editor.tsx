'use client';

import { TypedInput } from '@koreacrm/ui';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';

type Store = { id: string; name: string };
type Overview = { stores: Store[]; items: { id: string; unit: string; stock: Record<string, number> }[] };
const reasons = ['Товара нет в магазине', 'Пересчёт на полке', 'Товар испорчен или потерян'];

/** Stock per store on the product card, with a way to set the counted quantity, e.g. 0 when the item is gone. */
export function ProductStockEditor({ productId, canAdjust }: { productId: string; canAdjust: boolean }) {
  const [stores, setStores] = useState<Store[]>([]);
  const [stock, setStock] = useState<Record<string, number>>({});
  const [unit, setUnit] = useState('шт');
  const [editing, setEditing] = useState<string | null>(null);
  const [quantity, setQuantity] = useState('0');
  const [reason, setReason] = useState(reasons[0]!);
  const [operationId, setOperationId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const overview = await api<Overview>(`/products-overview?productId=${encodeURIComponent(productId)}&limit=1`);
    const item = overview.items.find(value => value.id === productId);
    setStores(overview.stores); setStock(item?.stock ?? {}); setUnit(item?.unit === 'pcs' || !item ? 'шт' : item.unit);
  }, [productId]);
  useEffect(() => { load().catch(caught => setError(caught instanceof Error ? caught.message : 'Не удалось загрузить остатки')); }, [load]);
  // A changed form is a new operation; an unchanged one keeps its id so a retry after a network error is not applied twice.
  useEffect(() => { setOperationId(crypto.randomUUID()); }, [editing, quantity, reason]);

  function open(storeId: string, zero: boolean) {
    setEditing(storeId); setQuantity(zero ? '0' : String(Math.max(stock[storeId] ?? 0, 0))); setReason(reasons[0]!); setError(''); setNotice('');
  }
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!editing) return;
    const counted = Number(quantity);
    if (!/^\d+$/.test(quantity) || !Number.isSafeInteger(counted)) { setError('Укажите количество целым числом от 0.'); return; }
    if (reason.trim().length < 3) { setError('Укажите причину не короче 3 символов.'); return; }
    setBusy(true); setError('');
    try {
      const store = stores.find(value => value.id === editing);
      const result = await api<{ quantity: number; changed: boolean }>(`/stores/${editing}/stock/counts`, { method: 'POST', body: JSON.stringify({ operationId, productId, quantity: counted, expectedQuantity: stock[editing] ?? 0, comment: reason.trim() }) });
      setStock(current => ({ ...current, [editing]: result.quantity }));
      setNotice(result.changed ? `Остаток в магазине «${store?.name ?? ''}» теперь ${result.quantity} ${unit}.` : 'Остаток не изменился.');
      setEditing(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Не удалось изменить остаток');
      await load().catch(() => undefined);
    } finally { setBusy(false); }
  }

  if (!stores.length) return null;
  return <section className="crm-panel crm-product-stock" aria-labelledby="product-stock-title">
    <div className="crm-product-section-head"><span className="crm-eyebrow">СКЛАД</span><h2 id="product-stock-title">Остатки по магазинам</h2>{canAdjust && <p>Если товара нет на полке, обнулите остаток. Изменение попадёт в журнал как корректировка остатка.</p>}</div>
    <ul className="crm-product-stock-list">{stores.map(store => {
      const value = stock[store.id] ?? 0;
      return <li key={store.id}>
        <div className="crm-product-stock-row">
          <span>{store.name}</span>
          <strong className={value <= 0 ? 'is-empty' : ''}>{value} {unit}</strong>
          {canAdjust && editing !== store.id && <span className="crm-product-stock-actions">
            {value !== 0 && <button type="button" className="ks-button ks-button--ghost ks-button--sm ks-button--danger-text" onClick={() => open(store.id, true)}>Обнулить</button>}
            <button type="button" className="ks-button ks-button--secondary ks-button--sm crm-outline-button" onClick={() => open(store.id, false)}>Изменить</button>
          </span>}
        </div>
        {editing === store.id && <form className="crm-product-stock-form" onSubmit={save}>
          <p>Сейчас в системе {value} {unit}. Укажите, сколько на самом деле в магазине.</p>
          <label>Фактическое количество<TypedInput autoFocus type="number" inputMode="numeric" min={0} step={1} value={quantity} onChange={event => setQuantity(event.target.value)} disabled={busy} /></label>
          <label>Причина<input list="stock-reasons" maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} disabled={busy} /><datalist id="stock-reasons">{reasons.map(item => <option key={item} value={item} />)}</datalist></label>
          <div className="crm-product-stock-actions">
            <button type="button" className="ks-button ks-button--secondary crm-outline-button" disabled={busy} onClick={() => { setEditing(null); setError(''); }}>Отмена</button>
            <button type="submit" className="ks-button ks-button--primary crm-primary-button" disabled={busy}>{busy ? 'Сохраняем…' : `Сохранить: ${quantity || 0} ${unit}`}</button>
          </div>
        </form>}
      </li>;
    })}</ul>
    {error && <p role="alert" className="crm-alert">{error}</p>}
    {notice && <p role="status" className="crm-product-stock-notice">{notice}</p>}
  </section>;
}
