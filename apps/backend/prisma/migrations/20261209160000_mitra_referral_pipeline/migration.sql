-- CreateEnum
CREATE TYPE "ReferralPipelineStage" AS ENUM ('PENDING_CMO', 'DEAL_CONTRACT', 'WAITING_PAYMENT', 'VERIFYING_PAYMENT', 'ACTIVE', 'INACTIVE');

-- AlterTable
ALTER TABLE "PricingSetting" ADD COLUMN "referralPromoDriveFolderId" TEXT;

-- AlterTable
ALTER TABLE "Tenant" ADD COLUMN "deactivatedAt" TIMESTAMP(3),
ADD COLUMN "deactivationReason" TEXT;

-- AlterTable
ALTER TABLE "TenantReferral" ADD COLUMN "pipelineStage" "ReferralPipelineStage" NOT NULL DEFAULT 'PENDING_CMO',
ADD COLUMN "contactName" TEXT,
ADD COLUMN "contactPhone" TEXT,
ADD COLUMN "contactEmail" TEXT,
ADD COLUMN "contactNik" TEXT;

-- CreateTable
CREATE TABLE "PartnerMarketingAsset" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'Brosur',
    "url" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartnerMarketingAsset_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PartnerMarketingAsset_sortOrder_idx" ON "PartnerMarketingAsset"("sortOrder");
