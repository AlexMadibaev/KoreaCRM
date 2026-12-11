import { lazy, Suspense, useCallback, useRef, useState } from 'react';
import { Modal } from './cloud-ui';
import type { CameraPurpose } from './camera-options';

const CameraCodeScanner = lazy(() => import('./camera-code-scanner').then(module => ({ default: module.CameraCodeScanner })));

export function CameraScanDialog({ purpose, onDetected, onClose }: { purpose: Exclude<CameraPurpose, 'cashier'>; onDetected: (code: string) => void; onClose: () => void }) {
  const [manual, setManual] = useState('');
  const detectedRef = useRef(onDetected);
  detectedRef.current = onDetected;
  const once = useRef(false);
  const detected = useCallback((value: string) => {
    const code = value.trim();
    if (!code || once.current) return;
    once.current = true;
    detectedRef.current(code);
  }, []);
  return <Modal title={purpose === 'product' ? 'Сканировать товар' : 'Сканировать гифт-карту'} onClose={onClose} className="cs-camera-modal" width={540}>
    <Suspense fallback={<p role="status">Включаем камеру…</p>}><CameraCodeScanner purpose={purpose} onDetected={detected} onClose={onClose} /></Suspense>
    <form onSubmit={event => { event.preventDefault(); detected(manual); }} className="cs-manual-code">
      <label>Или введите код вручную<input aria-label={purpose === 'product' ? 'Штрихкод товара' : 'Код гифт-карты'} inputMode={purpose === 'product' ? 'numeric' : 'text'} autoComplete="off" spellCheck={false} maxLength={128} value={manual} onChange={event => setManual(event.target.value)} /></label>
      <button type="submit" className="cs-action is-primary" disabled={!manual.trim()}>{purpose === 'product' ? 'Добавить в чек' : 'Проверить гифт-карту'}</button>
    </form>
  </Modal>;
}
