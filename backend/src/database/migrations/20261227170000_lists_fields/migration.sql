-- CreateTable
CREATE TABLE "SmartList" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "recordType" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "rules" JSONB NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "CustomField" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "recordType" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "normalizedLabel" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "helpText" TEXT NOT NULL DEFAULT '',
    "validation" JSONB NOT NULL,
    "options" JSONB NOT NULL,
    "archivedAt" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "FieldValue" (
    "fieldId" TEXT NOT NULL,
    "recordId" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" DATETIME NOT NULL,

    PRIMARY KEY ("fieldId", "recordId"),
    CONSTRAINT "FieldValue_fieldId_fkey" FOREIGN KEY ("fieldId") REFERENCES "CustomField" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "CustomField_recordType_normalizedLabel_key" ON "CustomField"("recordType", "normalizedLabel");

-- CreateIndex
CREATE INDEX "FieldValue_recordId_idx" ON "FieldValue"("recordId");

