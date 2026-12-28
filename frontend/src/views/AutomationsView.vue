<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { action } from '../services/actions.ts';

type Step = {
  type: 'message' | 'task' | 'add_tag' | 'remove_tag';
  delayMinutes: number;
  templateId?: string;
  title?: string;
  tagId?: string;
  values?: Record<string, unknown>;
};
interface Definition {
  id: string;
  name: string;
  listId: string | null;
  contactIds: string[];
  status: string;
  steps: Step[];
  startsAt: string | null;
}
interface Receipt {
  id: string;
  position: number;
  contactId: string;
  runAt: string;
  finishedAt: string | null;
  status: string;
  reason: string | null;
  resultId: string | null;
  payload: { type: string; channel?: string; address?: string; body?: string; subject?: string; title?: string; label?: string };
}
interface Metrics {
  total: number;
  audience: number;
  completed: number;
  delivered: number;
  skipped: number;
  failed: number;
  pending: number;
  waiting: number;
}
interface Detail extends Definition { report: Metrics; jobs: Receipt[] }
interface Validation { valid: boolean; errors: string[]; contacts: number; jobs: number }

const props = defineProps<{ section: 'campaigns' | 'workflows'; agentRunning: boolean }>();
const campaign = computed(() => props.section === 'campaigns');
const title = computed(() => campaign.value ? 'Campaigns' : 'Workflows');
const query = ref('');
const status = ref('');
const refresh = ref(0);
const offset = ref(0);
const limit = 20;
const rows = ref<Definition[]>([]);
const total = ref(0);
const selected = ref('');
const detail = ref<Detail>();
const validation = ref<Validation>();
const historyOffset = ref(0);
const error = ref('');
const detailError = ref('');
const loading = ref(false);
const pending = ref(false);
const timestamp = (stamp: string) => new Date(stamp).toLocaleString();
const operators = { task: 'Create task', add_tag: 'Add tag', remove_tag: 'Remove tag', message: 'Message template' };
function toggle(id: string) {
  historyOffset.value = 0;
  selected.value = selected.value === id ? '' : id;
}
watch([query, status], () => { offset.value = 0; });
watch([query, status, offset], () => { selected.value = ''; });
watch([query, status, offset, refresh, () => props.agentRunning], (_, __, cleanup) => {
  const controller = new AbortController();
  const signal = controller.signal;
  error.value = '';
  loading.value = true;
  const timer = setTimeout(async () => {
    try {
      const data = await action<{ items: Definition[]; total: number }>(props.section + '.list',
        { query: query.value.trim() || undefined, status: status.value || undefined, limit, offset: offset.value }, signal);
      if (signal.aborted) return;
      rows.value = data.items;
      total.value = data.total;
      if (selected.value && !rows.value.some(item => item.id === selected.value)) selected.value = '';
      if (offset.value && offset.value >= total.value) offset.value = 0;
    } catch (cause) {
      if (!signal.aborted) error.value = cause instanceof Error ? cause.message : 'Could not load definitions';
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  }, 160);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true });

watch([selected, historyOffset, refresh, () => props.agentRunning], async ([id, skip], _, cleanup) => {
  validation.value = undefined;
  if (!id) { detail.value = undefined; return; }
  if (id !== detail.value?.id) detail.value = undefined;
  const controller = new AbortController();
  const signal = controller.signal;
  cleanup(() => controller.abort());
  pending.value = true;
  detailError.value = '';
  try {
    const key = campaign.value ? { campaignId: id } : { workflowId: id };
    const result = await action<Detail>(props.section + '.get', { ...key, offset: skip, limit }, signal);
    if (signal.aborted) return;
    detail.value = result;
    if (!campaign.value && result.status === 'draft') {
      const report = await action<Validation>('workflows.validate', key, signal);
      if (!signal.aborted) validation.value = report;
    }
  } catch (cause) {
    if (!signal.aborted) detailError.value = cause instanceof Error ? cause.message : 'Could not load progress';
  } finally {
    if (!signal.aborted) pending.value = false;
  }
});
const timer = setInterval(() => {
  if (!document.hidden && !pending.value && !loading.value && !props.agentRunning && rows.value.some(item => item.status === 'running')) refresh.value++;
}, 6000);
onUnmounted(() => clearInterval(timer));
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div>
          <h2>{{ title }} <span class="contacts-total">{{ total }}</span></h2>
          <p>{{ campaign ? 'Review audience, scheduled messages and simulated deliveries.' : 'Inspect steps, validation and execution history for each contact.' }}</p>
        </div>
        <button class="contacts-refresh" :disabled="loading" @click="refresh++">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar">
          <label class="contacts-search"><input v-model="query" type="search" :placeholder="'Search ' + title" :aria-label="'Search ' + title" maxlength="200"></label>
          <select v-model="status" :aria-label="title + ' status'">
            <option value="">All statuses</option>
            <option v-for="choice in campaign ? ['draft', 'running', 'paused', 'completed'] : ['draft', 'running', 'listening', 'paused', 'completed']" :key="choice" :value="choice">{{ choice }}</option>
          </select>
        </div>
        <p v-if="error" class="contacts-error" role="alert">{{ error }}</p>
        <p v-else-if="!total" class="empty">{{ loading ? 'Loading…' : 'No matching ' + section + '. Create a draft in chat.' }}</p>
        <article v-for="row in error ? [] : rows" :key="row.id">
          <button class="summary" :aria-expanded="selected === row.id" @click="toggle(row.id)">
            <strong>{{ row.name }}</strong>
            <span class="badge" :class="row.status">{{ row.status }}</span>
            <span>{{ row.steps.length }} {{ row.steps.length === 1 ? 'step' : 'steps' }}</span>
            <span>{{ row.listId ? 'Smart list' : row.contactIds.length + ' contacts' }}</span>
            <span>{{ row.startsAt ? timestamp(row.startsAt) : 'After approval' }}</span>
            <span>{{ selected === row.id ? 'Hide ▴' : 'Review ▾' }}</span>
          </button>
          <p v-if="selected === row.id && detailError" role="alert">{{ detailError }}</p>
          <div v-else-if="selected === row.id && detail" class="details">
            <p>{{ campaign ? 'Campaign' : 'Workflow' }} ID · {{ row.id }}</p>
            <p>{{ row.listId ? 'Smart list ID · ' + row.listId : 'Contact IDs · ' + (row.contactIds.join(', ') || 'Not selected') }}</p>
            <ol>
              <li v-for="(step, index) in detail.steps" :key="index">
                <strong>{{ operators[step.type] }}</strong> · {{ step.title || step.templateId || step.tagId }}
                <span>{{ step.delayMinutes ? 'After ' + step.delayMinutes + ' min' : 'No delay' }}</span>
                <p v-for="(value, key) in step.values" :key="key">{{ key }} · {{ value }}</p>
              </li>
            </ol>
            <p v-if="validation" :class="{ invalid: !validation.valid }">
              {{ validation.valid ? 'Valid · ' + validation.contacts + ' contacts · ' + validation.jobs + ' operations' : validation.errors.join(' ') }}
            </p>
            <p v-if="detail.status === 'paused'">Ask in chat to {{ campaign ? 'resume this campaign' : 'republish this workflow' }}. Overdue steps can run immediately after approval.</p>
            <p v-if="detail.status === 'draft'">Use chat to {{ campaign ? 'launch this campaign' : 'publish this workflow' }} and review the approval card.</p>
            <template v-else>
              <h3>{{ campaign ? 'Local performance' : 'Execution history' }}</h3>
              <p>{{ detail.report.audience }} contacts · {{ detail.report.delivered }} simulated deliveries · {{ detail.report.completed }} internal actions · {{ detail.report.pending + detail.report.waiting }} remaining · {{ detail.report.skipped }} skipped · {{ detail.report.failed }} failed</p>
              <div v-for="item in detail.jobs" :key="item.id" class="receipt">
                <a :href="'#contacts/' + encodeURIComponent(item.contactId)">Contact {{ item.contactId }}</a>
                <p>Step {{ item.position }} · {{ item.payload.channel || item.payload.type }} · <strong>{{ item.status }}</strong></p>
                <small>{{ item.finishedAt ? 'Finished ' + timestamp(item.finishedAt) : 'Planned ' + timestamp(item.runAt) }}</small>
                <p v-if="item.reason" class="invalid">{{ item.reason }}</p>
                <details>
                  <summary>Approved content</summary>
                  <p>{{ item.payload.address || item.payload.title || item.payload.label }}</p>
                  <strong v-if="item.payload.subject">{{ item.payload.subject }}</strong>
                  <p v-if="item.payload.body" class="body">{{ item.payload.body }}</p>
                  <small v-if="item.resultId">Result ID · {{ item.resultId }}</small>
                </details>
              </div>
              <div v-if="detail.report.total > limit" class="contacts-toolbar">
                <button :disabled="!historyOffset || pending" @click="historyOffset -= limit">Previous steps</button>
                {{ historyOffset + 1 }}–{{ historyOffset + detail.jobs.length }} of {{ detail.report.total }}
                <button :disabled="historyOffset + limit >= detail.report.total || pending" @click="historyOffset += limit">Next steps</button>
              </div>
            </template>
          </div>
          <p v-else-if="selected === row.id">Loading…</p>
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
article, .empty { padding: 18px 22px; border-top: 1px solid #e2e8f0; overflow-wrap: anywhere; }
button, select, summary { cursor: pointer; color: inherit; font: inherit; }
button:disabled { opacity: .5; }
select { padding: 8px; border: 1px solid #cbd5e1; border-radius: 8px; }
.summary { display: flex; flex-wrap: wrap; align-items: center; width: 100%; gap: 14px; text-align: left; }
.summary span, small, li span { color: #59667a; font-size: 13px; }
.summary span:last-child { margin-left: auto; color: #315cbe; }
.badge { background: #f1f5f9; border-radius: 12px; padding: 3px 10px; }
.badge.listening, .badge.running, .badge.completed { background: #e2f3e7; color: #215d40; }
.badge.paused { background: #fff4da; color: #885117; }
.details { padding: 14px 0 0 14px; border-left: 2px solid #d1dbdf; margin-top: 14px; }
ol { list-style: decimal; padding-left: 22px; }
li, article p, summary { margin: 8px 0; }
li span { margin-left: 12px; }
h3 { font-size: 16px; margin-top: 18px; }
.receipt { padding: 12px; border-radius: 8px; margin-top: 10px; background: #f5f7fa; }
.invalid, [role=alert] { color: #a3312a; }
.body { white-space: pre-wrap; }
a { color: #2255ad; }
</style>
