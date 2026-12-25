-- CreateTable
CREATE TABLE "SelfItrCase" (
    "id" UUID NOT NULL,
    "ownerId" INTEGER NOT NULL,
    "accountantId" INTEGER,
    "financialYear" VARCHAR(20) NOT NULL,
    "assessmentYear" VARCHAR(20) NOT NULL,
    "status" VARCHAR(30) NOT NULL DEFAULT 'draft',
    "version" INTEGER NOT NULL DEFAULT 1,
    "draft" JSONB NOT NULL,
    "approvedVersion" INTEGER,
    "authorizedVersion" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SelfItrCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SelfItrDraftVersion" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SelfItrDraftVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SelfItrDocument" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "objectKey" VARCHAR(255) NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "mimeType" VARCHAR(100) NOT NULL,
    "size" INTEGER NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "suggestions" JSONB,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SelfItrDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SelfItrComputation" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "draftVersion" INTEGER NOT NULL,
    "rulesVersion" VARCHAR(40) NOT NULL,
    "result" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SelfItrComputation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SelfItrDecision" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "accountantId" INTEGER NOT NULL,
    "draftVersion" INTEGER NOT NULL,
    "decision" VARCHAR(20) NOT NULL,
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SelfItrDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SelfItrAuthorization" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "draftVersion" INTEGER NOT NULL,
    "authorizedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "SelfItrAuthorization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SelfItrSubmission" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "draftVersion" INTEGER NOT NULL,
    "idempotencyKey" VARCHAR(100) NOT NULL,
    "provider" VARCHAR(100) NOT NULL,
    "providerId" VARCHAR(191),
    "status" VARCHAR(30) NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SelfItrSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SelfItrVerification" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "submissionId" UUID NOT NULL,
    "status" VARCHAR(30) NOT NULL,
    "evidence" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SelfItrVerification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SelfItrAcknowledgement" (
    "id" UUID NOT NULL,
    "caseId" UUID NOT NULL,
    "submissionId" UUID NOT NULL,
    "objectKey" VARCHAR(255) NOT NULL,
    "sha256" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SelfItrAcknowledgement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SelfItrCase_ownerId_createdAt_idx" ON "SelfItrCase"("ownerId", "createdAt");

-- CreateIndex
CREATE INDEX "SelfItrCase_accountantId_status_idx" ON "SelfItrCase"("accountantId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SelfItrCase_ownerId_financialYear_key" ON "SelfItrCase"("ownerId", "financialYear");

-- CreateIndex
CREATE UNIQUE INDEX "SelfItrDraftVersion_caseId_version_key" ON "SelfItrDraftVersion"("caseId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "SelfItrDocument_objectKey_key" ON "SelfItrDocument"("objectKey");

-- CreateIndex
CREATE INDEX "SelfItrDocument_caseId_createdAt_idx" ON "SelfItrDocument"("caseId", "createdAt");

-- CreateIndex
CREATE INDEX "SelfItrComputation_caseId_draftVersion_idx" ON "SelfItrComputation"("caseId", "draftVersion");

-- CreateIndex
CREATE INDEX "SelfItrDecision_caseId_createdAt_idx" ON "SelfItrDecision"("caseId", "createdAt");

-- CreateIndex
CREATE INDEX "SelfItrAuthorization_caseId_draftVersion_idx" ON "SelfItrAuthorization"("caseId", "draftVersion");

-- CreateIndex
CREATE UNIQUE INDEX "SelfItrSubmission_idempotencyKey_key" ON "SelfItrSubmission"("idempotencyKey");

-- CreateIndex
CREATE INDEX "SelfItrSubmission_caseId_createdAt_idx" ON "SelfItrSubmission"("caseId", "createdAt");

-- CreateIndex
CREATE INDEX "SelfItrVerification_caseId_createdAt_idx" ON "SelfItrVerification"("caseId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "SelfItrAcknowledgement_objectKey_key" ON "SelfItrAcknowledgement"("objectKey");

-- CreateIndex
CREATE INDEX "SelfItrAcknowledgement_caseId_createdAt_idx" ON "SelfItrAcknowledgement"("caseId", "createdAt");

-- AddForeignKey
ALTER TABLE "SelfItrCase" ADD CONSTRAINT "SelfItrCase_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfItrCase" ADD CONSTRAINT "SelfItrCase_accountantId_fkey" FOREIGN KEY ("accountantId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfItrDraftVersion" ADD CONSTRAINT "SelfItrDraftVersion_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "SelfItrCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfItrDocument" ADD CONSTRAINT "SelfItrDocument_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "SelfItrCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfItrComputation" ADD CONSTRAINT "SelfItrComputation_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "SelfItrCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfItrDecision" ADD CONSTRAINT "SelfItrDecision_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "SelfItrCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfItrAuthorization" ADD CONSTRAINT "SelfItrAuthorization_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "SelfItrCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfItrSubmission" ADD CONSTRAINT "SelfItrSubmission_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "SelfItrCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfItrVerification" ADD CONSTRAINT "SelfItrVerification_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "SelfItrCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SelfItrAcknowledgement" ADD CONSTRAINT "SelfItrAcknowledgement_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "SelfItrCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
