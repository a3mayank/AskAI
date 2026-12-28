CREATE TABLE "BookingPage" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "slug" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "calendarId" TEXT REFERENCES "BookingCalendar"("id"),
  "intake" JSONB NOT NULL,
  "message" TEXT NOT NULL DEFAULT 'Your booking is confirmed.',
  "redirectUrl" TEXT,
  "publishedAt" DATETIME,
  "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "BookingPage_slug_key" ON "BookingPage"("slug");
CREATE TABLE "GroupEvent" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "location" TEXT NOT NULL DEFAULT '',
  "startsAt" DATETIME NOT NULL,
  "endsAt" DATETIME NOT NULL,
  "capacity" INTEGER NOT NULL,
  "updatedAt" DATETIME NOT NULL
);
CREATE INDEX "GroupEvent_startsAt_idx" ON "GroupEvent"("startsAt");
CREATE TABLE "EventRegistration" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "eventId" TEXT NOT NULL REFERENCES "GroupEvent"("id") ON DELETE CASCADE,
  "contactId" TEXT NOT NULL REFERENCES "Contact"("id"),
  "status" TEXT NOT NULL,
  "joinedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "checkedInAt" DATETIME,
  "cancelledAt" DATETIME
);
CREATE UNIQUE INDEX "EventRegistration_eventId_contactId_key" ON "EventRegistration"("eventId","contactId");
CREATE INDEX "EventRegistration_eventId_status_joinedAt_idx" ON "EventRegistration"("eventId","status","joinedAt");
