import { BarcodeFormat } from '@zxing/library';

export type CameraPurpose = 'cashier' | 'product' | 'gift';
export const cameraFormats = (purpose: CameraPurpose) => purpose === 'product'
  ? [BarcodeFormat.EAN_13, BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E, BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.ITF, BarcodeFormat.DATA_MATRIX, BarcodeFormat.QR_CODE]
  : [BarcodeFormat.QR_CODE, BarcodeFormat.EAN_13];

export function cameraUnavailable(secure: boolean, available: boolean): string {
  if (!secure) return 'Камера доступна только по HTTPS. Откройте защищённый адрес кассы или введите штрихкод вручную.';
  if (!available) return 'Браузер не поддерживает камеру. Используйте Safari или Chrome либо введите штрихкод вручную.';
  return '';
}

export function cameraError(caught: unknown): string {
  const name = caught && typeof caught === 'object' && 'name' in caught ? caught.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') return 'Доступ к камере запрещён. Разрешите его в настройках этого сайта, затем нажмите «Повторить». Код можно ввести вручную.';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return 'Камера не найдена. Введите штрихкод вручную.';
  if (name === 'NotReadableError' || name === 'TrackStartError') return 'Камера занята другим приложением. Закройте его и повторите попытку.';
  return 'Не удалось включить камеру. Проверьте разрешение браузера или введите код вручную.';
}
