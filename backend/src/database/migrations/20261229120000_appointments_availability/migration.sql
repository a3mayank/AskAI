CREATE TABLE "Appointment" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "calendarId" TEXT NOT NULL REFERENCES "BookingCalendar"("id") ON UPDATE CASCADE,
  "title" TEXT NOT NULL,
  "hostId" TEXT NOT NULL REFERENCES "User"("id") ON UPDATE CASCADE,
  "startsAt" DATETIME NOT NULL,
  "endsAt" DATETIME NOT NULL,
  "bufferMinutes" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'scheduled',
  "updatedAt" DATETIME NOT NULL
);
CREATE INDEX "Appointment_status_startsAt_idx" ON "Appointment"("status", "startsAt");
CREATE TABLE "AppointmentAttendee" (
  "appointmentId" TEXT NOT NULL REFERENCES "Appointment"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "contactId" TEXT NOT NULL REFERENCES "Contact"("id") ON UPDATE CASCADE,
  "noShow" BOOLEAN NOT NULL DEFAULT false,
  PRIMARY KEY ("appointmentId","contactId")
);
CREATE TABLE "SchedulingPolicy" (
  "calendarId" TEXT NOT NULL PRIMARY KEY REFERENCES "BookingCalendar"("id") ON UPDATE CASCADE,
  "weekly" JSONB NOT NULL,
  "noticeMinutes" INTEGER NOT NULL DEFAULT 0,
  "horizonDays" INTEGER NOT NULL DEFAULT 90,
  "updatedAt" DATETIME NOT NULL
);
CREATE TABLE "ScheduleException" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "calendarId" TEXT NOT NULL REFERENCES "BookingCalendar"("id") ON UPDATE CASCADE,
  "localDate" TEXT,
  "hours" JSONB,
  "startsAt" DATETIME,
  "endsAt" DATETIME,
  "reason" TEXT
);
CREATE UNIQUE INDEX "ScheduleException_calendarId_localDate_key" ON "ScheduleException"("calendarId", "localDate");
