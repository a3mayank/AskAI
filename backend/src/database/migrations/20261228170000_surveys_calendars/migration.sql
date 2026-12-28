CREATE TABLE "CrmSurvey" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "questions" JSONB NOT NULL,
  "branches" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "revision" INTEGER NOT NULL DEFAULT 1,
  "updatedAt" DATETIME NOT NULL
);
CREATE TABLE "SurveyResponse" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "surveyId" TEXT NOT NULL,
  "contactId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "answers" JSONB NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SurveyResponse_surveyId_fkey" FOREIGN KEY ("surveyId") REFERENCES "CrmSurvey" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SurveyResponse_surveyId_requestId_key" ON "SurveyResponse"("surveyId", "requestId");
CREATE TABLE "BookingCalendar" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "timezone" TEXT NOT NULL DEFAULT 'UTC',
  "hostId" TEXT,
  "durationMinutes" INTEGER NOT NULL DEFAULT 30,
  "bufferMinutes" INTEGER NOT NULL DEFAULT 0,
  "visibility" TEXT NOT NULL DEFAULT 'private',
  "archivedAt" DATETIME,
  "updatedAt" DATETIME NOT NULL
);
