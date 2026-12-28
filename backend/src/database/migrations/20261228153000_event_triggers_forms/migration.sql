-- AlterTable
ALTER TABLE "Automation" ADD COLUMN "eventPlan" JSONB;
ALTER TABLE "Automation" ADD COLUMN "parentId" TEXT;

-- CreateTable
CREATE TABLE "EventTrigger" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "conditions" JSONB NOT NULL,
    "workflowId" TEXT,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "TriggerFiring" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "triggerId" TEXT NOT NULL,
    "workflowId" TEXT,
    "eventId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "reason" TEXT,
    "runId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TriggerFiring_triggerId_fkey" FOREIGN KEY ("triggerId") REFERENCES "EventTrigger" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CrmForm" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "fields" JSONB NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "published" JSONB,
    "publishedRevision" INTEGER,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "FormSubmission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "formId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "fields" JSONB NOT NULL,
    "answers" JSONB NOT NULL,
    "requestId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FormSubmission_formId_fkey" FOREIGN KEY ("formId") REFERENCES "CrmForm" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "EventTrigger_eventType_enabled_idx" ON "EventTrigger"("eventType", "enabled");

-- CreateIndex
CREATE UNIQUE INDEX "TriggerFiring_runId_key" ON "TriggerFiring"("runId");

-- CreateIndex
CREATE INDEX "TriggerFiring_triggerId_createdAt_idx" ON "TriggerFiring"("triggerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TriggerFiring_triggerId_eventId_key" ON "TriggerFiring"("triggerId", "eventId");

-- CreateIndex
CREATE INDEX "FormSubmission_formId_createdAt_idx" ON "FormSubmission"("formId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "FormSubmission_formId_requestId_key" ON "FormSubmission"("formId", "requestId");

-- CreateIndex
CREATE INDEX "Automation_parentId_status_idx" ON "Automation"("parentId", "status");

