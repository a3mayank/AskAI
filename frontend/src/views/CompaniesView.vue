<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';
import { getCompany, listCompanyContacts, searchCompanies, type Company } from '../services/companies.ts';
import type { Contact } from '../types/contacts.ts';

const props = defineProps<{ agentRunning: boolean }>();
const query = ref('');
const includeArchived = ref(false);
const companies = ref<Company[]>([]);
const total = ref(0);
const offset = ref(0);
const pageSize = 20;
const selectedId = ref('');
const detail = ref<Company>();
const contacts = ref<Contact[]>([]);
const contactTotal = ref(0);
const contactOffset = ref(0);
const showArchivedContacts = ref(false);
const loading = ref(false);
const detailLoading = ref(false);
const error = ref('');
const detailError = ref('');
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const formatDate = (value: string) => dateFormat.format(new Date(value));
const status = (company: Company) => company.mergedIntoId ? 'Merged' : company.archivedAt ? 'Archived' : 'Active';
const initials = (name: string) => name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();
let listController: AbortController | undefined;
let detailController: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

async function loadList() {
  listController?.abort();
  const controller = new AbortController();
  listController = controller;
  loading.value = true;
  error.value = '';
  try {
    const result = await searchCompanies(query.value.trim(), includeArchived.value, offset.value, pageSize, controller.signal);
    if (controller.signal.aborted) return;
    if (offset.value > 0 && offset.value >= result.total) {
      offset.value = 0;
      void loadList();
      return;
    }
    companies.value = result.companies;
    total.value = result.total;
  } catch (failure) {
    if (!controller.signal.aborted) error.value = failure instanceof Error ? failure.message : 'Could not load companies.';
  } finally { if (!controller.signal.aborted) loading.value = false; }
}
async function loadDetail() {
  detailController?.abort();
  const companyId = selectedId.value;
  if (!companyId) return;
  const controller = new AbortController();
  detailController = controller;
  detailLoading.value = true;
  detailError.value = '';
  try {
    const [company, members] = await Promise.all([
      getCompany(companyId, controller.signal),
      listCompanyContacts(companyId, contactOffset.value, pageSize, showArchivedContacts.value, controller.signal),
    ]);
    if (controller.signal.aborted) return;
    if (contactOffset.value && contactOffset.value >= members.total) { contactOffset.value = 0; void loadDetail(); return; }
    detail.value = company;
    contacts.value = members.contacts;
    contactTotal.value = members.total;
  } catch (failure) {
    if (!controller.signal.aborted) detailError.value = failure instanceof Error ? failure.message : 'Could not load company details.';
  } finally { if (!controller.signal.aborted) detailLoading.value = false; }
}
function select(id: string) {
  selectedId.value = id;
  detail.value = undefined;
  contacts.value = [];
  contactOffset.value = 0;
  showArchivedContacts.value = false;
  detailError.value = '';
  detailLoading.value = false;
  void loadDetail();
}
function closeDetail() { location.hash = 'companies'; select(''); }
function syncSelection() {
  const id = location.hash.split('/')[1] ?? '';
  select(decodeURIComponent(id));
}
function refresh() { void loadList(); void loadDetail(); }
watch([query, includeArchived], () => {
  listController?.abort();
  clearTimeout(timer);
  offset.value = 0;
  timer = setTimeout(loadList, 220);
});
watch(() => props.agentRunning, (running, prior) => { if (prior && !running) refresh(); });
onMounted(() => { void loadList(); syncSelection(); window.addEventListener('hashchange', syncSelection); });
onUnmounted(() => {
  listController?.abort(); detailController?.abort(); clearTimeout(timer);
  window.removeEventListener('hashchange', syncSelection);
});
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div><h2>Companies <span class="contacts-total">{{ total }}</span></h2><p>Check account managers and the people linked to each business.</p></div>
        <button class="contacts-refresh" :disabled="loading || detailLoading" @click="refresh">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar">
          <label class="contacts-search"><span aria-hidden="true">⌕</span><input v-model="query" type="search" placeholder="Search company, domain or manager" aria-label="Search companies" /></label>
          <label class="contacts-filter"><input v-model="includeArchived" type="checkbox" /> Include archived</label>
        </div>
        <p v-if="error" class="contacts-error" role="alert">{{ error }}</p>
        <div class="contacts-table-scroll">
          <table class="contacts-table">
            <thead><tr><th>Company</th><th>Account manager</th><th>Contacts</th><th>Status</th><th>Last updated</th><th class="contact-arrow-column"><span class="sr-only">Details</span></th></tr></thead>
            <tbody>
              <tr v-for="company in companies" :key="company.id" :class="{ 'contact-selected': company.id === selectedId }" @click="select(company.id)">
                <td><button class="contact-name" @click.stop="select(company.id)"><span class="contact-avatar">{{ initials(company.name) }}</span><span>{{ company.name }}<small v-if="company.domain">{{ company.domain }}</small></span></button></td>
                <td>{{ company.manager?.name ?? 'Unassigned' }}</td>
                <td>{{ company.contactCount }}</td>
                <td><span :class="['contact-status', { archived: company.archivedAt }]">{{ status(company) }}</span></td>
                <td>{{ formatDate(company.updatedAt) }}</td><td aria-hidden="true" class="contact-arrow-column">›</td>
              </tr>
              <tr v-if="!companies.length"><td colspan="6" class="contacts-empty">{{ loading ? 'Loading companies…' : error ? 'Companies could not be loaded.' : 'No matching companies.' }}</td></tr>
            </tbody>
          </table>
        </div>
        <div class="contacts-table-footer">
          <span>{{ total ? offset + 1 : 0 }}–{{ Math.min(offset + pageSize, total) }} of {{ total }}</span>
          <div class="contacts-pagination">
            <button :disabled="loading || offset === 0" aria-label="Previous companies" @click="offset -= pageSize; loadList()">‹</button>
            <button :disabled="loading || offset + pageSize >= total" aria-label="Next companies" @click="offset += pageSize; loadList()">›</button>
          </div>
        </div>
      </div>
    </div>
    <aside v-if="selectedId" class="contact-detail" aria-label="Company details">
      <div class="contact-detail-top"><h3>Company details</h3><button class="contact-close" aria-label="Close company details" @click="closeDetail">×</button></div>
      <div class="contact-detail-scroll">
        <p v-if="detailError" class="contacts-error" role="alert">{{ detailError }}</p>
        <p v-if="detailLoading && !detail" class="contacts-empty">Loading company…</p>
        <template v-if="detail">
          <div class="contact-profile"><span class="contact-avatar large">{{ initials(detail.name) }}</span><div><h3>{{ detail.name }}</h3><span :class="['contact-status', { archived: detail.archivedAt }]">{{ status(detail) }}</span></div></div>
          <div class="detail-section">
            <h4>Account profile</h4>
            <dl>
              <dt>Manager</dt><dd>{{ detail.manager?.name ?? 'Unassigned' }}{{ detail.manager && !detail.manager.active ? ' (inactive)' : '' }}</dd>
              <dt v-if="detail.manager">Manager email</dt><dd v-if="detail.manager">{{ detail.manager.email }}</dd>
              <dt>Domain</dt><dd>{{ detail.domain ?? '—' }}</dd>
              <dt>Industry</dt><dd>{{ detail.industry ?? '—' }}</dd>
              <dt>Email</dt><dd>{{ detail.email ?? '—' }}</dd>
              <dt>Phone</dt><dd>{{ detail.phone ?? '—' }}</dd>
              <dt>Company ID</dt><dd class="contact-id">{{ detail.id }}</dd>
              <dt>Created</dt><dd>{{ formatDate(detail.createdAt) }}</dd>
              <dt>Last updated</dt><dd>{{ formatDate(detail.updatedAt) }}</dd>
              <dt v-if="detail.mergedIntoId">Merged into</dt><dd v-if="detail.mergedIntoId"><button class="contact-link" @click="select(detail.mergedIntoId)">{{ detail.mergedIntoId }}</button></dd>
            </dl>
          </div>
          <div class="detail-section">
            <h4>Linked contacts <span>{{ contactTotal }}</span></h4>
            <label class="contacts-filter"><input v-model="showArchivedContacts" type="checkbox" @change="contactOffset = 0; loadDetail()" /> Include archived contacts</label>
            <p v-if="!contacts.length" class="detail-empty">No linked contacts in this view.</p>
            <a class="relationship-row" v-for="contact in contacts" :key="contact.id" :href="'#contacts/' + encodeURIComponent(contact.id)">
              <span>{{ contact.firstName }} {{ contact.lastName }}<small>{{ contact.email || contact.phone || contact.id }}{{ contact.archivedAt ? ' · Archived' : '' }}</small></span><span>›</span>
            </a>
            <div v-if="contactTotal > pageSize" class="contacts-pagination">
              <button :disabled="detailLoading || !contactOffset" aria-label="Previous linked contacts" @click="contactOffset -= pageSize; loadDetail()">‹</button>
              <button :disabled="detailLoading || contactOffset + pageSize >= contactTotal" aria-label="Next linked contacts" @click="contactOffset += pageSize; loadDetail()">›</button>
            </div>
          </div>
        </template>
      </div>
    </aside>
  </section>
</template>

<style scoped>
.contact-name small { display: block; font-size: 11px; color: #748278; font-weight: 400; margin-top: 3px; }
.relationship-row { text-decoration: none; overflow-wrap: anywhere; }
.detail-section .contacts-filter { display: flex; margin: 0 0 12px; }
</style>
