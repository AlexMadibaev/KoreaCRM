export type PosStore = { id: string; name: string; code: string };
export type PosProduct = { id: string; name: string; sku: string; brandId: string | null; brandName?: string | null; categoryId: string | null; status: string; barcodes: { value: string }[] };
export type PosStock = { productId: string; quantity: number; reservedQuantity: number };
export type PosSettings = { active: boolean; priceMinor: number | null } | null;
export type PosCustomer = { id: string; firstName: string; lastName: string | null; phone: string; discountPercent: string; bonusBalanceMinor: string; debtBalanceMinor?: string };
export type PosPaymentMethod = { id: string; code: string; name: string; kind: 'CASH' | 'CARD' | 'QR' | 'TRANSFER' | 'BONUS' | 'DEBT' | 'GIFT_CARD' | 'CUSTOM'; active: boolean; system?: boolean; sortOrder?: number };
export type PosShift = { employeeShiftId?: string; employeeId?: string; employeeName?: string; personalOpenedAt?: string; id: string; deviceId: string; status: 'OPEN' | 'CLOSED'; expectedCashMinor: string };
export type PosReturn = { id: string; operationId: string; amountMinor: string; reason: string; createdAt: string; cashShiftId: string; items: { id: string; saleItemId: string; quantity: number; amountMinor: string }[]; payments?: { id: string; paymentId: string | null; amountMinor: string; paymentMethod: PosPaymentMethod }[] };
export type PosSale = { id: string; number: string; status?: 'COMPLETED' | 'VOIDED'; returns: PosReturn[]; totalMinor: string; discountMinor: string; createdAt: string; store: { name: string; code: string; address: string | null; phone: string | null }; employee: { name: string }; seller?: { id: string; name: string } | null; comment?: string | null; items: { id: string; quantity: number; priceMinor: string; discountMinor: string; totalMinor: string; product: { name: string; sku: string } }[]; payments: { id: string; amountMinor: string; paymentMethod: PosPaymentMethod }[]; customer: PosCustomer | null };
export type PosLastClosedShift = { id: string; closedAt: string | null; closingCashMinor: string } | null;
export type PosCashOperationType = 'DEPOSIT' | 'WITHDRAWAL' | 'EXPENSE' | 'CORRECTION';
export type PosMethodTotal = { paymentMethodId: string; name: string; kind: PosPaymentMethod['kind']; amountMinor: string };
export type PosShiftReport = { personal?: boolean; cashShiftId?: string;
  reward?: { employeeId: string; employeeName: string; earnedMinor: string; payableMinor: string; paidMinor: string; balanceMinor: string };
  shift: { id: string; deviceId: string; status: 'OPEN' | 'CLOSED'; openedAt: string; closedAt: string | null; openedBy: string; closedBy: string | null; store: { name: string; address: string | null }; openingCashMinor: string; openingVarianceMinor: string; openingComment: string | null; expectedCashMinor: string; actualCashMinor: string | null; closingCashMinor?: string | null; closingVarianceMinor: string; closingComment: string | null };
  sales: { count: number; subtotalMinor: string; discountMinor: string; totalMinor: string; debtMinor: string; byMethod: PosMethodTotal[]; bySeller?: { sellerId: string; name: string; count: number; totalMinor: string }[] };
  returns: { count: number; amountMinor: string; byMethod: PosMethodTotal[]; receiptlessCount?: number; receiptlessMinor?: string };
  customerPayments: { count: number; amountMinor: string; byMethod: PosMethodTotal[] };
  cash: { openingMinor: string; salesMinor: string; customerPaymentsMinor: string; refundsMinor: string; depositsMinor: string; withdrawalsMinor: string; expensesMinor: string; correctionsMinor: string; expectedMinor: string };
  operations: { id: string; type: PosCashOperationType; amountMinor: string; sourceType: string; comment: string | null; createdAt: string; employee: string }[];
};
export type PosPage<T> = { items: T[]; total: number; page: number; limit: number };
export type WebPosContext = {
  stores: (PosStore & { hasOpenShift: boolean; hasOwnOpenShift: boolean })[];
  selectedStoreId: string | null;
};
export type PosPasswordContext = WebPosContext & { launchToken: string };

export type PosEmployeeShiftContext = { current: PosShift | null; drawer: { id: string; expectedCashMinor: string; shared: boolean } | null; openingCashMinor: string; conflictingDrawers: boolean };
