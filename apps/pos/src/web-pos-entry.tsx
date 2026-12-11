import { useCallback, useEffect, useState } from 'react';
import { createApiClient } from '@koreacrm/api-client';
import type { PosStore, WebPosContext } from '@koreacrm/types';
import { App } from './app';
import { saveStoreConnection } from './store-connection';
import { webPosDeviceId, type CabinetPosBoot } from './web-pos-launch';
import { posStoreView } from './pos-store-label';

const apiUrl = `${window.location.origin}/api`;

export function WebPosEntry({ launchToken }: { launchToken: string }) {
  const [context, setContext] = useState<WebPosContext | null>(null);
  const [boot, setBoot] = useState<CabinetPosBoot | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);

  const connect = useCallback(async (store: PosStore) => {
    setBusy(true); setError('');
    try {
      const pending = localStorage.getItem('koreacrm-pos-pending-sale-v1');
      if (pending && (JSON.parse(pending) as { storeId?: string }).storeId !== store.id) throw new Error('Сначала отправьте незавершённую продажу прежнего магазина.');
      const deviceId = webPosDeviceId(localStorage, apiUrl, store.id, () => crypto.randomUUID());
      const client = createApiClient(apiUrl, deviceId);
      await client.loginFromCabinet(launchToken, store.id);
      saveStoreConnection(localStorage, apiUrl, store);
      localStorage.setItem('koreacrm-pos-api-url-v1', apiUrl);
      setBoot({ apiUrl, deviceId, store, client });
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Не удалось подключить кассу.'); }
    finally { setBusy(false); }
  }, [launchToken]);

  useEffect(() => {
    let active = true;
    void createApiClient(apiUrl, '').webPosContext(launchToken).then(async value => {
      if (!active) return;
      const stores = value.stores.map(posStoreView);
      setContext({ ...value, stores });
      if (!value.stores.length) throw new Error('Нет доступного действующего магазина. Обратитесь к администратору.');
      const selected = stores.find(store => store.id === value.selectedStoreId);
      if (selected) await connect(selected);
      else setBusy(false);
    }).catch(caught => { if (active) { setError(caught instanceof Error ? caught.message : 'Не удалось определить магазин.'); setBusy(false); } });
    return () => { active = false; };
  }, [launchToken, connect]);

  if (boot) return <App cabinetLaunch={boot} />;
  return <main className="web-pos-entry"><section className="panel" aria-busy={busy}>
    <img src={`${import.meta.env.BASE_URL}koreacrm-logo.svg`} alt="Korea Secret" />
    <h1>{busy ? 'Открываем кассу…' : error ? 'Не удалось открыть кассу' : 'Выберите магазин'}</h1>
    {!error && <p>{busy ? 'Определяем магазин и проверяем вход из личного кабинета.' : 'Доступно несколько магазинов. Выберите, где будете работать.'}</p>}
    {!busy && !error && <div className="web-pos-store-list">{context?.stores.map(store => <button type="button" key={store.id} className="ks-button ks-button--secondary" onClick={() => void connect(store)}>
      <strong>{store.name}</strong><span>{store.hasOwnOpenShift ? 'Ваша смена открыта' : store.hasOpenShift ? 'Есть открытая смена' : 'Нет открытой смены'}</span>
    </button>)}</div>}
    {error && <p role="alert">{error}</p>}
    {error && <a className="ks-button ks-button--primary" href="/dashboard">Вернуться в личный кабинет</a>}
  </section></main>;
}
