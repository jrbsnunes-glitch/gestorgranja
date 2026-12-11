CREATE TABLE "McpAuditLog" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "tenantSlug" TEXT,
    "userId" TEXT,
    "tool" TEXT NOT NULL,
    "argsHash" TEXT,
    "outcome" TEXT NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "ip" TEXT,

    CONSTRAINT "McpAuditLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "McpAuditLog_createdAt_idx" ON "McpAuditLog"("createdAt");

CREATE INDEX "McpAuditLog_tenantSlug_createdAt_idx" ON "McpAuditLog"("tenantSlug", "createdAt");
