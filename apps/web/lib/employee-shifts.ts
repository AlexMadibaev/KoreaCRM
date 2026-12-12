export type CurrentEmployeeShift = {
  id: string;
  employeeShiftId: string;
  status: 'OPEN' | 'CLOSED';
  deviceId: string;
  expectedCashMinor: string;
};

export type EmployeeShiftContext = {
  current: CurrentEmployeeShift | null;
  drawer: { id: string; shared: boolean; expectedCashMinor: string } | null;
};

export function activeEmployeeShift(context: EmployeeShiftContext | null): CurrentEmployeeShift | null {
  const current = context?.current;
  return current?.status === 'OPEN' && current.employeeShiftId ? current : null;
}

/** A shared drawer can be used by any employee with their own active shift. */
export function availableOrderShifts<T extends { id: string; openedById: string; sharedDrawer?: boolean }>(shifts: T[], employeeId: string | undefined, context: EmployeeShiftContext | null): T[] {
  const personal = activeEmployeeShift(context);
  return shifts.filter(shift => shift.sharedDrawer ? shift.id === personal?.id : shift.openedById === employeeId);
}
