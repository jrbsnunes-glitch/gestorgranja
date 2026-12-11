CREATE TABLE "McpWrite" (
    "id" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "tokenId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "McpWrite_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "McpWrite_idempotencyKey_key" ON "McpWrite"("idempotencyKey");

CREATE INDEX "McpWrite_entity_entityId_idx" ON "McpWrite"("entity", "entityId");
