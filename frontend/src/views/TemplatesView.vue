<script setup lang="ts">
import { ref, watch, onUnmounted } from 'vue';
import { action } from '../services/actions.ts';

interface Version {
  version: number;
  subject: string | null;
  body: string;
  variables: string[];
  createdAt: string;
}
interface TemplateRow {
  id: string;
  name: string;
  archivedAt: string | null;
  channel: 'email' | 'sms';
  current: Version;
  version: number;
}
const props = defineProps<{ agentRunning: boolean }>();
const query = ref('');
const channel = ref('');
const archived = ref(false);
const offset = ref(0);
const total = ref(0);
const limit = 20;
const refresh = ref(0);
const rows = ref<TemplateRow[]>([]);
const selected = ref<TemplateRow>();
const versions = ref<Version[]>([]);
const versionOffset = ref(0);
const loading = ref(false);
const error = ref('');
const detailError = ref('');
const loadingHistory = ref(false);
const values = ref<Record<string, string>>({});
const rendered = ref<{ subject: string | null; body: string }>();
const rendering = ref(false);
const renderError = ref('');

watch([query, channel, archived], () => { offset.value = 0; });
watch([query, channel, archived, offset, refresh, () => props.agentRunning], (_, __, cleanup) => {
  const controller = new AbortController();
  const signal = controller.signal;
  error.value = '';
  loading.value = true;
  selected.value = undefined;
  const timer = setTimeout(async () => {
    try {
      const data = await action<{ templates: TemplateRow[]; total: number }>('templates.search', {
        query: query.value.trim() || undefined, channel: channel.value || undefined, includeArchived: archived.value,
        offset: offset.value, limit,
      }, signal);
      if (signal.aborted) return;
      rows.value = data.templates;
      total.value = data.total;
      if (offset.value && offset.value >= data.total) offset.value = 0;
    } catch (cause) {
      if (!signal.aborted) error.value = cause instanceof Error ? cause.message : 'Unable to load templates';
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  }, 180);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true });
function toggle(row: TemplateRow) {
  versionOffset.value = 0;
  values.value = {};
  selected.value = selected.value?.id === row.id ? undefined : row;
}
watch([selected, versionOffset], async ([row, skip], _, cleanup) => {
  if (!row) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  loadingHistory.value = true;
  detailError.value = '';
  try {
    const data = await action<{ versions: Version[] }>('templates.get', { templateId: row.id, offset: skip, limit }, controller.signal);
    if (!controller.signal.aborted) versions.value = data.versions;
  } catch (cause) {
    if (!controller.signal.aborted) detailError.value = cause instanceof Error ? cause.message : 'Unable to load history';
  } finally {
    if (!controller.signal.aborted) loadingHistory.value = false;
  }
});
let request: AbortController | undefined;
watch([selected, values], () => {
  request?.abort();
  rendered.value = undefined;
  renderError.value = '';
  rendering.value = false;
}, { deep: true, flush: 'sync' });
onUnmounted(() => request?.abort());
async function preview(row: TemplateRow) {
  request?.abort();
  const controller = new AbortController();
  request = controller;
  rendering.value = true;
  renderError.value = '';
  try {
    const result = await action<{ subject: string | null; body: string }>('templates.render',
      { templateId: row.id, expectedVersion: row.version, values: values.value }, controller.signal);
    if (!controller.signal.aborted) rendered.value = result;
  } catch (cause) {
    if (!controller.signal.aborted) renderError.value = cause instanceof Error ? cause.message : 'Unable to render template';
  } finally {
    if (!controller.signal.aborted) rendering.value = false;
  }
}
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div>
          <h2>Message Templates <span class="contacts-total">{{ total }}</span></h2>
          <p>Preview reusable email and SMS messages with sample values.</p>
        </div>
        <button class="contacts-refresh" :disabled="loading" @click="refresh++">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar">
          <label class="contacts-search"><input v-model="query" type="search" placeholder="Search name or content" aria-label="Search templates" maxlength="200" /></label>
          <select v-model="channel" aria-label="Channel">
            <option value="">All channels</option><option value="email">Email</option><option value="sms">SMS</option>
          </select>
          <label><input v-model="archived" type="checkbox" /> Include archived</label>
        </div>
        <p v-if="error" class="contacts-error" role="alert">{{ error }}</p>
        <p v-else-if="!total" class="empty">{{ loading ? 'Loading…' : 'No matching templates. Create one in chat.' }}</p>
        <article v-for="row in error ? [] : rows" :key="row.id">
          <button class="summary" :aria-expanded="selected?.id === row.id" @click="toggle(row)">
            <strong>{{ row.name }}</strong><span>{{ row.channel === 'sms' ? 'SMS' : 'Email' }}</span>
            <span>Version {{ row.version }}</span><span v-if="row.archivedAt">Archived</span>
            <span>{{ selected?.id === row.id ? 'Hide ▴' : 'View ▾' }}</span>
          </button>
          <p class="snippet">{{ row.current.subject || row.current.body }}</p>
          <div v-if="selected?.id === row.id" class="expanded">
            <div v-if="!row.archivedAt">
              <h3>Sample preview</h3>
              <form @submit.prevent="preview(row)">
                <label v-for="variable in row.current.variables" :key="variable">{{ variable }}
                  <input v-model="values[variable]" type="text" maxlength="5000" />
                </label>
                <button class="contacts-refresh" :disabled="rendering">{{ rendering ? 'Rendering…' : 'Preview' }}</button>
              </form>
              <p v-if="renderError" role="alert">{{ renderError }}</p>
              <div v-if="rendered" class="sample" aria-live="polite">
                <strong v-if="rendered.subject">{{ rendered.subject }}</strong>
                <p>{{ rendered.body }}</p>
              </div>
            </div>
            <div>
              <h3>Version history</h3>
              <p v-if="detailError" role="alert">{{ detailError }}</p>
              <p v-else-if="loadingHistory">Loading…</p>
              <template v-else>
                <div v-for="version in versions" :key="version.version" class="revision">
                  <small>Version {{ version.version }} · {{ new Date(version.createdAt).toLocaleString() }}</small>
                  <strong v-if="version.subject">{{ version.subject }}</strong>
                  <p>{{ version.body }}</p>
                  <small v-if="version.variables.length">Variables · {{ version.variables.join(', ') }}</small>
                </div>
                <div v-if="row.version > limit" class="contacts-toolbar">
                  <button :disabled="!versionOffset" @click="versionOffset -= limit">Newer</button>
                  <button :disabled="versionOffset + limit >= row.version" @click="versionOffset += limit">Older</button>
                </div>
              </template>
            </div>
          </div>
        </article>
        <div v-if="total > limit" class="contacts-toolbar">
          <button :disabled="!offset || loading" @click="offset -= limit">Previous</button>
          {{ offset + 1 }}–{{ Math.min(total, offset + limit) }} of {{ total }}
          <button :disabled="offset + limit >= total || loading" @click="offset += limit">Next</button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
article, .empty { padding: 18px 22px; border-top: 1px solid #e5e7eb; overflow-wrap: anywhere; }
button, select { cursor: pointer; font: inherit; color: inherit; }
button:disabled { opacity: .5; }
.summary { display: flex; gap: 14px; flex-wrap: wrap; align-items: center; width: 100%; text-align: left; }
.summary span, small, .snippet { color: #59667a; font-size: 13px; }
.summary span:last-child { margin-left: auto; color: #2955b1; }
.snippet { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; margin-top: 6px; }
.expanded { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: 20px; margin-top: 18px; }
.expanded > div { min-width: 0; }
h3 { font-size: 15px; margin-bottom: 12px; }
.revision, .sample { background: #f4f7fb; padding: 12px; border-radius: 10px; margin-top: 10px; }
.sample { background: #eff8f2; }
.revision strong, form label { display: block; margin: 8px 0; }
.expanded p { white-space: pre-wrap; margin: 6px 0; }
form input, select { border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px; }
form input { display: block; width: 100%; margin-top: 5px; }
[role=alert] { color: #aa2835; }
</style>
