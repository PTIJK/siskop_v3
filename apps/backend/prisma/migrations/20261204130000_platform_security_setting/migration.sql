CREATE TABLE "PlatformSecuritySetting" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "staffMfaRequired" BOOLEAN NOT NULL,

    CONSTRAINT "PlatformSecuritySetting_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PlatformSecuritySetting_singleton_check" CHECK ("id" = 'singleton')
);
