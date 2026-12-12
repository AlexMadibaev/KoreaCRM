type QueuedSale = { status: string; payloadJson: string };
type SalePayload = { cashShiftId?: string; employeeShiftId?: string; payments?: { paymentMethodId: string; amountMinor: string }[] };

export function saleBelongsToShift(sale: SalePayload, shiftId: string, employeeShiftId?: string) {
  return sale.cashShiftId === shiftId && (!employeeShiftId || sale.employeeShiftId === employeeShiftId);
}

function unsentShiftSales(shiftId: string, employeeShiftId: string | undefined, queuedSales: QueuedSale[]) {
  return queuedSales.flatMap(entry => {
    if (entry.status === 'SYNCED') return [];
    try {
      const sale = JSON.parse(entry.payloadJson) as SalePayload;
      return sale && saleBelongsToShift(sale, shiftId, employeeShiftId) ? [sale] : [];
    } catch { return []; }
  });
}

export function hasUnsentShiftSales(shiftId: string, employeeShiftId: string | undefined, queuedSales: QueuedSale[]) {
  return unsentShiftSales(shiftId, employeeShiftId, queuedSales).length > 0;
}

export function projectShiftCash(expectedCashMinor: string, shiftId: string, cashMethodIds: string[], queuedSales: QueuedSale[], employeeShiftId?: string) {
  const cashMethods = new Set(cashMethodIds);
  let queuedCashMinor = 0n;
  for (const sale of unsentShiftSales(shiftId, employeeShiftId, queuedSales)) {
    if (!Array.isArray(sale.payments)) continue;
    for (const payment of sale.payments) {
      if (cashMethods.has(payment.paymentMethodId) && /^(0|[1-9]\d*)$/.test(payment.amountMinor)) queuedCashMinor += BigInt(payment.amountMinor);
    }
  }
  return { expectedCashMinor: BigInt(expectedCashMinor) + queuedCashMinor, queuedCashMinor };
}
