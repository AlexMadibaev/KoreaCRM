import type { PosMethodTotal, PosShiftReport } from '@koreacrm/types';
import { formatMinor } from './calculations.ts';

export const cashOperationLabels: Record<string, string> = { DEPOSIT: 'Внесение', WITHDRAWAL: 'Изъятие', EXPENSE: 'Расход', CORRECTION: 'Корректировка' };

// Difference between counted and expected cash; negative means a shortage.
export function cashVariance(countedMinor: string, expectedMinor: string): bigint | null {
  if (!/^\d+$/.test(countedMinor) || !/^-?\d+$/.test(expectedMinor)) return null;
  return BigInt(countedMinor) - BigInt(expectedMinor);
}

export function varianceLabel(variance: bigint): string {
  if (variance === 0n) return 'Совпадает';
  return variance < 0n ? `Недостача ${formatMinor(-variance)}` : `Излишек ${formatMinor(variance)}`;
}

const methodRows = (rows: PosMethodTotal[]) => rows.map(row => `  ${row.name}: ${formatMinor(row.amountMinor)}`);

/** Plain text lines of the X/Z report, used for the receipt printer. */
export function shiftReportLines(report: PosShiftReport): string[] {
  const { shift, sales, returns, customerPayments, cash } = report;
  if (report.personal) return [
    'ЛИЧНАЯ СМЕНА СОТРУДНИКА', shift.openedBy, shift.store.name,
    shift.status === 'CLOSED' ? 'Завершена' : 'Работает',
    `Открыта: ${new Date(shift.openedAt).toLocaleString('ru-RU')}`,
    ...(shift.closedAt ? [`Завершена: ${new Date(shift.closedAt).toLocaleString('ru-RU')}`] : []),
    `Мои продажи: ${sales.count} на ${formatMinor(sales.totalMinor)}`, ...methodRows(sales.byMethod),
    `Возвраты: ${formatMinor(returns.amountMinor)}`,
    `Погашение долгов: ${formatMinor(customerPayments.amountMinor)}`,
    `Общий остаток магазина${shift.status === 'CLOSED' ? ' при завершении' : ''}: ${formatMinor(cash.expectedMinor)}`,
    ...(report.reward ? [`Начислено по чекам: ${formatMinor(report.reward.earnedMinor)}`, `${shift.status === 'CLOSED' ? 'Выплачено' : 'Личный баланс к выплате'}: ${formatMinor(shift.status === 'CLOSED' ? report.reward.paidMinor : report.reward.payableMinor)}`] : []),
    'Денежный ящик общий для магазина.',
  ];
  const closed = shift.status === 'CLOSED';
  const closingVariance = BigInt(shift.closingVarianceMinor);
  const openingVariance = BigInt(shift.openingVarianceMinor);
  return [
    closed ? 'Z-ОТЧЁТ (СМЕНА ЗАКРЫТА)' : 'X-ОТЧЁТ (СМЕНА ОТКРЫТА)',
    shift.store.name,
    `Касса: ${shift.deviceId}`,
    `Открыл: ${shift.openedBy} ${new Date(shift.openedAt).toLocaleString('ru-RU')}`,
    closed && shift.closedAt ? `Закрыл: ${shift.closedBy ?? ''} ${new Date(shift.closedAt).toLocaleString('ru-RU')}` : `Время отчёта: ${new Date().toLocaleString('ru-RU')}`,
    '--------------------------------',
    `Продажи: ${sales.count} на ${formatMinor(sales.totalMinor)}`,
    `  Скидки: ${formatMinor(sales.discountMinor)}`,
    ...methodRows(sales.byMethod),
    `  В долг выдано: ${formatMinor(sales.debtMinor)}`,
    ...(sales.bySeller ?? []).map(row => `  ${row.name}: ${row.count} на ${formatMinor(row.totalMinor)}`),
    `Возвраты: ${returns.count} на ${formatMinor(returns.amountMinor)}`,
    ...(returns.receiptlessCount ? [`  в т.ч. без чека: ${returns.receiptlessCount} на ${formatMinor(returns.receiptlessMinor ?? '0')}`] : []),
    ...methodRows(returns.byMethod),
    `Погашение долгов: ${customerPayments.count} на ${formatMinor(customerPayments.amountMinor)}`,
    ...methodRows(customerPayments.byMethod),
    '--------------------------------',
    'НАЛИЧНЫЕ В КАССЕ',
    `  На начало: ${formatMinor(cash.openingMinor)}`,
    `  Продажи: +${formatMinor(cash.salesMinor)}`,
    `  Погашение долгов: +${formatMinor(cash.customerPaymentsMinor)}`,
    `  Возвраты: ${formatMinor(cash.refundsMinor)}`,
    `  Внесения: +${formatMinor(cash.depositsMinor)}`,
    `  Изъятия: ${formatMinor(cash.withdrawalsMinor)}`,
    ...(cash.expensesMinor !== '0' ? [`  Расходы: ${formatMinor(cash.expensesMinor)}`] : []),
    ...(cash.correctionsMinor !== '0' ? [`  Корректировки: ${formatMinor(cash.correctionsMinor)}`] : []),
    `  ${closed ? 'Итого' : 'Сейчас'}: ${formatMinor(cash.expectedMinor)}`,
    ...(openingVariance !== 0n ? [`При открытии: ${varianceLabel(openingVariance)}`, shift.openingComment ? `  ${shift.openingComment}` : ''] : []),
    ...(closed ? [`Пересчёт до выплаты: ${formatMinor(shift.actualCashMinor ?? '0')} (${varianceLabel(closingVariance)})`, shift.closingComment ? `  ${shift.closingComment}` : ''] : []),
    ...(report.reward ? [`Вознаграждение: ${report.reward.employeeName}`, `${closed ? 'Выплачено' : 'К выплате'}: ${formatMinor(closed ? report.reward.paidMinor : report.reward.payableMinor)}`, ...(closed ? [`Остаток следующей смене: ${formatMinor(shift.closingCashMinor ?? cash.expectedMinor)}`] : [])] : []),
  ].filter(Boolean);
}
