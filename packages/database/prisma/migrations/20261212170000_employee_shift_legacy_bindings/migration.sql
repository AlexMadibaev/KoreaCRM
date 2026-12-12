CREATE TABLE "EmployeeShiftLegacyBinding" (
  "id" UUID NOT NULL,
  "storeId" UUID NOT NULL,
  "cashShiftId" UUID NOT NULL,
  "deviceId" TEXT NOT NULL,
  "employeeId" UUID NOT NULL,
  "employeeShiftId" UUID NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EmployeeShiftLegacyBinding_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "EmployeeShiftLegacyBinding_employeeShiftId_fkey" FOREIGN KEY ("employeeShiftId") REFERENCES "EmployeeShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "EmployeeShiftLegacyBinding_cashShiftId_deviceId_employeeId_key" ON "EmployeeShiftLegacyBinding"("cashShiftId", "deviceId", "employeeId");
CREATE INDEX "EmployeeShiftLegacyBinding_storeId_deviceId_employeeId_idx" ON "EmployeeShiftLegacyBinding"("storeId", "deviceId", "employeeId");
