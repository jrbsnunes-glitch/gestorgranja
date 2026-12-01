-- Modo de vendas da empresa e livro diário automático (sem abertura de caixa).
CREATE TYPE "SalesDeskMode" AS ENUM ('DAILY_CASH', 'DAY_SALES');

ALTER TABLE "Company" ADD COLUMN "salesDeskMode" "SalesDeskMode" NOT NULL DEFAULT 'DAILY_CASH';

ALTER TABLE "CashRegisterSession" ADD COLUMN "dayKey" TEXT;

CREATE UNIQUE INDEX "CashRegisterSession_dayKey_key" ON "CashRegisterSession"("dayKey");
