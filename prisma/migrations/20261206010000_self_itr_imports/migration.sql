ALTER TABLE "SelfItrDocument" ADD COLUMN "category" VARCHAR(40) NOT NULL DEFAULT 'form16';
CREATE TABLE "SelfItrImport" (
  "id" UUID NOT NULL,
  "caseId" UUID NOT NULL,
  "draftVersion" INTEGER NOT NULL,
  "name" VARCHAR(255) NOT NULL,
  "sha256" VARCHAR(64) NOT NULL,
  "parser" VARCHAR(80) NOT NULL,
  "payload" JSONB NOT NULL,
  "warnings" JSONB NOT NULL,
  "appliedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SelfItrImport_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SelfItrImport_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "SelfItrCase"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SelfItrImport_caseId_sha256_key" ON "SelfItrImport"("caseId", "sha256");
