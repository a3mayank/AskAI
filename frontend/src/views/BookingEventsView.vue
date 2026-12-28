<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { action } from '../services/actions.ts';

interface Base { id: string; name: string; description: string }
interface BookingPage extends Base {
  slug: string;
  publishedAt: string | null;
  calendarId: string | null;
  intake: { key: string; type: string; label: string; required: boolean }[];
  message: string;
  redirectUrl: string | null;
}
interface Session extends Base {
  location: string;
  startsAt: string;
  endsAt: string;
  occupied: number;
  capacity: number;
  waiting: number;
  checkedIn: number;
}
interface Roster {
  total: number;
  registrations: { id: string; contactName: string; contactId: string; status: string; joinedAt: string; checkedInAt: string | null }[];
}
type Row = Session | BookingPage;
const props = defineProps<{ section: 'booking_pages' | 'events'; agentRunning: boolean }>();
const events = computed(() => props.section === 'events');
const title = computed(() => events.value ? 'Events' : 'Booking Pages');
const rows = ref<Row[]>([]);
const selected = ref('');
const current = computed(() => rows.value.find(item => item.id === selected.value));
const query = ref('');
const offset = ref(0);
const total = ref(0);
const limit = 15;
const loading = ref(false);
const error = ref('');
const refresh = ref(0);
const roster = ref<Roster>();
const rosterOffset = ref(0);
const rosterError = ref('');
const filter = ref('');
const statuses = ['registered', 'waitlisted', 'checked_in', 'cancelled'];
const format = (time: string) => new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
watch(query, () => { offset.value = 0; });
watch([query, offset, refresh, () => props.agentRunning], (_, __, cleanup) => {
  const controller = new AbortController();
  const { signal } = controller;
  loading.value = true;
  error.value = '';
  const timer = setTimeout(async () => {
    try {
      const input = { limit, offset: offset.value, query: query.value.trim() || undefined };
      const data = await action<{ total: number; items: Row[] }>(events.value ? 'events.search' : 'booking_pages.list', input, signal);
      if (signal.aborted) return;
      rows.value = data.items;
      total.value = data.total;
      if (!current.value) selected.value = data.items[0]?.id ?? '';
    } catch (cause) {
      if (!signal.aborted) error.value = String(cause);
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  }, 150);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true });
watch(selected, () => { filter.value = ''; });
watch([selected, filter], () => { rosterOffset.value = 0; });
watch([current, filter, rosterOffset], async (_, __, cleanup) => {
  roster.value = undefined;
  rosterError.value = '';
  if (!events.value || !current.value) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  try {
    const data = await action<Roster>('events.get', { eventId: selected.value, status: filter.value || undefined,
      offset: rosterOffset.value, limit }, controller.signal);
    if (!controller.signal.aborted) {
      if (rosterOffset.value && rosterOffset.value >= data.total) rosterOffset.value = Math.max(0, rosterOffset.value - limit);
      else roster.value = data;
    }
  } catch (cause) {
    if (!controller.signal.aborted) rosterError.value = String(cause);
  }
}, { immediate: true });
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div>
          <h2>{{ title }} <span class="contacts-total">{{ total }}</span></h2>
          <p>{{ events ? 'Review seats, waitlists and attendance. Times shown in ' + Intl.DateTimeFormat().resolvedOptions().timeZone + '.' : 'Review page content, calendar links and published previews.' }}</p>
        </div>
        <button class="contacts-refresh" :disabled="loading" @click="refresh++">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar">
          <label class="contacts-search"><input v-model="query" type="search" :placeholder="'Search ' + title.toLowerCase()" :aria-label="'Search ' + title" maxlength="200"></label>
        </div>
        <p v-if="error" role="alert">{{ error }}</p>
        <p v-else-if="!total" class="empty">{{ loading ? 'Loading…' : query ? 'No matching results.' : events ? 'Create an event in chat to see its roster.' : 'Create a booking page in chat to review it here.' }}</p>
        <div v-else class="workspace">
          <div>
            <button v-for="row in rows" :key="row.id" class="record" :aria-pressed="row.id === selected" @click="selected = row.id">
              <strong>{{ row.name }}</strong>
              <small v-if="'slug' in row">{{ row.publishedAt ? 'Published' : 'Draft' }} · /{{ row.slug }}</small>
              <small v-else>{{ format(row.startsAt) }} · {{ row.occupied }}/{{ row.capacity }} seats</small>
            </button>
            <footer v-if="total > limit">
              <button :disabled="!offset || loading" @click="offset -= limit">Previous</button>
              <button :disabled="offset + limit >= total || loading" @click="offset += limit">Next</button>
            </footer>
          </div>
          <article v-if="current">
            <h3>{{ current.name }}</h3>
            <small>{{ current.id }}</small>
            <p>{{ current.description }}</p>
            <template v-if="'slug' in current">
              <a v-if="current.publishedAt" :href="'/api/booking/' + current.slug" target="_blank" rel="noopener noreferrer">Open local preview ↗</a>
              <p v-else>Draft · /{{ current.slug }}</p>
              <p>Calendar · {{ current.calendarId || 'Unlinked' }}</p>
              <h4>Intake fields · {{ current.intake.length }}</h4>
              <p v-for="field in current.intake" :key="field.key">{{ field.label }} · {{ field.type }} {{ field.required ? ' · Required' : '' }}</p>
              <h4>Confirmation message</h4>
              <p>{{ current.message }}</p>
              <small>Redirect · {{ current.redirectUrl || 'None' }}</small>
            </template>
            <template v-else>
              <p>{{ format(current.startsAt) }} – {{ format(current.endsAt) }}</p>
              <p>{{ current.location }}</p>
              <p>{{ current.occupied }} of {{ current.capacity }} seats taken · {{ current.waiting }} waiting · {{ current.checkedIn }} checked in</p>
              <progress :max="current.capacity" :value="current.occupied" aria-label="Occupied seats"></progress>
              <h4>Attendees</h4>
              <select v-model="filter" aria-label="Registration status">
                <option value="">All statuses</option>
                <option v-for="value in statuses" :key="value" :value="value">{{ value.replace('_', ' ') }}</option>
              </select>
              <p v-if="rosterError" role="alert">{{ rosterError }}</p>
              <p v-else-if="!roster">Loading…</p>
              <p v-else-if="!roster.total">No matching attendees.</p>
              <div v-for="item in roster?.registrations" :key="item.id" class="person">
                <strong>{{ item.contactName }}</strong> · {{ item.status.replace('_', ' ') }}
                <small>{{ item.contactId }} · {{ format(item.checkedInAt ?? item.joinedAt) }}</small>
              </div>
              <footer v-if="roster && roster.total > limit">
                <button :disabled="!rosterOffset" @click="rosterOffset -= limit">Previous attendees</button>
                <button :disabled="rosterOffset + limit >= roster.total" @click="rosterOffset += limit">Next attendees</button>
              </footer>
            </template>
          </article>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.workspace { display:grid; grid-template-columns:minmax(190px,32%) minmax(0,1fr); overflow-wrap:anywhere; }
.record, article, .empty, footer, [role=alert] { padding:16px 20px; }
.record { display:block; text-align:left; width:100%; border:0; background:transparent; color:inherit; cursor:pointer; }
.record:hover, .record[aria-pressed=true] { background:#eef3ff; color:#2549a9; }
article { border-left:1px solid var(--line); }
h3, p { margin:6px 0; }
p, small, a, select { font-size:13px; }
small { display:block; color:#68748a; margin-top:5px; }
.person { padding:12px 0; border-bottom:1px solid var(--line); font-size:14px; }
progress { width:100%; accent-color:#316650; }
footer { display:flex; gap:12px; flex-wrap:wrap; }
@media(max-width:760px) { .workspace { grid-template-columns:minmax(0,1fr); } }
</style>
