import { useEffect, useRef, useState } from 'react';
import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser';
import { DecodeHintType } from '@zxing/library';
import { cameraError, cameraFormats, cameraUnavailable, type CameraPurpose } from './camera-options';

export function CameraCodeScanner({ onDetected, onClose, purpose = 'cashier' }: { onDetected: (code: string) => void; onClose: () => void; purpose?: CameraPurpose }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const unavailable = cameraUnavailable(window.isSecureContext, Boolean(navigator.mediaDevices?.getUserMedia));
    if (unavailable) { setError(unavailable); return; }
    setError('');
    let cancelled = false;
    let detected = false;
    let controls: IScannerControls | undefined;
    let stream: MediaStream | undefined;
    const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, cameraFormats(purpose)]]);
    const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 180 });

    const start = async () => {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      if (cancelled) { stream.getTracks().forEach(track => track.stop()); return; }
      const activeControls = await reader.decodeFromStream(stream, video, (result, _error, scannerControls) => {
        if (!result || cancelled || detected) return;
        detected = true;
        scannerControls.stop();
        stream?.getTracks().forEach(track => track.stop());
        onDetected(result.getText());
      });
      if (cancelled || detected) activeControls.stop();
      else controls = activeControls;
    };
    void start().catch(caught => { if (!cancelled) { stream?.getTracks().forEach(track => track.stop()); setError(cameraError(caught)); } });

    return () => {
      cancelled = true;
      controls?.stop();
      stream?.getTracks().forEach(track => track.stop());
      if (video.srcObject instanceof MediaStream) video.srcObject.getTracks().forEach(track => track.stop());
      video.srcObject = null;
    };
  }, [onDetected, purpose, attempt]);

  return <div className="camera-scanner">
    <div className="camera-viewfinder"><video ref={videoRef} autoPlay muted playsInline aria-label={purpose === 'product' ? 'Камера для считывания штрихкода товара' : purpose === 'gift' ? 'Камера для считывания гифт-карты' : 'Камера для считывания кода кассира'} /><span aria-hidden="true" className="camera-target" /></div>
    <p className="scan-hint">{purpose === 'product' ? 'Наведите заднюю камеру на штрихкод товара. После считывания он добавится в текущий чек.' : purpose === 'gift' ? 'Наведите камеру на QR-код гифт-карты.' : 'Покажите камере код кассира. Вход выполнится автоматически.'}</p>
    {error && <p role="alert" className="error">{error}</p>}
    {error && <button type="button" onClick={() => setAttempt(value => value + 1)}>Повторить</button>}
    <button type="button" onClick={onClose}>Закрыть камеру</button>
  </div>;
}
