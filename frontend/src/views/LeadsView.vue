<script setup lang="ts">
import { ref, watch } from 'vue';
import { action } from '../services/actions.ts';

interface Lead {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  notes: string | null;
  source: string | null;
  status: string;
  owner: { name: string } | null;
  score: number;
  reason: string | null;
  answers: Record<string, string | number | boolean>;
  opportunity: { name: string; id: string } | null;
  companyId: string | null;
  contactId: string | null;
}
const props = defineProps<{ agentRunning: boolean }>();
const query = ref('');
const status = ref('');
const offset = ref(0);
const rows = ref<Lead[]>([]);
const total = ref(0);
const error = ref('');
const loading = ref(false);
const expanded = ref('');
const revision = ref(0);
watch([query, status], () => { offset.value = 0; expanded.value = ''; });
watch([query, status, offset, revision, () => props.agentRunning], (_, __, cleanup) => {
  const controller = new AbortController();
  loading.value = true;
  error.value = '';
  const timer = setTimeout(async () => {
    try {
      const data = await action<{ leads: Lead[]; total: number }>('leads.search', {
        query: query.value.trim() || undefined, status: status.value || undefined, offset: offset.value,
      }, controller.signal);
      if (controller.signal.aborted) return;
      if (offset.value && offset.value >= data.total) { offset.value = 0; return; }
      rows.value = data.leads;
      total.value = data.total;
    } catch (cause) {
      if (!controller.signal.aborted) error.value = cause instanceof Error ? cause.message : 'Could not load leads';
    } finally {
      if (!controller.signal.aborted) loading.value = false;
    }
  }, 200);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true });
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div><h2>Leads <span class="contacts-total">{{ total }}</span></h2><p>Review prospect details and qualification answers.</p></div>
        <button class="contacts-refresh" :disabled="loading" @click="revision++">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar">
          <label class="contacts-search"><input v-model="query" type="search" placeholder="Search name, email or phone" aria-label="Search leads" /></label>
          <select v-model="status" aria-label="Lead status">
            <option value="">All statuses</option><option value="new">New</option>
            <option value="converted">Converted</option><option value="disqualified">Disqualified</option>
          </select>
        </div>
        <p v-if="error" class="contacts-error" role="alert">{{ error }}</p>
        <div v-else class="contacts-table-scroll">
          <table class="contacts-table">
            <thead><tr><th>Lead</th><th>Source</th><th>Owner</th><th>Score</th><th>Status</th></tr></thead>
            <tbody>
              <template v-for="row in rows" :key="row.id">
                <tr>
                  <td><button :aria-expanded="expanded === row.id" @click="expanded = expanded === row.id ? '' : row.id">{{ expanded === row.id ? '▾' : '▸' }} {{ row.name }}</button></td>
                  <td>{{ row.source || '—' }}</td><td>{{ row.owner?.name || 'Unassigned' }}</td>
                  <td>{{ row.score }}/100</td><td>{{ row.status }}</td>
                </tr>
                <tr v-if="expanded === row.id"><td colspan="5">
                  <p>{{ row.email }} {{ row.phone }}</p><p>{{ row.notes }}</p>
                  <a v-if="row.contactId" :href="'#contacts/' + encodeURIComponent(row.contactId)">Open contact</a>
                  <a v-if="row.companyId" :href="'#companies/' + encodeURIComponent(row.companyId)">Open company</a>
                  <p v-for="(answer, question) in row.answers" :key="question"><strong>{{ question }}</strong> {{ answer }}</p>
                  <p v-if="row.reason">Disqualification reason — {{ row.reason }}</p>
                  <p v-if="row.opportunity">Opportunity — {{ row.opportunity.name }} ({{ row.opportunity.id }})</p>
                </td></tr>
              </template>
              <tr v-if="!rows.length"><td colspan="5">{{ loading ? 'Loading…' : 'No leads found. Create a lead in chat.' }}</td></tr>
            </tbody>
          </table>
        </div>
        <div v-if="total > 20" class="contacts-toolbar">
          <button :disabled="!offset || loading" @click="offset -= 20">Previous</button>
          {{ offset + 1 }}–{{ offset + rows.length }} of {{ total }}
          <button :disabled="offset + rows.length >= total || loading" @click="offset += 20">Next</button>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
button, select { color: inherit; font: inherit; cursor: pointer; }
select { background: transparent; border: 1px solid #ddd; border-radius: 8px; padding: 8px; }
td button { font-weight: 600; }
td a { margin-right: 16px; }
td[colspan] { white-space: normal; overflow-wrap: anywhere; }
</style>
