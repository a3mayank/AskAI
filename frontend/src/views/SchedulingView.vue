<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { action } from '../services/actions.ts';

type Hours = { start: string; end: string };
type Range = { startsAt: string; endsAt: string };
interface Policy {
  calendarId: string;
  name: string;
  timezone: string;
  noticeMinutes: number;
  horizonDays: number;
  weekly: (Hours & { weekday: number })[];
  exceptions: { id: string; localDate: string | null; hours: Hours[] | null; startsAt: string | null; endsAt: string | null; reason: string | null }[];
}
interface Appointment extends Range {
  id: string;
  calendarId: string;
  title: string;
  hostId: string;
  bufferMinutes: number;
  status: string;
  attendees: { contactId: string; noShow: boolean }[];
}
type Results<T> = { total: number; items: T[] };
const props = defineProps<{ section: 'appointments' | 'availability'; agentRunning: boolean }>();
const meetings = computed(() => props.section === 'appointments');
const title = computed(() => meetings.value ? 'Appointments' : 'Availability');
const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const status = ref('');
const offset = ref(0);
const limit = 15;
const refresh = ref(0);
const appointments = ref<Appointment[]>([]);
const policies = ref<Policy[]>([]);
const slots = ref<Range[]>([]);
const selected = ref('');
const current = computed(() => policies.value.find(row => row.calendarId === selected.value));
const total = ref(0);
const loading = ref(false);
const error = ref('');
const slotIssue = ref('');
const checking = ref(false);
function format(value: string, zone?: string) {
  return new Date(value).toLocaleString(undefined, { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' });
}
function windows(items: Hours[]) {
  return items.map(item => item.start + ' – ' + item.end).join(', ') || 'Closed';
}
watch(status, () => { offset.value = 0; });
watch([offset, status, refresh, () => props.agentRunning], async (_, __, cleanup) => {
  const controller = new AbortController();
  const { signal } = controller;
  cleanup(() => controller.abort());
  error.value = '';
  loading.value = true;
  try {
    const paging = { offset: offset.value, limit };
    if (meetings.value) {
      const result = await action<Results<Appointment>>('appointments.search', { ...paging, status: status.value || undefined }, signal);
      if (signal.aborted) return;
      appointments.value = result.items;
      total.value = result.total;
    } else {
      const result = await action<Results<Policy>>('availability.get', paging, signal);
      if (signal.aborted) return;
      policies.value = result.items;
      total.value = result.total;
      if (!current.value) selected.value = result.items[0]?.calendarId ?? '';
    }
    if (offset.value && offset.value >= total.value) offset.value = Math.max(0, offset.value - limit);
  } catch (cause) {
    if (!signal.aborted) error.value = String(cause);
  } finally {
    if (!signal.aborted) loading.value = false;
  }
}, { immediate: true });

watch(current, async (row, _, cleanup) => {
  slots.value = [];
  slotIssue.value = '';
  if (!row) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  checking.value = true;
  try {
    const from = Math.ceil(Date.now() / 900000) * 900000;
    const result = await action<{ items: Range[] }>('availability.find_slots', {
      calendarId: row.calendarId, from: new Date(from).toISOString(), until: new Date(from + 7 * 86400000).toISOString(), limit: 8,
    }, controller.signal);
    if (!controller.signal.aborted) slots.value = result.items;
  } catch (cause) {
    if (!controller.signal.aborted) slotIssue.value = String(cause);
  } finally {
    if (!controller.signal.aborted) checking.value = false;
  }
});
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div>
          <h2>{{ title }} <span class="contacts-total">{{ total }}</span></h2>
          <p>{{ meetings ? 'Meeting times in ' + Intl.DateTimeFormat().resolvedOptions().timeZone : 'Working hours and upcoming slots in each calendar’s time zone.' }}</p>
        </div>
        <button class="contacts-refresh" :disabled="loading" @click="refresh++">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div v-if="meetings" class="contacts-toolbar">
          <select v-model="status" aria-label="Appointment status">
            <option value="">All statuses</option>
            <option value="scheduled">Scheduled</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
        <p v-if="error" role="alert">{{ error }}</p>
        <p v-else-if="!total" class="empty">{{ loading ? 'Loading…' : meetings ? 'No matching appointments.' : 'Create a calendar in chat to set working hours.' }}</p>
        <template v-else-if="meetings">
          <article v-for="item in appointments" :key="item.id">
            <h3>{{ item.title }} <small>{{ item.status }}</small></h3>
            <p>{{ format(item.startsAt) }} – {{ format(item.endsAt) }} · {{ item.bufferMinutes }} min buffer</p>
            <small>Host {{ item.hostId }} · Calendar {{ item.calendarId }}</small>
            <p v-for="guest in item.attendees" :key="guest.contactId">Contact {{ guest.contactId }} {{ guest.noShow ? ' · No-show' : '' }}</p>
            <small>Appointment {{ item.id }}</small>
          </article>
        </template>
        <div v-else-if="current" class="schedule">
          <div>
            <button v-for="row in policies" :key="row.calendarId" class="calendar" :aria-pressed="selected === row.calendarId" @click="selected = row.calendarId">
              <strong>{{ row.name }}</strong><small>{{ row.timezone }}</small>
            </button>
          </div>
          <article>
            <h3>{{ current.name }}</h3>
            <small>{{ current.timezone }} · {{ current.calendarId }}</small>
            <p>{{ current.noticeMinutes }} min notice · {{ current.horizonDays }} day booking horizon</p>
            <h4>Weekly hours</h4>
            <p v-for="(day, index) in days" :key="day" class="range">
              <span>{{ day }}</span>{{ windows(current.weekly.filter(item => item.weekday === index + 1)) }}
            </p>
            <h4 v-if="current.exceptions.length">Overrides and blocks</h4>
            <p v-for="item in current.exceptions" :key="item.id">
              <template v-if="item.localDate">{{ item.localDate }} · {{ windows(item.hours ?? []) }}</template>
              <template v-else-if="item.startsAt && item.endsAt">{{ item.reason || 'Blocked' }} · {{ format(item.startsAt, current.timezone) }} – {{ format(item.endsAt, current.timezone) }}</template>
              <small>{{ item.id }}</small>
            </p>
            <h4>Next available starts · 7 days</h4>
            <p v-if="slotIssue" role="alert">{{ slotIssue }}</p>
            <p v-else-if="!slots.length">{{ checking ? 'Checking…' : 'No open slots this week.' }}</p>
            <p v-for="slot in slots" :key="slot.startsAt">{{ format(slot.startsAt, current.timezone) }}</p>
          </article>
        </div>
        <footer v-if="total > limit">
          <button :disabled="!offset || loading" @click="offset -= limit">Previous</button>
          <span>{{ offset + 1 }}–{{ Math.min(total, offset + limit) }} of {{ total }}</span>
          <button :disabled="offset + limit >= total || loading" @click="offset += limit">Next</button>
        </footer>
      </div>
    </div>
  </section>
</template>

<style scoped>
.schedule { display: grid; grid-template-columns: minmax(180px, 32%) minmax(0, 1fr); }
.calendar, article, footer, .empty, [role=alert] { padding: 16px 20px; overflow-wrap: anywhere; }
.calendar { display: block; width: 100%; color: inherit; text-align: left; background: transparent; border: 0; cursor: pointer; }
.calendar:hover, .calendar[aria-pressed=true] { color: #2549a9; background: #eef3ff; }
article { border-bottom: 1px solid var(--line); }
.schedule article { border-left: 1px solid var(--line); }
h3, p { margin: 6px 0; }
p, small, footer { font-size: 13px; }
small { color: #657289; }
.calendar small { display: block; margin-top: 5px; }
footer, .range { display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
@media (max-width: 760px) { .schedule { grid-template-columns: minmax(0, 1fr); } }
</style>
