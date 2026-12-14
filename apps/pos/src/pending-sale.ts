export const pendingSaleKey = 'koreacrm-pos-pending-sale-v1';

export type SaleRequest = {
  operationId: string;
  deviceId: string;
  cashShiftId?: string;
  employeeShiftId?: string;
  customerId?: string;
  sellerId?: string;
  comment?: string;
  manualDiscount?: boolean;
  items: { productId: string; quantity: number; priceMinor: string; discountMinor: string }[];
  payments: { paymentMethodId: string; amountMinor: string; reference?: string }[];
};

export type PendingSale = {
  storeId: string;
  request: SaleRequest;
  giftPayment?: { apiUrl: string; userId: string; changeMinor: string };
};

type PendingStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function readPendingSale(storage: Pick<Storage, 'getItem'>): PendingSale | null {
  try {
    const raw = storage.getItem(pendingSaleKey);
    return raw ? JSON.parse(raw) as PendingSale : null;
  } catch {
    return null;
  }
}

export function savePendingSale(storage: PendingStorage, attempt: PendingSale) {
  storage.setItem(pendingSaleKey, JSON.stringify(attempt));
}

export function removePendingSale(storage: PendingStorage, operationId: string) {
  if (readPendingSale(storage)?.request.operationId === operationId) storage.removeItem(pendingSaleKey);
}

// These checks in SalesService happen after the operation ID lookup. A matching
// committed sale returns before any of them, so these replies permit editing a declined sale.
const saleRejectionsAfterLookup = new Map<number, ReadonlySet<string>>([
  [400, new Set([
    'Line discount exceeds line price',
    'Sale amount exceeds database range',
    'Payment method is unavailable',
    'Payment amount must be positive',
    'Гифт-карты пока не принимаются в этом магазине',
    'Отсканируйте QR-код гифт-карты',
    'Payments must equal sale total',
    'Customer is required for debt sale',
    'Bonus payments are disabled in discount mode',
    'Customer is required for bonus payment',
    'Cash shift is required for cash sales',
  ])],
  [403, new Set(['Ручная скидка недоступна этому сотруднику', 'Manual discount exceeds limit'])],
  [404, new Set(['Active store not found', 'Customer not found', 'Product not found'])],
  [409, new Set([
    'POS device is not active in this store',
    'Customer bonus balance is insufficient',
    'Device has no matching open cash shift',
    'Для продажи откройте свою личную смену.',
    'Гифт-карта не найдена',
    'Гифт-карта заблокирована',
    'Срок действия гифт-карты истёк',
    'На гифт-карте не осталось денег',
    'На гифт-карте недостаточно денег',
  ])],
]);

export function isDefiniteSaleRejection(status: number, message: string, giftPayment: boolean) {
  if (!giftPayment) return status >= 400 && status < 500 && status !== 401 && status !== 403;
  return saleRejectionsAfterLookup.get(status)?.has(message) ?? false;
}
