<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { action } from '../services/actions.ts';

const sections = {
  products: { title: 'Products', key: 'products.search', hint: 'Search by name or SKU' },
  prices: { title: 'Prices', key: 'prices.list', hint: 'Search by price label' },
  quotes: { title: 'Quotes', key: 'quotes.search', hint: 'Search by quote name or ID' },
  invoices: { title: 'Invoices', key: 'invoices.search', hint: 'Search by invoice name or ID' },
  payments: { title: 'Payments', key: 'payments.search', hint: 'Search by payment reference' },
};
type Section = keyof typeof sections;
type Stock = { id: string; name: string; quantity: number; sku: string | null; active: boolean };
type Product = Omit<Stock, 'active'> & { description: string; archivedAt: string | null; variants: Stock[] };
interface Price {
  id: string; productId: string; name: string; amountMinor: number; currency: string; interval: string;
  trialDays: number; isDefault: boolean; archivedAt: string | null;
}
interface Bill {
  id: string; kind: 'quote' | 'invoice'; name: string; status: string; contactId: string; notes: string;
  totalMinor: number; paidMinor: number; currency: string; discountBps: number;
  expiresAt: string | null; dueAt: string | null; quoteId: string | null; reminders: number;
  lines: { id: string; name: string; sku: string | null; amountMinor: number; quantity: number; subtotalMinor: number }[];
}
interface Allocation { invoiceId: string; amountMinor: number }
interface Payment {
  id: string; reference: string; contactId: string; status: string; currency: string; requestId: string;
  amountMinor: number; allocatedMinor: number; receipt: string | null; failureReason: string | null; allocations: Allocation[];
}
type Entry = Product | Price | Bill | Payment;
type Details = { invoiceId?: string; requests?: { id: string; status: string; amountMinor: number }[];
  allocations?: { paymentId: string; amountMinor: number }[] };
const props = defineProps<{ section: Section; agentRunning: boolean }>();
const view = computed(() => sections[props.section]);
const catalog = computed(() => props.section === 'products' || props.section === 'prices');
const rows = ref<Entry[]>([]);
const total = ref(0);
const selected = ref('');
const current = computed(() => rows.value.find(row => row.id === selected.value));
const details = ref<Details>();
const query = ref('');
const archived = ref(false);
const overdue = ref(false);
const offset = ref(0);
const limit = 20;
const loading = ref(false);
const issue = ref('');
const detailsIssue = ref('');
const revision = ref(0);
function amount(value: number, code: string) {
  const format = new Intl.NumberFormat('en', { style: 'currency', currency: code, currencyDisplay: 'code' });
  return format.format(value / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
}
function label(record: Entry) {
  if ('variants' in record) return (record.sku ?? 'No SKU') + ' · ' + record.quantity + ' on hand';
  if ('interval' in record) return amount(record.amountMinor, record.currency) + ' · ' + record.interval;
  if ('kind' in record) return amount(record.totalMinor, record.currency) + ' · ' + record.status;
  return amount(record.amountMinor, record.currency) + ' · ' + record.status;
}
watch([query, archived, overdue], () => { offset.value = 0; });
watch([query, archived, overdue, offset, revision, () => props.agentRunning], (_, __, cleanup) => {
  const controller = new AbortController();
  const { signal } = controller;
  loading.value = true;
  issue.value = '';
  const timer = setTimeout(async () => {
    try {
      const key = overdue.value ? 'invoices.overdue' : view.value.key;
      const data = await action<{ items: Entry[]; total: number }>(key, { limit, offset: offset.value, query: query.value.trim() || undefined,
        includeArchived: catalog.value ? archived.value : undefined }, signal);
      if (signal.aborted) return;
      if (offset.value && data.total <= offset.value) {
        offset.value = Math.max(0, offset.value - limit);
        return;
      }
      rows.value = data.items;
      total.value = data.total;
      if (!current.value) selected.value = data.items[0]?.id ?? '';
    } catch (cause) {
      if (!signal.aborted) issue.value = String(cause);
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  }, 150);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true });
watch(current, async (row, _, cleanup) => {
  details.value = undefined;
  detailsIssue.value = '';
  if (!row || !('kind' in row)) return;
  const controller = new AbortController();
  const { signal } = controller;
  cleanup(() => controller.abort());
  try {
    const result = await action<Details>(row.kind === 'quote' ? 'quotes.get' : 'invoices.get',
      row.kind === 'quote' ? { quoteId: row.id } : { invoiceId: row.id }, signal);
    if (!signal.aborted) details.value = result;
  } catch (error) {
    if (!signal.aborted) detailsIssue.value = String(error);
  }
});
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div>
          <h2>{{ view.title }} <span class="contacts-total">{{ total }}</span></h2>
          <p>{{ section === 'payments' ? 'Simulated attempts and allocations. Find open requests under Invoices.' : catalog ? 'Review catalog changes made in chat.' : 'Review saved line items and document history.' }}</p>
        </div>
        <button class="contacts-refresh" :disabled="loading" @click="revision++">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar">
          <label class="contacts-search"><input v-model="query" type="search" maxlength="200" :placeholder="view.hint" :aria-label="view.hint"></label>
          <label v-if="catalog"><input v-model="archived" type="checkbox"> Include archived</label>
          <label v-if="section === 'invoices'"><input v-model="overdue" type="checkbox"> Overdue only</label>
        </div>
        <p v-if="issue" role="alert">{{ issue }}</p>
        <p v-else-if="!total" class="empty">{{ loading ? 'Loading…' : 'No matching ' + view.title.toLowerCase() + '.' }}</p>
        <div v-else class="ledger">
          <div>
            <button v-for="item in rows" :key="item.id" :aria-pressed="selected === item.id" class="entry" @click="selected = item.id">
              <strong>{{ 'reference' in item ? item.reference : item.name }}</strong>
              <small>{{ label(item) }}</small>
              <small v-if="'archivedAt' in item && item.archivedAt">Archived</small>
              <small v-else-if="'isDefault' in item && item.isDefault">Default</small>
            </button>
            <footer v-if="total > limit">
              <button :disabled="!offset || loading" @click="offset -= limit">Previous</button>
              <button :disabled="offset + limit >= total || loading" @click="offset += limit">Next</button>
            </footer>
          </div>
          <article v-if="current">
            <h3>{{ 'reference' in current ? current.reference : current.name }}</h3>
            <small>{{ current.id }}</small>
            <template v-if="'variants' in current">
              <p>{{ current.description }}</p>
              <h4>Base inventory · {{ current.quantity }}</h4>
              <small>{{ current.sku ?? 'No SKU' }} · {{ current.archivedAt ? 'Archived' : 'Active' }}</small>
              <h4>Variants · {{ current.variants.length }}</h4>
              <div v-for="variant in current.variants" :key="variant.id" class="line">
                <strong>{{ variant.name }} · {{ variant.quantity }} on hand</strong>
                <small>{{ variant.sku ?? 'No SKU' }} · {{ variant.active ? 'Active' : 'Inactive' }} · {{ variant.id }}</small>
              </div>
            </template>
            <template v-else-if="'interval' in current">
              <h4>{{ amount(current.amountMinor, current.currency) }} · {{ current.interval === 'once' ? 'One time' : 'Per ' + current.interval }}</h4>
              <p>{{ current.archivedAt ? 'Archived' : current.isDefault ? 'Default price' : 'Active' }}</p>
              <p v-if="current.trialDays">Trial · {{ current.trialDays }} days</p>
              <small>Product · {{ current.productId }}</small>
            </template>
            <template v-else-if="'kind' in current">
              <p>{{ current.status }} · Contact {{ current.contactId }}</p>
              <p v-if="current.quoteId">Source quote · {{ current.quoteId }}</p>
              <p v-if="details?.invoiceId">Linked invoice · {{ details.invoiceId }}</p>
              <p v-if="current.dueAt">Due {{ new Date(current.dueAt).toLocaleString() }} · {{ current.reminders }} reminders</p>
              <p v-if="current.expiresAt">Expires {{ new Date(current.expiresAt).toLocaleString() }}</p>
              <p>{{ current.notes }}</p>
              <div v-for="line in current.lines" :key="line.id" class="line">
                <strong>{{ line.name }}</strong>
                <small>{{ line.sku }} · {{ line.quantity }} × {{ amount(line.amountMinor, current.currency) }}</small>
                <p>{{ amount(line.subtotalMinor, current.currency) }}</p>
              </div>
              <p v-if="current.discountBps">Discount · {{ current.discountBps / 100 }}%</p>
              <h4>Total · {{ amount(current.totalMinor, current.currency) }}</h4>
              <template v-if="current.kind === 'invoice'">
                <p>Applied · {{ amount(current.paidMinor, current.currency) }}</p>
                <h4 v-if="current.status === 'issued' || current.status === 'paid'">Balance due · {{ amount(current.totalMinor - current.paidMinor, current.currency) }}</h4>
                <h4>Payment requests</h4>
                <p v-if="details && !details.requests?.length">No requests yet.</p>
                <div v-for="request in details?.requests" :key="request.id" class="line">
                  {{ amount(request.amountMinor, current.currency) }} · {{ request.status }}
                  <small>{{ request.id }}</small>
                </div>
                <div v-for="entry in details?.allocations" :key="entry.paymentId" class="line">
                  Allocated · {{ amount(entry.amountMinor, current.currency) }}
                  <small>Payment · {{ entry.paymentId }}</small>
                </div>
              </template>
              <p v-if="detailsIssue" role="alert">{{ detailsIssue }}</p>
            </template>
            <template v-else>
              <h4>{{ amount(current.amountMinor, current.currency) }} · {{ current.status }}</h4>
              <small>Contact · {{ current.contactId }}</small>
              <small>Request · {{ current.requestId }}</small>
              <p v-if="current.failureReason" role="alert">{{ current.failureReason }}</p>
              <template v-else>
                <p>Unapplied · {{ amount(current.amountMinor - current.allocatedMinor, current.currency) }}</p>
                <div v-for="entry in current.allocations" :key="entry.invoiceId" class="line">
                  {{ amount(entry.amountMinor, current.currency) }}
                  <small>Invoice · {{ entry.invoiceId }}</small>
                </div>
                <pre v-if="current.receipt">{{ current.receipt }}</pre>
              </template>
            </template>
          </article>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.ledger { display:grid; grid-template-columns:minmax(175px,32%) minmax(0,1fr); overflow-wrap:anywhere; }
.entry, article, footer, .empty, [role=alert] { padding:16px 20px; }
.entry { width:100%; display:block; text-align:left; border:0; background:none; color:inherit; cursor:pointer; }
.entry:hover, .entry[aria-pressed=true] { background:#eef3ff; color:#2549a9; }
article { border-left:1px solid var(--line); }
h3, p { margin:6px 0; }
p, small, label, .line { font-size:13px; }
small { display:block; color:#68748a; margin-top:5px; }
.line { padding:12px 0; border-top:1px solid var(--line); }
pre { padding:14px; background:#f1f5ef; white-space:pre-wrap; font-size:12px; }
footer { display:flex; gap:12px; flex-wrap:wrap; }
@media(max-width:760px) { .ledger { grid-template-columns:minmax(0,1fr); } }
</style>
