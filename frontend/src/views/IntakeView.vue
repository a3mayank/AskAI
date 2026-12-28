<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { action } from '../services/actions.ts';

type Field = { key: string; label: string; type: string; rules: { required: boolean } };
interface RecordRow {
  id: string;
  name: string;
  eventType?: string;
  enabled?: boolean;
  workflowId?: string | null;
  conditions?: { mode: string; rules: { field: string; operator: string; value?: unknown }[] };
  publishedRevision?: number | null;
  revision?: number;
  fields?: Field[];
  published?: Field[] | null;
  _count?: { submissions: number };
}
interface Entry {
  id: string;
  createdAt: string;
  contactId: string;
  outcome?: string;
  reason?: string;
  runId?: string;
  revision?: number;
  answers?: Record<string, unknown>;
  fields?: Field[];
}
type Results<T> = { items: T[]; total: number };
const props = defineProps<{ section: 'forms' | 'triggers'; agentRunning: boolean }>();
const forms = computed(() => props.section === 'forms');
const query = ref('');
const offset = ref(0);
const selected = ref('');
const historyOffset = ref(0);
const refresh = ref(0);
const rows = ref<Results<RecordRow>>({ items: [], total: 0 });
const history = ref<Results<Entry>>({ items: [], total: 0 });
const current = computed(() => rows.value.items.find(item => item.id === selected.value));
const loading = ref(false);
const issue = ref('');
const historyIssue = ref('');
const limit = 15;
watch([query, offset], () => { selected.value = ''; });
watch(query, () => { offset.value = 0; });
watch(selected, () => { historyOffset.value = 0; });
watch([query, offset, refresh, () => props.agentRunning], (_, __, cleanup) => {
  const controller = new AbortController();
  const { signal } = controller;
  loading.value = true;
  issue.value = '';
  const timer = setTimeout(async () => {
    try {
      const result = await action<Results<RecordRow>>(props.section + '.list',
        { query: query.value.trim() || undefined, offset: offset.value, limit }, signal);
      if (signal.aborted) return;
      rows.value = result;
      if (!result.items.some(row => row.id === selected.value)) selected.value = result.items[0]?.id ?? '';
    } catch (error) {
      if (!signal.aborted) issue.value = String(error);
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  }, 150);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true });
watch([current, historyOffset, refresh, () => props.agentRunning], async (_, __, cleanup) => {
  history.value = { items: [], total: 0 };
  historyIssue.value = '';
  if (!current.value) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  try {
    const key = forms.value ? { formId: selected.value } : { triggerId: selected.value };
    const data = await action<Results<Entry>>(forms.value ? 'forms.submissions' : 'triggers.history',
      { ...key, offset: historyOffset.value, limit }, controller.signal);
    if (!controller.signal.aborted) history.value = data;
  } catch (error) {
    if (!controller.signal.aborted) historyIssue.value = String(error);
  }
});
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div>
          <h2>{{ forms ? 'Forms' : 'Event Triggers' }} <span class="contacts-total">{{ rows.total }}</span></h2>
          <p>{{ forms ? 'Review drafts, published fields and saved answers.' : 'Inspect event filters and workflow runs.' }}</p>
        </div>
        <button class="contacts-refresh" :disabled="loading" @click="refresh++">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar">
          <label class="contacts-search"><input v-model="query" type="search" maxlength="200" :placeholder="forms ? 'Search forms' : 'Search triggers'"></label>
        </div>
        <p v-if="issue" role="alert">{{ issue }}</p>
        <p v-else-if="!rows.total" class="empty">{{ loading ? 'Loading…' : query ? 'No matching records.' : 'Create a ' + (forms ? 'form' : 'trigger') + ' in chat to get started.' }}</p>
        <div v-else class="intake-grid">
          <div>
            <button v-for="row in rows.items" :key="row.id" class="record" :aria-pressed="selected === row.id" @click="selected = row.id">
              <strong>{{ row.name }}</strong>
              <small v-if="forms">{{ row.publishedRevision ? 'Published v' + row.publishedRevision : 'Draft' }} · {{ row._count?.submissions }} submissions</small>
              <small v-else>{{ row.enabled ? 'Enabled' : 'Disabled' }} · {{ row.eventType }}</small>
            </button>
            <footer v-if="rows.total > limit">
              <button :disabled="!offset || loading" @click="offset -= limit">Previous</button>
              <button :disabled="offset + limit >= rows.total || loading" @click="offset += limit">Next</button>
            </footer>
          </div>
          <article v-if="current">
            <h3>{{ current.name }}</h3>
            <small>{{ current.id }}</small>
            <template v-if="forms">
              <h4>Draft v{{ current.revision }}</h4>
              <p v-for="field in current.fields" :key="field.key">{{ field.label }} · {{ field.type }} {{ field.rules.required ? ' · Required' : '' }}</p>
              <h4 v-if="current.published">Published v{{ current.publishedRevision }}</h4>
              <p v-for="field in current.published" :key="field.key">{{ field.label }} · {{ field.key }}</p>
            </template>
            <template v-else>
              <p>Workflow · {{ current.workflowId || 'Unbound' }}</p>
              <h4>{{ current.conditions?.rules.length ? 'Match ' + current.conditions.mode : 'All events of this type' }}</h4>
              <p v-for="(rule, index) in current.conditions?.rules" :key="index">{{ rule.field }} {{ rule.operator }} {{ rule.value }}</p>
            </template>
            <h4>{{ forms ? 'Submissions' : 'Firing history' }} · {{ history.total }}</h4>
            <p v-if="historyIssue" role="alert">{{ historyIssue }}</p>
            <div v-for="entry in history.items" :key="entry.id" class="event">
              <strong>{{ entry.outcome || 'Revision ' + entry.revision }}</strong>
              <small>{{ new Date(entry.createdAt).toLocaleString() }} · {{ entry.contactId }}</small>
              <p v-if="entry.reason || entry.runId">{{ entry.reason || 'Run ' + entry.runId }}</p>
              <p v-for="field in entry.fields" :key="field.key">{{ field.label }} · {{ entry.answers?.[field.key] ?? '—' }}</p>
            </div>
            <footer v-if="history.total > limit">
              <button :disabled="!historyOffset" @click="historyOffset -= limit">Previous</button>
              <button :disabled="historyOffset + limit >= history.total" @click="historyOffset += limit">Next</button>
            </footer>
          </article>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.intake-grid { display: grid; grid-template-columns: minmax(200px, 32%) minmax(0, 1fr); overflow-wrap: anywhere; }
.record, article, .empty, footer { padding: 16px 20px; }
.record { display: block; text-align: left; width: 100%; border: 0; background: transparent; color: inherit; cursor: pointer; }
.record:hover, .record[aria-pressed=true] { background: #eef3ff; color: #2549a9; }
article { border-left: 1px solid #e6e8ed; }
h3, p { margin: 4px 0; }
p, small { font-size: 13px; }
small { display: block; color: #68748a; margin-top: 5px; }
.event { border-top: 1px solid #e6e8ed; padding: 12px 0; }
footer { display: flex; gap: 12px; }
@media (max-width: 760px) { .intake-grid { grid-template-columns: 1fr; } }
</style>
