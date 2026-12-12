import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

export async function legacyEmployeeBinding(tx: Prisma.TransactionClient, storeId: string, employeeId: string, deviceId: string, cashShiftId?: string, requireOpen = true) {
  const binding = await tx.employeeShiftLegacyBinding.findFirst({ where: { storeId, employeeId, deviceId, cashShiftId, ...(requireOpen ? { employeeShift: { status: 'OPEN', cashShift: { status: 'OPEN' } } } : {}) }, include: { employeeShift: true } });
  if (binding && (binding.employeeShift.storeId !== storeId || binding.employeeShift.employeeId !== employeeId || binding.employeeShift.cashShiftId !== binding.cashShiftId)) throw new ConflictException('Invalid legacy personal shift binding');
  return binding;
}

export async function employeeShiftForReplay(tx: Prisma.TransactionClient, storeId: string, employeeId: string, deviceId: string, cashShiftId: string, explicit?: string) {
  if (explicit) return explicit;
  const drawer = await tx.cashShift.findFirst({ where: { id: cashShiftId, storeId } });
  if (!drawer?.sharedDrawer) return undefined;
  return (await legacyEmployeeBinding(tx, storeId, employeeId, deviceId, cashShiftId, false))?.employeeShiftId;
}

/** A drawer belongs to a store; a personal shift belongs to the signed-in employee.
 * Never reassign an old offline receipt to the employee's next shift. */
export async function requireEmployeeShift(tx: Prisma.TransactionClient, storeId: string, cashShiftId: string, employeeId: string, deviceId: string, employeeShiftId?: string) {
  const drawer = await tx.cashShift.findFirst({ where: { id: cashShiftId, storeId, status: 'OPEN', OR: [{ deviceId }, { sharedDrawer: true }] } });
  if (!drawer) throw new ConflictException('Cash shift is not open');
  if (!drawer.sharedDrawer) {
    if (employeeShiftId) throw new ConflictException('Device has no matching open cash shift');
    return undefined;
  }
  const resolvedId = employeeShiftId ?? (await legacyEmployeeBinding(tx, storeId, employeeId, deviceId, cashShiftId))?.employeeShiftId;
  if (!resolvedId || !await tx.employeeShift.findFirst({ where: { id: resolvedId, storeId, cashShiftId, employeeId, status: 'OPEN' }, select: { id: true } })) {
    throw new ConflictException('Откройте свою личную смену. Чужая или закрытая смена не подходит для этой операции.');
  }
  return resolvedId;
}
