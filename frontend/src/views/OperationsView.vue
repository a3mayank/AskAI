<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { action } from '../services/actions.ts';

type Section = 'opportunities' | 'pipelines' | 'tasks';
interface Row {
  id: string;
  name?: string;
  title?: string;
  description?: string;
  amount?: string;
  owner?: { name: string };
  stage?: { name: string; pipeline: { name: string } };
  status?: string;
  priority?: string;
  dueAt?: string;
  expectedClose?: string;
  archivedAt?: string;
  stages?: { id: string; name: string; probability: number; _count: { opportunities: number } }[];
  opportunityId?: string;
  contactId?: string;
  companyId?: string;
  leadId?: string;
}
const props = defineProps<{ section: Section; agentRunning: boolean }>();
const titles = { opportunities: 'Opportunities', pipelines: 'Pipelines', tasks: 'Tasks' };
const filters = { opportunities: ['open', 'won', 'lost'], tasks: ['open', 'completed', 'cancelled'], pipelines: [] };
const query = ref('');
const status = ref('');
const offset = ref(0);
const rows = ref<Row[]>([]);
const total = ref(0);
const revision = ref(0);
const error = ref('');
const loading = ref(false);
const expanded = ref('');
const pipeline = computed(() => props.section === 'pipelines');
const deals = computed(() => props.section === 'opportunities');
function localTime(iso?: string) {
  return iso ? new Date(iso).toLocaleString() : '—';
}
watch([query, status], () => { offset.value = 0; expanded.value = ''; });
watch([query, status, offset, revision, () => props.agentRunning], (_, __, cleanup) => {
  const controller = new AbortController();
  loading.value = true;
  error.value = '';
  const timer = setTimeout(async () => {
    try {
      const input = pipeline.value ? { includeArchived: true } : { offset: offset.value, status: status.value || undefined };
      const key = props.section + (pipeline.value ? '.list' : '.search');
      const result = await action<Partial<Record<Section, Row[]>> & { total?: number }>(
        key, { ...input, query: query.value.trim() || undefined }, controller.signal);
      if (controller.signal.aborted) return;
      rows.value = result[props.section] ?? [];
      total.value = result.total ?? rows.value.length;
      if (offset.value && offset.value >= total.value) offset.value = 0;
    } catch (cause) {
      if (!controller.signal.aborted) error.value = cause instanceof Error ? cause.message : 'Could not load records';
    } finally {
      if (!controller.signal.aborted) loading.value = false;
    }
  }, 180);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true });
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div><h2>{{ titles[section] }} <span class="contacts-total">{{ total }}</span></h2>
          <p>{{ pipeline ? 'Stages in sales order, with win probabilities and deal counts.' : deals ? 'Track deal value, ownership and expected close dates.' : 'Check assignments, deadlines and follow-ups.' }}</p>
        </div>
        <button class="contacts-refresh" :disabled="loading" @click="revision++">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar">
          <label class="contacts-search"><input v-model="query" type="search" :placeholder="'Search ' + section" :aria-label="'Search ' + section" /></label>
          <select v-if="!pipeline" v-model="status" aria-label="Filter status">
            <option value="">All statuses</option>
            <option v-for="item in filters[section]" :key="item" :value="item">{{ item }}</option>
          </select>
        </div>
        <p v-if="error" class="contacts-error" role="alert">{{ error }}</p>
        <div v-else class="contacts-table-scroll">
          <table class="contacts-table">
            <thead><tr>
              <th>{{ pipeline ? 'Pipeline' : deals ? 'Opportunity' : 'Task' }}</th>
              <th v-if="pipeline">Stages</th>
              <template v-else><th>Owner</th><th>{{ deals ? 'Value' : 'Priority' }}</th><th v-if="deals">Stage</th><th>{{ deals ? 'Expected close' : 'Due' }}</th></template>
              <th>Status</th>
            </tr></thead>
            <tbody>
              <template v-for="row in rows" :key="row.id">
                <tr>
                  <td>
                    <strong v-if="pipeline">{{ row.name }}</strong>
                    <button v-else :aria-expanded="expanded === row.id" @click="expanded = expanded === row.id ? '' : row.id">
                      {{ expanded === row.id ? '▾' : '▸' }} {{ row.name || row.title }}
                    </button>
                  </td>
                  <td v-if="pipeline">
                    <ol><li v-for="stage in row.stages" :key="stage.id">{{ stage.name }} · {{ stage.probability }}% · {{ stage._count.opportunities }} deals</li></ol>
                    <span v-if="!row.stages?.length">No stages</span>
                  </td>
                  <template v-else>
                    <td>{{ row.owner?.name || 'Unassigned' }}</td>
                    <td>{{ deals ? row.amount : row.priority }}</td>
                    <td v-if="deals">{{ row.stage ? row.stage.pipeline.name + ' / ' + row.stage.name : 'Unstaged' }}</td>
                    <td>{{ localTime(row.expectedClose || row.dueAt) }}</td>
                  </template>
                  <td>{{ pipeline ? (row.archivedAt ? 'Archived' : 'Active') : row.status }}</td>
                </tr>
                <tr v-if="expanded === row.id"><td :colspan="deals ? 6 : 5">
                  <p>{{ row.description }}</p>
                  <p>ID · {{ row.id }}</p>
                  <p v-if="row.leadId">Lead · {{ row.leadId }}</p>
                  <p v-if="row.opportunityId">Opportunity · {{ row.opportunityId }}</p>
                  <a v-if="row.contactId" :href="'#contacts/' + encodeURIComponent(row.contactId)">Open contact</a>
                  <a v-if="row.companyId" :href="'#companies/' + encodeURIComponent(row.companyId)">Open company</a>
                </td></tr>
              </template>
              <tr v-if="!rows.length"><td :colspan="pipeline ? 3 : deals ? 6 : 5">{{ loading ? 'Loading…' : 'No matching ' + section + '.' }}</td></tr>
            </tbody>
          </table>
        </div>
        <div v-if="!pipeline && total > 20" class="contacts-toolbar">
          <button :disabled="!offset || loading" @click="offset -= 20">Previous</button>
          {{ offset + 1 }}–{{ offset + rows.length }} of {{ total }}
          <button :disabled="offset + rows.length >= total || loading" @click="offset += 20">Next</button>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped>
button, select { font: inherit; color: inherit; cursor: pointer; }
select { border: 1px solid #ddd; padding: 8px; border-radius: 8px; background: transparent; }
td button { font-weight: 600; }
td a { margin-right: 16px; }
ol { margin: 0; padding-left: 1.3rem; line-height: 1.8; }
td[colspan] { white-space: normal; overflow-wrap: anywhere; }
</style>
