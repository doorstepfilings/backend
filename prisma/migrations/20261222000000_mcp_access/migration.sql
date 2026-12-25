CREATE TABLE "McpState" (
  "id" VARCHAR(180) PRIMARY KEY, "kind" VARCHAR(24) NOT NULL,
  "ownerId" INTEGER, "data" JSONB NOT NULL, "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "McpState_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "McpState_kind_expiresAt_idx" ON "McpState"("kind", "expiresAt");
CREATE INDEX "McpState_ownerId_kind_idx" ON "McpState"("ownerId", "kind");
CREATE TABLE "McpChange" (
  "id" UUID PRIMARY KEY, "ownerId" INTEGER NOT NULL, "grantId" TEXT NOT NULL,
  "kind" VARCHAR(24) NOT NULL, "resourceId" TEXT NOT NULL, "expectedVersion" TEXT NOT NULL,
  "section" TEXT, "patch" JSONB NOT NULL, "revision" INTEGER NOT NULL DEFAULT 1,
  "prepared" BOOLEAN NOT NULL DEFAULT false, "status" VARCHAR(24) NOT NULL DEFAULT 'pending',
  "expiresAt" TIMESTAMP(3) NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "McpChange_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "McpChange_ownerId_status_expiresAt_idx" ON "McpChange"("ownerId", "status", "expiresAt");
