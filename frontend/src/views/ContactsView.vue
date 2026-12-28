<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { getContactActivities, getContactDetails, searchContacts } from '../services/contacts.ts';
import type { Contact, ContactActivity, ContactDetails, ContactReference } from '../types/contacts.ts';

const props = defineProps<{ agentRunning: boolean }>();
const query = ref('');
const includeArchived = ref(false);
const contacts = ref<Contact[]>([]);
const total = ref(0);
const offset = ref(0);
const pageSize = 20;
const loading = ref(false);
const error = ref('');
const selectedId = ref<string>();
const detail = ref<ContactDetails>();
const activities = ref<ContactActivity[]>([]);
const activityTotal = ref(0);
const detailLoading = ref(false);
const detailError = ref('');
const lastRefreshed = ref<Date>();
let listController: AbortController | undefined;
let detailController: AbortController | undefined;
let searchTimer: ReturnType<typeof setTimeout> | undefined;
const range = computed(() => total.value ? `${offset.value + 1}–${Math.min(offset.value + pageSize, total.value)} of ${total.value}` : '0 contacts');
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
function formatDate(value: string | Date) { return dateFormat.format(new Date(value)); }
function name(contact: ContactReference) { return `${contact.firstName} ${contact.lastName ?? ''}`.trim(); }
function initials(contact: ContactReference) { return `${contact.firstName[0] ?? ''}${contact.lastName?.[0] ?? ''}`.toUpperCase(); }
function status(contact: Contact) { return contact.mergedIntoId ? 'Merged' : contact.archivedAt ? 'Archived' : 'Active'; }
function humanize(value: string) { return value.replaceAll('_', ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (letter) => letter.toUpperCase()); }
function activityDetails(value: string) {
  try {
    const data = JSON.parse(value) as Record<string, unknown>;
    return Object.entries(data).map(([key, item]) => `${humanize(key)}: ${item === null ? 'Cleared' : typeof item === 'object' ? JSON.stringify(item) : String(item)}`).join(' · ');
  } catch { return value; }
}
async function loadContacts() {
  listController?.abort();
  const controller = new AbortController(); listController = controller;
  loading.value = true; error.value = '';
  try {
    const result = await searchContacts(query.value.trim(), includeArchived.value, offset.value, pageSize, controller.signal);
    if (controller.signal.aborted) return;
    if (result.total > 0 && offset.value >= result.total) { offset.value = Math.floor((result.total - 1) / pageSize) * pageSize; return void loadContacts(); }
    contacts.value = result.contacts; total.value = result.total; lastRefreshed.value = new Date();
  } catch (failure) { if (!controller.signal.aborted) error.value = failure instanceof Error ? failure.message : 'Could not load contacts.'; }
  finally { if (!controller.signal.aborted) loading.value = false; }
}
async function loadDetail(id: string) {
  detailController?.abort();
  const controller = new AbortController(); detailController = controller;
  detailLoading.value = true; detailError.value = '';
  try {
    const [record, timeline] = await Promise.all([getContactDetails(id, controller.signal), getContactActivities(id, controller.signal)]);
    if (!controller.signal.aborted) { detail.value = record; activities.value = timeline.activities; activityTotal.value = timeline.total; }
  } catch (failure) { if (!controller.signal.aborted) detailError.value = failure instanceof Error ? failure.message : 'Could not load contact details.'; }
  finally { if (!controller.signal.aborted) detailLoading.value = false; }
}
function openContact(id: string) { selectedId.value = id; detail.value = undefined; activities.value = []; activityTotal.value = 0; void loadDetail(id); }
function closeContact() { detailController?.abort(); selectedId.value = undefined; detail.value = undefined; detailError.value = ''; }
function refresh() { void loadContacts(); if (selectedId.value) void loadDetail(selectedId.value); }
function changePage(delta: number) { offset.value = Math.max(0, offset.value + delta * pageSize); void loadContacts(); }
watch([query, includeArchived], () => {
  listController?.abort();
  if (searchTimer) clearTimeout(searchTimer);
  offset.value = 0;
  searchTimer = setTimeout(loadContacts, 220);
});
watch(() => props.agentRunning, (running, previous) => { if (previous && !running) refresh(); });
function openLinkedContact() {
  if (location.hash.startsWith('#contacts/')) openContact(decodeURIComponent(location.hash.slice(10)));
}
onMounted(() => { refresh(); openLinkedContact(); });
onUnmounted(() => { listController?.abort(); detailController?.abort(); if (searchTimer) clearTimeout(searchTimer); });
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row"><div><h2>Contacts <span class="contacts-total">{{ total }}</span></h2><p>View your CRM records and verify changes made by Ask AI.</p></div><button class="contacts-refresh" :disabled="loading || detailLoading" @click="refresh"><span aria-hidden="true">↻</span> Refresh</button></div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar"><label class="contacts-search"><span aria-hidden="true">⌕</span><input v-model="query" type="search" placeholder="Search name, email or phone" aria-label="Search contacts" /></label><label class="contacts-filter"><input v-model="includeArchived" type="checkbox" /> Include archived</label></div>
        <p v-if="error" class="contacts-error" role="alert">{{ error }}</p>
        <div class="contacts-table-scroll"><table class="contacts-table"><thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Status</th><th>Last updated</th><th class="contact-arrow-column"><span class="sr-only">Details</span></th></tr></thead><tbody>
          <tr v-for="contact in contacts" :key="contact.id" :class="{ 'contact-selected': selectedId === contact.id }" @click="openContact(contact.id)"><td><button class="contact-name" @click.stop="openContact(contact.id)"><span class="contact-avatar">{{ initials(contact) }}</span><span>{{ name(contact) }}</span></button></td><td>{{ contact.email ?? '—' }}</td><td>{{ contact.phone ?? '—' }}</td><td><span :class="['contact-status', { archived: contact.archivedAt }]">{{ status(contact) }}</span></td><td>{{ formatDate(contact.updatedAt) }}</td><td aria-hidden="true" class="contact-arrow-column">›</td></tr>
          <tr v-if="!contacts.length"><td colspan="6" class="contacts-empty">{{ loading ? 'Loading contacts…' : error ? 'Contacts could not be loaded.' : 'No matching contacts.' }}</td></tr>
        </tbody></table></div>
        <div class="contacts-table-footer"><span>{{ range }}{{ loading ? ' · Updating…' : '' }}</span><div class="contacts-pagination"><button :disabled="loading || offset === 0" @click="changePage(-1)" aria-label="Previous page">‹</button><button :disabled="loading || offset + pageSize >= total" @click="changePage(1)" aria-label="Next page">›</button></div></div>
      </div>
      <p v-if="lastRefreshed" class="contacts-refresh-note">Last refreshed {{ formatDate(lastRefreshed) }}</p>
    </div>
    <aside v-if="selectedId" class="contact-detail" aria-label="Contact details">
      <div class="contact-detail-top"><h3>Contact details</h3><button class="contact-close" @click="closeContact" aria-label="Close contact details">×</button></div>
      <div class="contact-detail-scroll">
        <p v-if="detailError" class="contacts-error" role="alert">{{ detailError }}</p>
        <p v-if="detailLoading && !detail" class="contacts-empty">Loading contact…</p>
        <template v-if="detail">
          <div class="contact-profile"><span class="contact-avatar large">{{ initials(detail) }}</span><div><h3>{{ name(detail) }}</h3><span :class="['contact-status', { archived: detail.archivedAt }]">{{ status(detail) }}</span></div></div>
          <div class="detail-section"><h4>Profile</h4><dl><dt>Email</dt><dd>{{ detail.email ?? '—' }}</dd><dt>Phone</dt><dd>{{ detail.phone ?? '—' }}</dd><dt>Owner</dt><dd>{{ detail.owner?.name ?? 'Unassigned' }}<span v-if="detail.owner && !detail.owner.active"> (inactive)</span></dd><dt>Contact ID</dt><dd class="contact-id">{{ detail.id }}</dd><dt>Created</dt><dd>{{ formatDate(detail.createdAt) }}</dd><dt>Last updated</dt><dd>{{ formatDate(detail.updatedAt) }}</dd><dt v-if="detail.archivedAt">Archived</dt><dd v-if="detail.archivedAt">{{ formatDate(detail.archivedAt) }}</dd><dt v-if="detail.mergedIntoId">Merged into</dt><dd v-if="detail.mergedIntoId"><button class="contact-link" @click="openContact(detail.mergedIntoId)">{{ detail.mergedIntoId }}</button></dd></dl></div>
          <div class="detail-section"><h4>Companies <span>{{ detail.companies.length }}</span></h4>
            <p v-if="!detail.companies.length" class="detail-empty">No linked companies.</p>
            <a v-for="company in detail.companies" :key="company.id" :href="'#companies/' + encodeURIComponent(company.id)" class="relationship-row">{{ company.name }}{{ company.archivedAt ? ' · Archived' : '' }} <span>›</span></a>
          </div>
          <div class="detail-section"><h4>Communication preferences</h4><div class="contact-preferences"><span v-for="preference in [{ label: 'Email', allowed: detail.emailAllowed }, { label: 'SMS', allowed: detail.smsAllowed }, { label: 'Phone', allowed: detail.phoneAllowed }]" :key="preference.label" :class="['preference-badge', { blocked: !preference.allowed }]">{{ preference.allowed ? '✓' : '−' }} {{ preference.label }} {{ preference.allowed ? 'allowed' : 'blocked' }}</span></div></div>
          <div class="detail-section"><h4>Relationships <span>{{ detail.relationships.length }}</span></h4><p v-if="!detail.relationships.length" class="detail-empty">No relationships.</p><button v-for="relationship in detail.relationships" :key="relationship.id" class="relationship-row" @click="openContact(relationship.contact.id)"><span>{{ name(relationship.contact) }}<small>{{ humanize(relationship.type) }} · {{ relationship.direction }}{{ relationship.contact.archivedAt ? ' · Archived' : '' }}</small></span><span>›</span></button></div>
          <div v-if="detail.mergedFrom.length" class="detail-section"><h4>Merged records</h4><button v-for="contact in detail.mergedFrom" :key="contact.id" class="relationship-row" @click="openContact(contact.id)">{{ name(contact) }} <span>›</span></button></div>
          <div class="detail-section"><h4>Activity timeline <span>{{ activityTotal }}</span></h4><p v-if="!activities.length" class="detail-empty">No recorded activity.</p><div v-for="activity in activities" :key="activity.id" class="contact-activity"><span class="activity-dot"></span><div><strong>{{ humanize(activity.action) }}</strong><small>{{ formatDate(activity.createdAt) }}</small><p>{{ activityDetails(activity.details) }}</p></div></div><p v-if="activityTotal > activities.length" class="detail-empty">Showing the latest {{ activities.length }} activities.</p></div>
        </template>
      </div>
    </aside>
  </section>
</template>
