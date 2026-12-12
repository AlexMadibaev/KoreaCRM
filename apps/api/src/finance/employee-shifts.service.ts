import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AccessContext } from '../auth/policy';
import { DatabaseService } from '../database.service';
import { FinanceService } from './finance.service';

const relations = { employee: { select: { name: true } }, cashShift: true } as const;
type Personal = Prisma.EmployeeShiftGetPayload<{ include: typeof relations }>;
const minor = (value: Prisma.Decimal | null | undefined) => value?.toString() ?? '0';

@Injectable()
export class EmployeeShiftsService {
  constructor(private readonly db: DatabaseService, private readonly finance: FinanceService) {}

  private async transaction<T>(action: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < 4; attempt++) {
      try { return await this.db.$transaction(action, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }); }
      catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2002', 'P2034'].includes(error.code) && attempt < 3) continue;
        throw error;
      }
    }
    throw new ConflictException('Повторите операцию со сменой.');
  }

  private currentView(shift: Personal) {
    return { id: shift.cashShiftId, deviceId: shift.cashShift.deviceId, status: shift.status, expectedCashMinor: minor(shift.cashShift.expectedCashMinor), employeeShiftId: shift.id, employeeId: shift.employeeId, employeeName: shift.employee.name, personalOpenedAt: shift.openedAt };
  }

  async context(storeId: string, employeeId: string) {
    const [current, drawers, last] = await Promise.all([
      this.db.employeeShift.findFirst({ where: { storeId, employeeId, status: 'OPEN' }, include: relations }),
      this.db.cashShift.findMany({ where: { storeId, status: 'OPEN', archivedAt: null }, orderBy: { openedAt: 'desc' } }),
      this.db.cashShift.findFirst({ where: { storeId, status: 'CLOSED', archivedAt: null }, orderBy: { closedAt: 'desc' } }),
    ]);
    const drawer = drawers.find(value => value.sharedDrawer) ?? (drawers.length === 1 ? drawers[0] : null);
    return { current: current ? this.currentView(current) : null, drawer: drawer ? { id: drawer.id, expectedCashMinor: minor(drawer.expectedCashMinor), shared: drawer.sharedDrawer } : null, openingCashMinor: minor(last?.closingCashMinor), conflictingDrawers: !drawer && drawers.length > 1 };
  }

  async open(storeId: string, input: { deviceId: string; openingCashMinor: string; comment?: string; expectedLegacyShiftIds?: string[] }, employeeId: string) {
    return this.transaction(async tx => {
      if (!await tx.store.findFirst({ where: { id: storeId, deletedAt: null, status: 'ACTIVE' } })) throw new NotFoundException('Store not found');
      if (input.expectedLegacyShiftIds) {
        const actual = await tx.cashShift.findMany({ where: { storeId, status: 'OPEN', archivedAt: null }, select: { id: true, sharedDrawer: true } });
        const wanted = [...new Set(input.expectedLegacyShiftIds)].sort();
        if (wanted.length !== input.expectedLegacyShiftIds.length || actual.some(row => row.sharedDrawer) || JSON.stringify(actual.map(row => row.id).sort()) !== JSON.stringify(wanted)) throw new ConflictException('Открытые смены изменились после плана перехода. Создайте новый план.');
      }
      const sharedState = await tx.cashShift.findMany({ where: { storeId, status: 'OPEN', archivedAt: null }, select: { sharedDrawer: true } });
      if (sharedState.filter(row => row.sharedDrawer).length > 1 || sharedState.some(row => row.sharedDrawer) && sharedState.some(row => !row.sharedDrawer)) throw new ConflictException('В магазине одновременно открыты общий и старые денежные ящики. Нужна сверка управляющего.');
      const existing = await tx.employeeShift.findFirst({ where: { storeId, employeeId, status: 'OPEN' }, include: relations });
      if (existing) return this.currentView(existing);
      let drawers = await tx.cashShift.findMany({ where: { storeId, status: 'OPEN', archivedAt: null }, orderBy: [{ openedAt: 'asc' }, { id: 'asc' }] });
      const resumedOwners: { employeeId: string; deviceId: string; openedAt: Date }[] = [];
      let drawer = drawers.find(value => value.sharedDrawer);
      if (!drawer) {
        if (drawers.length > 1) {
          const candidates = await tx.cashShift.findMany({ where: { id: { in: drawers.map(row => row.id) } }, include: { _count: { select: { sales: true, operations: true, saleReturns: true, receiptlessReturns: true, orderPayments: true, rewardPayouts: true } } }, orderBy: [{ openedAt: 'asc' }, { id: 'asc' }] });
          const empty: string[] = [];
          for (const row of candidates) if (row.openingCashMinor.isZero() && row.expectedCashMinor.isZero() && Object.values(row._count).every(count => count === 0) && !await tx.customerPayment.count({ where: { cashShiftId: row.id } })) empty.push(row.id);
          const meaningful = candidates.filter(row => !empty.includes(row.id));
          if (meaningful.length > 1) throw new ConflictException('В магазине несколько старых кассовых смен с деньгами или документами. Управляющему нужно сверить их в ЛК.');
          const chosen = meaningful[0] ?? candidates[0]!;
          for (const row of candidates) if (row.id !== chosen.id) {
            // Only zero, document-free drawers are consolidated. Their employee work
            // periods are resumed below; no reward is paid or cash duplicated.
            resumedOwners.push({ employeeId: row.openedById, deviceId: row.deviceId, openedAt: row.openedAt });
            await tx.cashShift.update({ where: { id: row.id }, data: { status: 'CLOSED', closedById: employeeId, closedAt: new Date(), actualCashMinor: '0', closingCashMinor: '0', closingComment: 'Пустая старая касса объединена с общим денежным ящиком' } });
            await tx.auditLog.create({ data: { userId: employeeId, action: 'EMPTY_LEGACY_SHIFT_CONSOLIDATED', entityType: 'CashShift', entityId: row.id, newValue: { sharedCashShiftId: chosen.id, moneyChanged: false, rewardPaid: false } } });
          }
          drawers = [chosen];
        }
        if (drawers[0]) {
          // Adopt the existing balance once. Never copy it into every employee's shift.
          drawer = await tx.cashShift.update({ where: { id: drawers[0].id }, data: { sharedDrawer: true } });
          const resumed = await tx.employeeShift.create({ data: { storeId, cashShiftId: drawer.id, employeeId: drawer.openedById, openedDeviceId: drawer.deviceId, openedAt: drawer.openedAt } });
          await tx.employeeShiftLegacyBinding.create({ data: { storeId, cashShiftId: drawer.id, deviceId: drawer.deviceId, employeeId: drawer.openedById, employeeShiftId: resumed.id } });
          const own = { cashShiftId: drawer.id, employeeId: drawer.openedById, employeeShiftId: null };
          await tx.sale.updateMany({ where: own, data: { employeeShiftId: resumed.id } });
          await tx.saleReturn.updateMany({ where: own, data: { employeeShiftId: resumed.id } });
          await tx.receiptlessReturn.updateMany({ where: own, data: { employeeShiftId: resumed.id } });
          await tx.customerPayment.updateMany({ where: own, data: { employeeShiftId: resumed.id } });
          await tx.cashOperation.updateMany({ where: own, data: { employeeShiftId: resumed.id } });
          await tx.auditLog.create({ data: { userId: employeeId, action: 'STORE_DRAWER_ADOPTED', entityType: 'CashShift', entityId: drawer.id, newValue: { employeeShiftId: resumed.id, balanceMinor: minor(drawer.expectedCashMinor) } } });
          for (const owner of resumedOwners) if (!await tx.employeeShift.findFirst({ where: { storeId, employeeId: owner.employeeId, status: 'OPEN' } })) await tx.employeeShift.create({ data: { storeId, cashShiftId: drawer.id, employeeId: owner.employeeId, openedDeviceId: owner.deviceId, openedAt: owner.openedAt } });
          const continuing = await tx.employeeShift.findFirst({ where: { storeId, employeeId, status: 'OPEN' }, include: relations });
          if (continuing) return this.currentView(continuing);
        } else {
          const previous = await tx.cashShift.findFirst({ where: { storeId, status: 'CLOSED', archivedAt: null }, orderBy: { closedAt: 'desc' } });
          const opening = new Prisma.Decimal(input.openingCashMinor);
          const variance = previous?.closingCashMinor ? opening.minus(previous.closingCashMinor) : new Prisma.Decimal(0);
          if (!variance.isZero() && !input.comment) throw new ConflictException('Сумма отличается от остатка магазина. Укажите причину.');
          drawer = await tx.cashShift.create({ data: { storeId, deviceId: `STORE:${storeId}`, sharedDrawer: true, openedById: employeeId, openingCashMinor: opening, expectedCashMinor: opening, openingVarianceMinor: variance, openingComment: input.comment } });
          await tx.auditLog.create({ data: { userId: employeeId, action: 'CASH_SHIFT_OPENED', entityType: 'CashShift', entityId: drawer.id, newValue: { sharedDrawer: true, openingCashMinor: input.openingCashMinor } } });
        }
      }
      const shift = await tx.employeeShift.create({ data: { storeId, cashShiftId: drawer.id, employeeId, openedDeviceId: input.deviceId }, include: relations });
      await tx.auditLog.create({ data: { userId: employeeId, action: 'EMPLOYEE_SHIFT_OPENED', entityType: 'EmployeeShift', entityId: shift.id, deviceId: input.deviceId, newValue: { cashShiftId: drawer.id, storeId } } });
      return this.currentView(shift);
    });
  }

  private canManageOthers(access: AccessContext) { return !access.posDeviceId && access.permissions.includes('finance.view'); }
  private async accessible(storeId: string, id: string, access: AccessContext) {
    const shift = await this.db.employeeShift.findFirst({ where: { id, storeId }, include: { ...relations, store: { select: { name: true, address: true } }, closedBy: { select: { name: true } } } });
    if (!shift) throw new NotFoundException('Личная смена не найдена.');
    if (shift.employeeId !== access.userId && !this.canManageOthers(access)) throw new ForbiddenException('Это личная смена другого сотрудника.');
    return shift;
  }

  async list(storeId: string, access: AccessContext, page: number, limit: number) {
    const where = { storeId, ...(this.canManageOthers(access) ? {} : { employeeId: access.userId }) };
    const [items, total] = await this.db.$transaction([
      this.db.employeeShift.findMany({ where, include: { employee: { select: { name: true } } }, orderBy: [{ openedAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit }),
      this.db.employeeShift.count({ where }),
    ]);
    return { items: items.map(row => ({ id: row.id, cashShiftId: row.cashShiftId, employeeId: row.employeeId, employeeName: row.employee.name, status: row.status, openedAt: row.openedAt, closedAt: row.closedAt })), total, page, limit };
  }

  async report(storeId: string, id: string, access: AccessContext) {
    const shift = await this.accessible(storeId, id, access);
    const where = { employeeShiftId: id };
    const saleIds = (await this.db.sale.findMany({ where, select: { id: true } })).map(row => row.id);
    const [sales, payments, returns, refunds, receiptless, customerPayments, operations, employee, payout, earned, legacyCashRefunds] = await Promise.all([
      this.db.sale.aggregate({ where: { ...where, status: 'COMPLETED' }, _count: { id: true }, _sum: { subtotalMinor: true, discountMinor: true, totalMinor: true, debtMinor: true } }),
      this.db.payment.groupBy({ by: ['paymentMethodId'], where: { sale: { ...where, status: 'COMPLETED' } }, _sum: { amountMinor: true } }),
      this.db.saleReturn.aggregate({ where, _count: { id: true }, _sum: { amountMinor: true } }),
      this.db.saleReturnPayment.groupBy({ by: ['paymentMethodId'], where: { saleReturn: where }, _sum: { amountMinor: true } }),
      this.db.receiptlessReturn.aggregate({ where, _count: { id: true }, _sum: { amountMinor: true } }),
      this.db.customerPayment.groupBy({ by: ['paymentMethodId'], where, _count: { _all: true }, _sum: { amountMinor: true } }),
      this.db.cashOperation.findMany({ where, include: { employee: { select: { name: true } } }, orderBy: { createdAt: 'asc' } }),
      this.db.user.findUniqueOrThrow({ where: { id: shift.employeeId }, select: { rewardBalanceMinor: true } }),
      this.db.employeeRewardPayout.findUnique({ where: { employeeShiftId: id } }),
      this.db.employeeRewardTransaction.aggregate({ where: { employeeId: shift.employeeId, saleId: { in: saleIds } }, _sum: { deltaMinor: true } }),
      // Before refunds were itemized, returns were paid in cash and had no payment rows.
      this.db.saleReturn.aggregate({ where: { ...where, payments: { none: {} } }, _sum: { amountMinor: true } }),
    ]);
    const methods = await this.db.salePaymentMethod.findMany({ select: { id: true, name: true, kind: true }, orderBy: [{ sortOrder: 'asc' }, { code: 'asc' }] });
    const cashMethodId = methods.find(method => method.kind === 'CASH')?.id;
    const byMethod = (rows: { paymentMethodId: string; _sum: { amountMinor: Prisma.Decimal | null } }[], extraCash = new Prisma.Decimal(0)) => methods.flatMap(method => {
      const found = rows.find(row => row.paymentMethodId === method.id);
      const amount = (found?._sum.amountMinor ?? new Prisma.Decimal(0)).plus(method.id === cashMethodId ? extraCash : 0);
      return found || amount.gt(0) ? [{ paymentMethodId: method.id, name: method.name, kind: method.kind, amountMinor: minor(amount) }] : [];
    });
    const sumOps = (type: string) => minor(operations.filter(op => op.type === type).reduce((total, op) => total.plus(op.amountMinor), new Prisma.Decimal(0)));
    const isRefund = (sourceType: string) => sourceType === 'SALE_RETURN' || sourceType === 'RECEIPTLESS_RETURN';
    const cashRefundMinor = minor(operations.filter(op => isRefund(op.sourceType)).reduce((n, op) => n.plus(op.amountMinor), new Prisma.Decimal(0)));
    const withdrawalsMinor = minor(operations.filter(op => op.type === 'WITHDRAWAL' && !isRefund(op.sourceType)).reduce((n, op) => n.plus(op.amountMinor), new Prisma.Decimal(0)));
    const drawerBalance = shift.status === 'OPEN' ? minor(shift.cashShift.expectedCashMinor) : minor(shift.closingCashMinor);
    return {
      personal: true, cashShiftId: shift.cashShiftId,
      shift: { id: shift.id, deviceId: shift.openedDeviceId, status: shift.status, openedAt: shift.openedAt, closedAt: shift.closedAt, openedBy: shift.employee.name, closedBy: shift.closedBy?.name ?? null, store: shift.store, openingCashMinor: '0', openingVarianceMinor: '0', openingComment: null, expectedCashMinor: drawerBalance, actualCashMinor: null, closingCashMinor: drawerBalance, closingVarianceMinor: '0', closingComment: shift.closingComment },
      reward: { employeeId: shift.employeeId, employeeName: shift.employee.name, earnedMinor: minor(earned._sum.deltaMinor), payableMinor: shift.status === 'OPEN' ? minor(Prisma.Decimal.max(0, employee.rewardBalanceMinor)) : '0', paidMinor: minor(payout?.amountMinor), balanceMinor: minor(employee.rewardBalanceMinor) },
      sales: { count: sales._count.id, subtotalMinor: minor(sales._sum.subtotalMinor), discountMinor: minor(sales._sum.discountMinor), totalMinor: minor(sales._sum.totalMinor), debtMinor: minor(sales._sum.debtMinor), byMethod: byMethod(payments) },
      returns: { count: returns._count.id + receiptless._count.id, amountMinor: minor((returns._sum.amountMinor ?? new Prisma.Decimal(0)).plus(receiptless._sum.amountMinor ?? 0)), byMethod: byMethod(refunds, (receiptless._sum.amountMinor ?? new Prisma.Decimal(0)).plus(legacyCashRefunds._sum.amountMinor ?? 0)) },
      customerPayments: { count: customerPayments.reduce((n, row) => n + row._count._all, 0), amountMinor: minor(customerPayments.reduce((n, row) => n.plus(row._sum.amountMinor ?? 0), new Prisma.Decimal(0))), byMethod: byMethod(customerPayments) },
      cash: { openingMinor: '0', salesMinor: sumOps('SALE'), customerPaymentsMinor: sumOps('CUSTOMER_PAYMENT'), refundsMinor: cashRefundMinor, depositsMinor: sumOps('DEPOSIT'), withdrawalsMinor, expensesMinor: sumOps('EXPENSE'), correctionsMinor: sumOps('CORRECTION'), expectedMinor: drawerBalance },
      operations: operations.filter(op => ['DEPOSIT', 'WITHDRAWAL', 'EXPENSE', 'CORRECTION'].includes(op.type) && !isRefund(op.sourceType)).map(op => ({ id: op.id, type: op.type, amountMinor: minor(op.amountMinor), sourceType: op.sourceType, comment: op.comment, createdAt: op.createdAt, employee: op.employee.name })),
    };
  }

  async close(storeId: string, id: string, input: { rewardPayoutMinor: string; comment?: string }, access: AccessContext) {
    await this.accessible(storeId, id, access);
    return this.transaction(async tx => {
      const shift = await tx.employeeShift.findFirstOrThrow({ where: { id, storeId }, include: { cashShift: true, employee: { select: { name: true, rewardBalanceMinor: true } }, rewardPayout: true } });
      if (shift.status === 'CLOSED') {
        if (shift.closedById === access.userId && new Prisma.Decimal(minor(shift.rewardPayout?.amountMinor)).eq(input.rewardPayoutMinor) && (shift.closingComment ?? '') === (input.comment ?? '')) return { status: 'CLOSED', closingCashMinor: minor(shift.closingCashMinor) };
        throw new ConflictException('Личная смена уже закрыта.');
      }
      if (shift.cashShift.status !== 'OPEN') throw new ConflictException('Cash shift is not open');
      const payable = Prisma.Decimal.max(0, shift.employee.rewardBalanceMinor);
      const payout = Prisma.Decimal.min(payable, shift.cashShift.expectedCashMinor);
      if (!payout.eq(input.rewardPayoutMinor)) throw new ConflictException('Сумма выплаты или общий остаток изменились. Обновите подтверждение закрытия.');
      if (payout.gt(0)) {
        const balance = shift.employee.rewardBalanceMinor.minus(payout);
        await tx.user.update({ where: { id: shift.employeeId }, data: { rewardBalanceMinor: balance } });
        await tx.employeeRewardPayout.create({ data: { cashShiftId: shift.cashShiftId, employeeShiftId: id, employeeId: shift.employeeId, amountMinor: payout, balanceAfterMinor: balance } });
        await this.finance.postCashInTransaction(tx, { storeId, shiftId: shift.cashShiftId, actorId: access.userId, employeeShiftId: id, type: 'WITHDRAWAL', amount: payout.neg(), sourceType: 'EMPLOYEE_SHIFT_REWARD_PAYOUT', sourceId: id, comment: `Вознаграждение: ${shift.employee.name}` });
      }
      const closingCashMinor = shift.cashShift.expectedCashMinor.minus(payout);
      await tx.employeeShift.update({ where: { id }, data: { status: 'CLOSED', closedAt: new Date(), closedById: access.userId, closingComment: input.comment, closingCashMinor } });
      await tx.auditLog.create({ data: { userId: access.userId, action: 'EMPLOYEE_SHIFT_CLOSED', entityType: 'EmployeeShift', entityId: id, newValue: { employeeId: shift.employeeId, cashShiftId: shift.cashShiftId, rewardPayoutMinor: minor(payout), closingCashMinor: minor(closingCashMinor) } } });
      return { status: 'CLOSED', closingCashMinor: minor(closingCashMinor) };
    });
  }
}
