'use client';

import { useState } from 'react';
import { Monitor, X } from 'lucide-react';
import { api } from '../lib/api';

export function WebPosButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function open() {
    // Open during the click so popup blockers do not reject the asynchronous login.
    const popup = window.open('about:blank', '_blank');
    if (!popup) { setError('Разрешите открытие новой вкладки для веб-кассы.'); return; }
    popup.opener = null;
    setBusy(true); setError('');
    try {
      const { launchToken } = await api<{ launchToken: string }>('/auth/web-pos-launch', { method: 'POST' });
      if (!popup.closed) popup.location.replace(`${window.location.origin}/pos/?open=${crypto.randomUUID()}#launch=${encodeURIComponent(launchToken)}`);
    } catch (caught) {
      popup.close();
      setError(caught instanceof Error ? caught.message : 'Не удалось открыть кассу. Попробуйте ещё раз.');
    } finally { setBusy(false); }
  }
  return <>
    <button type="button" className="ks-button ks-button--secondary crm-pos-web" disabled={busy} onClick={() => void open()} aria-label="Веб-касса (в новой вкладке)" title="Веб-касса">
      <Monitor size={16} aria-hidden /><span>{busy ? 'Открываем…' : 'Веб-касса'}</span>
    </button>
    {error && <div className="crm-pos-launch-error" role="alert"><span>{error}</span><button type="button" className="ks-button ks-button--ghost ks-button--icon" onClick={() => setError('')} aria-label="Закрыть сообщение"><X size={18} aria-hidden /></button></div>}
  </>;
}
