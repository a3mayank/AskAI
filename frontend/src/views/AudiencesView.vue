<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { action } from '../services/actions.ts';

type Scalar = string | number | boolean | null;
interface Row {
  id: string;
  recordType: string;
  name?: string;
  label?: string;
  mode?: string;
  rules?: { field: string; operator: string; value?: Scalar }[];
  type?: string;
  helpText?: string;
  archivedAt?: string;
  validation?: Record<string, number>;
  options?: { label: string; retired: boolean }[];
  _count?: { values: number };
}
const operators: Record<string, string> = {
  eq: 'is', ne: 'is not', contains: 'contains', lt: '<', lte: '≤', gt: '>', gte: '≥', empty: 'is empty', present: 'is set',
};
interface Detail {
  labels?: Record<string, string>;
  total: number;
  records?: { recordId: string; recordName: string; values: Record<string, Scalar> }[];
  values?: { recordId: string; recordName: string; value: Scalar }[];
}
const props = defineProps<{ section: 'smart_lists' | 'custom_fields'; agentRunning: boolean }>();
const lists = computed(() => props.section === 'smart_lists');
const title = computed(() => lists.value ? 'Smart Lists' : 'Custom Fields');
const query = ref('');
const archived = ref(false);
const offset = ref(0);
const revision = ref(0);
const rows = ref<Row[]>([]);
const total = ref(0);
const selected = ref('');
const detailOffset = ref(0);
const detail = ref<Detail>();
const loading = ref(false);
const error = ref('');
const detailError = ref('');
const exporting = ref(false);
const limit = 20;

watch([query, archived], () => { offset.value = 0; });
watch([query, archived, offset, revision, () => props.agentRunning], (_, __, cleanup) => {
  const controller = new AbortController();
  const { signal } = controller;
  loading.value = true;
  error.value = '';
  selected.value = '';
  const timer = setTimeout(async () => {
    try {
      const result = await action<{ lists?: Row[]; fields?: Row[]; total: number }>(props.section + '.list', {
        offset: offset.value, limit, query: query.value.trim() || undefined,
        includeArchived: lists.value ? undefined : archived.value,
      }, signal);
      if (signal.aborted) return;
      rows.value = result.lists ?? result.fields ?? [];
      total.value = result.total;
      if (offset.value && offset.value >= total.value) offset.value = 0;
    } catch (cause) {
      if (!signal.aborted) error.value = cause instanceof Error ? cause.message : 'Could not load records';
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  }, 150);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true });

function toggle(id: string) {
  detailOffset.value = 0;
  selected.value = selected.value === id ? '' : id;
}
watch([selected, detailOffset], async ([id, offset], _, cleanup) => {
  detail.value = undefined;
  detailError.value = '';
  if (!id) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  try {
    const key = lists.value ? 'smart_lists.preview' : 'custom_fields.get';
    const args = lists.value ? { listId: id } : { fieldId: id };
    const result = await action<Detail>(key, { ...args, offset, limit }, controller.signal);
    if (!controller.signal.aborted) detail.value = result;
  } catch (cause) {
    if (!controller.signal.aborted) detailError.value = cause instanceof Error ? cause.message : 'Unable to load records';
  }
});
async function download(row: Row) {
  exporting.value = true;
  detailError.value = '';
  try {
    let cursor: number | null = 0;
    const parts: string[] = [];
    do {
      const result: { csv: string; nextOffset: number | null } = await action('smart_lists.export', { listId: row.id, offset: cursor, limit: 100 });
      parts.push(cursor === 0 ? result.csv : result.csv.slice(result.csv.indexOf('\n') + 1));
      cursor = result.nextOffset;
    } while (cursor !== null);
    const url = URL.createObjectURL(new Blob(parts, { type: 'text/csv;charset=utf-8' }));
    const link = document.createElement('a');
    link.download = row.name + '.csv';
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (cause) {
    detailError.value = cause instanceof Error ? cause.message : 'CSV export failed';
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div><h2>{{ title }} <span class="contacts-total">{{ total }}</span></h2>
          <p>{{ lists ? 'Open a list to check current matches or download a CSV.' : 'Inspect field settings and values saved through chat.' }}</p>
        </div>
        <button class="contacts-refresh" :disabled="loading" @click="revision++">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar">
          <label class="contacts-search"><input v-model="query" type="search" :placeholder="'Search ' + title" :aria-label="'Search ' + title" maxlength="200" /></label>
          <label v-if="!lists"><input v-model="archived" type="checkbox" /> Include archived</label>
        </div>
        <p v-if="error" class="contacts-error" role="alert">{{ error }}</p>
        <p v-else-if="!total" class="empty">{{ loading ? 'Loading…' : 'No matches. Try a different search or create one in chat.' }}</p>
        <article v-for="row in error ? [] : rows" :key="row.id">
          <button class="summary" :aria-expanded="selected === row.id" @click="toggle(row.id)">
            <strong>{{ row.name || row.label }}</strong>
            <span>{{ row.recordType }}</span>
            <span>{{ lists ? row.rules?.length + (row.rules?.length === 1 ? ' rule · match ' : ' rules · match ') + row.mode : row.type + ' · ' + row._count?.values + ' saved' }}</span>
            <span v-if="row.archivedAt">Archived</span>
            <span>{{ selected === row.id ? 'Hide ▴' : 'View ▾' }}</span>
          </button>
          <div v-if="selected === row.id" class="details">
            <template v-if="lists">
              <p v-for="(rule, i) in row.rules" :key="i">{{ detail?.labels?.[rule.field] ?? rule.field }} {{ operators[rule.operator] }} {{ rule.value }}</p>
              <button class="contacts-refresh" :disabled="exporting" @click="download(row)">{{ exporting ? 'Exporting…' : 'Download CSV' }}</button>
            </template>
            <template v-else>
              <p v-if="row.helpText">{{ row.helpText }}</p>
              <p v-for="(bound, key) in row.validation" :key="key">{{ key }} · {{ bound }}</p>
              <p v-for="option in row.options" :key="option.label">{{ option.label }} {{ option.retired ? '(retired)' : '' }}</p>
            </template>
            <p v-if="detailError" role="alert">{{ detailError }}</p>
            <p v-else-if="!detail">Loading…</p>
            <template v-else>
              <h3>{{ detail.total }} {{ lists ? 'matching records' : 'saved values' }}</h3>
              <p v-for="item in detail.records" :key="item.recordId">
                <strong>{{ item.recordName }}</strong>
                <span v-for="(value, key) in item.values" :key="key"> · {{ detail.labels?.[key] ?? key }} = {{ value ?? '—' }}</span>
              </p>
              <p v-for="item in detail.values" :key="item.recordId"><strong>{{ item.recordName }}</strong> · {{ item.value }}</p>
              <div v-if="detail.total > limit" class="contacts-toolbar">
                <button :disabled="!detailOffset" @click="detailOffset -= limit">Previous matches</button>
                {{ detailOffset + 1 }}–{{ Math.min(detailOffset + limit, detail.total) }} of {{ detail.total }}
                <button :disabled="detailOffset + limit >= detail.total" @click="detailOffset += limit">Next matches</button>
              </div>
            </template>
          </div>
        </article>
        <div v-if="total > limit" class="contacts-toolbar">
          <button :disabled="!offset || loading" @click="offset -= limit">Previous</button>
          {{ offset + 1 }}–{{ Math.min(offset + limit, total) }} of {{ total }}
          <button :disabled="offset + limit >= total || loading" @click="offset += limit">Next</button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
article, .empty { padding: 18px 22px; border-top: 1px solid #e5e7eb; overflow-wrap: anywhere; }
button { cursor: pointer; color: inherit; font: inherit; }
button:disabled { opacity: .5; }
.summary { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; width: 100%; text-align: left; }
.summary span { color: #606c7c; }
.summary span:last-child { margin-left: auto; color: #315cbe; }
.details { margin-top: 14px; border-left: 2px solid #cbd5e1; padding-left: 16px; }
.details p { margin: 8px 0; }
h3 { margin: 16px 0 8px; font-size: 15px; }
</style>
