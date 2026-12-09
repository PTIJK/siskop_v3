CREATE TABLE "TrialUploadCleanup" (
    "tenantId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TrialUploadCleanup_pkey" PRIMARY KEY ("tenantId")
);
