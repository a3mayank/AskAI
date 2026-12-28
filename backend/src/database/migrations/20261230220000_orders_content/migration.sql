-- AlterTable
ALTER TABLE "CatalogProduct" ADD COLUMN "taxCategory" TEXT;

-- CreateTable
CREATE TABLE "CrmSubscription" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "priceId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "interval" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "trialEndsAt" DATETIME,
    "startsAt" DATETIME NOT NULL,
    "pausedAt" DATETIME,
    "cancelledAt" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SalesCoupon" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "discountBps" INTEGER,
    "amountMinor" INTEGER,
    "currency" TEXT,
    "validFrom" DATETIME,
    "validUntil" DATETIME,
    "maxUses" INTEGER,
    "uses" INTEGER NOT NULL DEFAULT 0,
    "productIds" JSONB NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SalesOrder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "address" JSONB,
    "lines" JSONB NOT NULL,
    "couponId" TEXT,
    "subtotalMinor" INTEGER NOT NULL DEFAULT 0,
    "discountMinor" INTEGER NOT NULL DEFAULT 0,
    "taxMinor" INTEGER NOT NULL DEFAULT 0,
    "includedMinor" INTEGER NOT NULL DEFAULT 0,
    "totalMinor" INTEGER NOT NULL DEFAULT 0,
    "breakdown" JSONB NOT NULL,
    "submittedAt" DATETIME,
    "cancelledAt" DATETIME,
    "fulfilledAt" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "CrmRefund" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reason" TEXT NOT NULL,
    "decisionNote" TEXT,
    "executedAt" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "SalesTaxRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "rateBps" INTEGER NOT NULL,
    "region" TEXT NOT NULL,
    "category" TEXT,
    "inclusive" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "TaxExemption" (
    "ruleId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,

    PRIMARY KEY ("ruleId", "contactId")
);

-- CreateTable
CREATE TABLE "WebContent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "draft" JSONB NOT NULL,
    "published" JSONB,
    "publishedAt" DATETIME,
    "scheduledAt" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "FunnelVisit" (
    "funnelId" TEXT NOT NULL,
    "stepId" TEXT NOT NULL,
    "visitor" TEXT NOT NULL,
    "revision" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY ("funnelId", "revision", "stepId", "visitor")
);

-- CreateTable
CREATE TABLE "MediaFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "folder" TEXT NOT NULL DEFAULT '/',
    "mime" TEXT NOT NULL,
    "alt" TEXT NOT NULL DEFAULT '',
    "size" INTEGER NOT NULL,
    "bytes" BLOB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "AssetLink" (
    "tokenHash" TEXT NOT NULL PRIMARY KEY,
    "assetId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    CONSTRAINT "AssetLink_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "MediaFile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
ALTER TABLE "SimulatedPayment" ADD COLUMN "refundedMinor" INTEGER NOT NULL DEFAULT 0;

-- CreateIndex
CREATE INDEX "CrmSubscription_contactId_status_idx" ON "CrmSubscription"("contactId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SalesCoupon_code_key" ON "SalesCoupon"("code");

-- CreateIndex
CREATE INDEX "SalesOrder_contactId_status_idx" ON "SalesOrder"("contactId", "status");

-- CreateIndex
CREATE INDEX "CrmRefund_paymentId_status_idx" ON "CrmRefund"("paymentId", "status");

-- CreateIndex
CREATE INDEX "SalesTaxRule_region_active_idx" ON "SalesTaxRule"("region", "active");

-- CreateIndex
CREATE INDEX "WebContent_kind_updatedAt_idx" ON "WebContent"("kind", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "WebContent_kind_slug_key" ON "WebContent"("kind", "slug");

-- CreateIndex
CREATE INDEX "AssetLink_assetId_idx" ON "AssetLink"("assetId");
