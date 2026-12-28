<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { action } from '../services/actions.ts';

interface Base { id: string; name: string }
interface Survey extends Base {
  status: string;
  questions: { key: string; label: string; type: string; options: string[]; required: boolean }[];
  branches: { from: string; equals: unknown; to: string | null }[];
}
interface Calendar extends Base {
  timezone: string;
  hostId: string | null;
  description: string;
  durationMinutes: number;
  bufferMinutes: number;
  visibility: string;
  archivedAt: string | null;
}
interface Summary {
  total: number;
  items: { key: string; label: string; answered: number; average: number | null; counts: { value: unknown; count: number }[] }[];
}
const props = defineProps<{ section: 'surveys' | 'calendars'; agentRunning: boolean }>();
const surveys = computed(() => props.section === 'surveys');
const title = computed(() => surveys.value ? 'Surveys' : 'Calendars');
const query = ref('');
const includeArchived = ref(false);
const offset = ref(0);
const limit = 15;
const refresh = ref(0);
const items = ref<(Survey | Calendar)[]>([]);
const total = ref(0);
const selected = ref('');
const current = computed(() => items.value.find(row => row.id === selected.value));
const summary = ref<Summary>();
const loading = ref(false);
const issue = ref('');
const summaryIssue = ref('');
watch([query, includeArchived], () => { offset.value = 0; });
watch([query, includeArchived, offset, refresh, () => props.agentRunning], (_, __, cleanup) => {
  const controller = new AbortController();
  const { signal } = controller;
  loading.value = true;
  issue.value = '';
  const timer = setTimeout(async () => {
    try {
      const data = await action<{ items: (Survey | Calendar)[]; total: number }>(props.section + '.list',
        { query: query.value.trim() || undefined, offset: offset.value, limit,
          ...(!surveys.value ? { includeArchived: includeArchived.value } : {}) }, signal);
      if (signal.aborted) return;
      if (!data.items.length && offset.value && data.total <= offset.value) {
        offset.value = Math.max(0, offset.value - limit);
        return;
      }
      items.value = data.items;
      total.value = data.total;
      if (!data.items.some(item => item.id === selected.value)) selected.value = data.items[0]?.id ?? '';
    } catch (error) {
      if (!signal.aborted) issue.value = String(error);
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  }, 160);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true });
watch(current, async (row, _, cleanup) => {
  summary.value = undefined;
  summaryIssue.value = '';
  if (!row || !('questions' in row)) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  try {
    const result = await action<Summary>('surveys.summary', { surveyId: row.id }, controller.signal);
    if (!controller.signal.aborted) summary.value = result;
  } catch (error) {
    if (!controller.signal.aborted) summaryIssue.value = String(error);
  }
});
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div>
          <h2>{{ title }} <span class="contacts-total">{{ total }}</span></h2>
          <p>{{ surveys ? 'Review question paths and response totals.' : 'Review host settings and booking defaults.' }}</p>
        </div>
        <button class="contacts-refresh" :disabled="loading" @click="refresh++">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar">
          <label class="contacts-search"><input v-model="query" type="search" maxlength="200" :placeholder="'Search ' + title.toLowerCase()" :aria-label="'Search ' + title"></label>
          <label v-if="!surveys"><input v-model="includeArchived" type="checkbox"> Include archived</label>
        </div>
        <p v-if="issue" role="alert">{{ issue }}</p>
        <p v-else-if="!total" class="empty">{{ loading ? 'Loading…' : query ? 'No matching records.' : 'Create a ' + (surveys ? 'survey' : 'calendar') + ' in chat to get started.' }}</p>
        <div v-else class="review-grid">
          <div>
            <button v-for="row in items" :key="row.id" class="record" :aria-pressed="row.id === selected" @click="selected = row.id">
              <strong>{{ row.name }}</strong>
              <small v-if="'questions' in row">{{ row.status }} · {{ row.questions.length }} questions</small>
              <small v-else>{{ row.archivedAt ? 'Archived' : row.visibility }} · {{ row.timezone }}</small>
            </button>
            <footer v-if="total > limit">
              <button :disabled="!offset || loading" @click="offset -= limit">Previous</button>
              <button :disabled="offset + limit >= total || loading" @click="offset += limit">Next</button>
            </footer>
          </div>
          <article v-if="current">
            <h3>{{ current.name }}</h3>
            <small>{{ current.id }}</small>
            <template v-if="'questions' in current">
              <h4>Questions · {{ current.status }}</h4>
              <p v-for="question in current.questions" :key="question.key">
                {{ question.label }} · {{ question.type }} {{ question.required ? ' · Required' : '' }}
                <small>{{ question.key }} {{ question.options.join(' · ') }}</small>
              </p>
              <h4 v-if="current.branches.length">Answer paths</h4>
              <p v-for="(rule, i) in current.branches" :key="i">{{ rule.from }} = {{ rule.equals }} → {{ rule.to ?? 'Finish' }}</p>
              <p v-if="summaryIssue" role="alert">{{ summaryIssue }}</p>
              <template v-if="summary">
                <h4>Responses · {{ summary.total }}</h4>
                <div v-for="item in summary.items" :key="item.key" class="result">
                  <strong>{{ item.label }}</strong>
                  <small>{{ item.answered }} answered · {{ summary.total - item.answered }} skipped</small>
                  <p v-if="item.average !== null">Mean rating · {{ item.average.toFixed(2) }} / 5</p>
                  <p v-for="count in item.counts" :key="String(count.value)">{{ count.value }} · {{ count.count }}</p>
                </div>
              </template>
            </template>
            <template v-else>
              <p>{{ current.description }}</p>
              <h4>{{ current.archivedAt ? 'Archived' : 'Active' }} · {{ current.visibility }}</h4>
              <p>Time zone · {{ current.timezone }}</p>
              <p>Host ID · {{ current.hostId ?? 'Unassigned' }}</p>
              <p>Appointment · {{ current.durationMinutes }} minutes</p>
              <p>Booking buffer · {{ current.bufferMinutes }} minutes</p>
            </template>
          </article>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.review-grid { display: grid; grid-template-columns: minmax(200px, 32%) minmax(0, 1fr); overflow-wrap: anywhere; }
.record, article, .empty, footer, [role=alert] { padding: 16px 20px; }
.record { display: block; text-align: left; width: 100%; border: 0; background: transparent; color: inherit; cursor: pointer; }
.record:hover, .record[aria-pressed=true] { background: #eef3ff; color: #2549a9; }
article { border-left: 1px solid #e6e8ed; }
h3, p { margin: 6px 0; }
p, small, label { font-size: 13px; }
small { display: block; color: #68748a; margin-top: 5px; }
.result { border-top: 1px solid #e6e8ed; padding: 12px 0; }
footer { display: flex; gap: 12px; }
@media (max-width: 760px) { .review-grid { grid-template-columns: 1fr; } }
</style>
