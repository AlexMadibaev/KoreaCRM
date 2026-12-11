import type { createApiClient } from '@koreacrm/api-client';
import type { PosStore } from '@koreacrm/types';

export type CabinetPosBoot = { apiUrl: string; deviceId: string; store: PosStore; client: ReturnType<typeof createApiClient> };

export function webPosLaunchToken(hash: string): string | null {
  const token = new URLSearchParams(hash.replace(/^#/, '')).get('launch');
  return token && /^[a-zA-Z0-9_-]{43}$/.test(token) ? token : null;
}

export function webPosDeviceId(storage: Pick<Storage, 'getItem' | 'setItem'>, apiUrl: string, storeId: string, uuid: () => string): string {
  const key = `koreacrm-web-pos-device-v1:${apiUrl}:${storeId}`;
  const saved = storage.getItem(key);
  if (saved && /^POS-WEB-[0-9a-f-]{36}$/i.test(saved)) return saved;
  const deviceId = `POS-WEB-${uuid()}`;
  storage.setItem(key, deviceId);
  return deviceId;
}
