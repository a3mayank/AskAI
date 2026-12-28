-- CreateTable
CREATE TABLE "CrmThread" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "channel" TEXT NOT NULL DEFAULT 'sms',
    "contactId" TEXT NOT NULL,
    "ownerId" TEXT,
    "unread" BOOLEAN NOT NULL DEFAULT false,
    "unanswered" BOOLEAN NOT NULL DEFAULT false,
    "closedAt" DATETIME,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CrmThread_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "CrmThread_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CrmEntry" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "threadId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "phone" TEXT,
    "status" TEXT NOT NULL,
    "scheduledAt" DATETIME,
    "occurredAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CrmEntry_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "CrmThread" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "CrmThread_closedAt_unanswered_idx" ON "CrmThread"("closedAt", "unanswered");

-- CreateIndex
CREATE UNIQUE INDEX "CrmThread_contactId_channel_key" ON "CrmThread"("contactId", "channel");

-- CreateIndex
CREATE INDEX "CrmEntry_threadId_occurredAt_idx" ON "CrmEntry"("threadId", "occurredAt");

-- CreateIndex
CREATE INDEX "CrmEntry_status_scheduledAt_idx" ON "CrmEntry"("status", "scheduledAt");

