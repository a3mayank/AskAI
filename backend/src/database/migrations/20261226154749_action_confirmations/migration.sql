-- CreateTable
CREATE TABLE "ActionConfirmation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "executionId" TEXT NOT NULL,
    "actionKey" TEXT NOT NULL,
    "input" TEXT NOT NULL,
    "preview" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "outcome" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" DATETIME,
    CONSTRAINT "ActionConfirmation_executionId_fkey" FOREIGN KEY ("executionId") REFERENCES "ChatExecution" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "ActionConfirmation_executionId_actionKey_input_key" ON "ActionConfirmation"("executionId", "actionKey", "input");
