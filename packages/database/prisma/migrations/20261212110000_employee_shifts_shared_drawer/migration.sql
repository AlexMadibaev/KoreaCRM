-- DropIndex
DROP INDEX "EmployeeRewardPayout_cashShiftId_key";

-- AlterTable
ALTER TABLE "CashShift" ADD COLUMN     "sharedDrawer" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "CashOperation" ADD COLUMN     "employeeShiftId" UUID;

-- AlterTable
ALTER TABLE "EmployeeRewardPayout" ADD COLUMN     "employeeShiftId" UUID;

-- AlterTable
ALTER TABLE "Sale" ADD COLUMN     "employeeShiftId" UUID;

-- AlterTable
ALTER TABLE "SaleReturn" ADD COLUMN     "employeeShiftId" UUID;

-- AlterTable
ALTER TABLE "ReceiptlessReturn" ADD COLUMN     "employeeShiftId" UUID;

-- AlterTable
ALTER TABLE "CustomerPayment" ADD COLUMN     "employeeShiftId" UUID;

-- CreateTable
CREATE TABLE "EmployeeShift" (
    "id" UUID NOT NULL,
    "storeId" UUID NOT NULL,
    "cashShiftId" UUID NOT NULL,
    "employeeId" UUID NOT NULL,
    "openedDeviceId" TEXT NOT NULL,
    "status" "CashShiftStatus" NOT NULL DEFAULT 'OPEN',
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedById" UUID,
    "closingComment" TEXT,
    "closingCashMinor" DECIMAL(18,0),

    CONSTRAINT "EmployeeShift_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EmployeeShift_storeId_employeeId_openedAt_idx" ON "EmployeeShift"("storeId", "employeeId", "openedAt");

-- CreateIndex
CREATE INDEX "EmployeeShift_cashShiftId_status_idx" ON "EmployeeShift"("cashShiftId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "EmployeeRewardPayout_employeeShiftId_key" ON "EmployeeRewardPayout"("employeeShiftId");

-- AddForeignKey
ALTER TABLE "CashOperation" ADD CONSTRAINT "CashOperation_employeeShiftId_fkey" FOREIGN KEY ("employeeShiftId") REFERENCES "EmployeeShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeRewardPayout" ADD CONSTRAINT "EmployeeRewardPayout_employeeShiftId_fkey" FOREIGN KEY ("employeeShiftId") REFERENCES "EmployeeShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sale" ADD CONSTRAINT "Sale_employeeShiftId_fkey" FOREIGN KEY ("employeeShiftId") REFERENCES "EmployeeShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SaleReturn" ADD CONSTRAINT "SaleReturn_employeeShiftId_fkey" FOREIGN KEY ("employeeShiftId") REFERENCES "EmployeeShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReceiptlessReturn" ADD CONSTRAINT "ReceiptlessReturn_employeeShiftId_fkey" FOREIGN KEY ("employeeShiftId") REFERENCES "EmployeeShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CustomerPayment" ADD CONSTRAINT "CustomerPayment_employeeShiftId_fkey" FOREIGN KEY ("employeeShiftId") REFERENCES "EmployeeShift"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeShift" ADD CONSTRAINT "EmployeeShift_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "Store"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeShift" ADD CONSTRAINT "EmployeeShift_cashShiftId_fkey" FOREIGN KEY ("cashShiftId") REFERENCES "CashShift"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeShift" ADD CONSTRAINT "EmployeeShift_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmployeeShift" ADD CONSTRAINT "EmployeeShift_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- One shared physical drawer per store; independent personal sessions per employee.
CREATE UNIQUE INDEX "CashShift_one_shared_drawer" ON "CashShift" ("storeId") WHERE "status" = 'OPEN' AND "sharedDrawer" = true;
CREATE UNIQUE INDEX "EmployeeShift_one_open_per_employee_store" ON "EmployeeShift" ("storeId", "employeeId") WHERE "status" = 'OPEN';
-- Retain the once-only payout constraint for historical device shifts.
CREATE UNIQUE INDEX "EmployeeRewardPayout_legacy_cashShiftId_key" ON "EmployeeRewardPayout" ("cashShiftId") WHERE "employeeShiftId" IS NULL;
CREATE INDEX "Sale_employeeShiftId_idx" ON "Sale" ("employeeShiftId");
CREATE INDEX "SaleReturn_employeeShiftId_idx" ON "SaleReturn" ("employeeShiftId");
CREATE INDEX "ReceiptlessReturn_employeeShiftId_idx" ON "ReceiptlessReturn" ("employeeShiftId");
CREATE INDEX "CustomerPayment_employeeShiftId_idx" ON "CustomerPayment" ("employeeShiftId");
CREATE INDEX "CashOperation_employeeShiftId_idx" ON "CashOperation" ("employeeShiftId");
