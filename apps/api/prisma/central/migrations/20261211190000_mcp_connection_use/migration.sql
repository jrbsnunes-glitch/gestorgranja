ALTER TABLE "McpRefreshToken" ADD COLUMN "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "McpRefreshToken" ADD COLUMN "lastUsedAt" TIMESTAMP(3);
UPDATE "McpRefreshToken" SET "connectedAt" = "createdAt";
