<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { action } from '../services/actions.ts';

const modules = {
  courses: ['Courses', 'search', 'courseId', 'Sections, instructors and prerequisites'],
  lessons: ['Lessons', 'search', 'lessonId', 'Content and release conditions'],
  enrollments: ['Enrollments', 'search', 'enrollmentId', 'Learner access and certificates'],
  communities: ['Communities', 'get', 'communityId', 'Members and discussions'],
  memberships: ['Memberships', 'list', 'planId', 'Resources and contact grants'],
  reviews: ['Reviews', 'requests', 'requestId', 'Requests and customer replies'],
  business_listings: ['Business Listings', 'search', 'listingId', 'Directory sync'],
  support_tickets: ['Support Tickets', 'search', 'ticketId', 'Ownership and resolution'],
  users: ['Users', 'list', 'userId', 'Profiles and local roles'],
  teams: ['Teams', 'list', 'teamId', 'Rosters and workload'],
  reports: ['Reports', 'list', 'reportId', 'Saved queries and schedules'],

  subscriptions: ['Subscriptions', 'search', 'subscriptionId', 'Recurring terms and next simulated invoice'],
  coupons: ['Coupons', 'search', 'couponId', 'Discount codes and redemptions'],
  orders: ['Orders', 'search', 'orderId', 'Order lines, shipping, discounts and taxes'],
  refunds: ['Refunds', 'search', 'refundId', 'Simulated refunds and their review status'],
  tax_rules: ['Tax Rules', 'list', 'ruleId', 'Local rates by region and product category'],
  websites: ['Websites', 'list', 'websiteId', 'Site pages, menus and publication status'],
  funnels: ['Funnels', 'list', 'funnelId', 'Ordered visitor journeys and conversion goals'],
  landing_pages: ['Landing Pages', 'search', 'landingPageId', 'Sections, linked forms and visitor previews'],
  blogs: ['Blogs', 'search', 'postId', 'Drafts, scheduled articles and published posts'],
  media_assets: ['Media Assets', 'search', 'assetId', 'Local file versions and content references'],
} as const;
const props = defineProps<{ section: keyof typeof modules; agentRunning: boolean }>();
const workspacePage = computed(() => Object.keys(modules).indexOf(props.section) < 11);
const config = computed(() => modules[props.section]);
interface Row {
  id: string; name: string; status?: string; currency?: string; active?: boolean; live?: boolean;
  folder?: string; scheduledAt?: string; query?: string; description?: string; updatedAt: string;
  contactId?: string; amountMinor?: number; quantity?: number; interval?: string; trialEndsAt?: string;
  discountBps?: number; validFrom?: string; validUntil?: string; uses?: number; maxUses?: number; productIds?: string[];
  paymentId?: string; reason?: string; executedAt?: string; decisionNote?: string;
  region?: string; category?: string; rateBps?: number; inclusive?: boolean; exemptions?: number;
  totalMinor?: number; subtotalMinor?: number; discountMinor?: number; taxMinor?: number; includedMinor?: number;
  couponId?: string; address?: Record<string, string>;
  lines?: { id: string; name: string; sku: string; quantity: number; subtotalMinor: number }[];
  breakdown?: { name: string; taxMinor: number; inclusive: boolean }[];
  slug?: string; path?: string; unpublishedChanges?: boolean; publishedAt?: string;
  draft?: Draft; published?: Draft | null;
  mime?: string; size?: number; alt?: string; version?: number; productId?: string; priceId?: string;
}
type Part = { id: string; name: string; body?: string; assetId?: string; landingPageId?: string };
interface Draft {
  name: string; body?: string; sections?: Part[]; pages?: Part[]; steps?: Part[];
  homeId?: string; goalId?: string; navigation?: string[]; formId?: string; formRevision?: number;
  assetId?: string; authorId?: string; categories?: string[]; seo?: { title: string; description: string };
}
interface Extra {
  nextAt?: string; totalMinor?: number; percent?: number; conversions?: number; visitors?: number;
  steps?: { id: string; visits: number }[]; items?: { id: string; kind: string; name: string }[];
  availableMinor?: number; reservedMinor?: number; refundedMinor?: number;
}
const rows = ref<Row[]>([]);
const query = ref('');
const selected = ref('');
const offset = ref(0);
const total = ref(0);
const limit = 15;
const revision = ref(0);
const loading = ref(false);
const issue = ref('');
const detailError = ref('');
const current = ref<Row>();
const extra = ref<Extra>();
const snapshot = ref(false);
const draft = computed(() => snapshot.value ? current.value?.published : current.value?.draft);
const parts = computed(() => draft.value?.steps ?? draft.value?.pages ?? draft.value?.sections ?? []);
function display(row: Row) {
  if (workspacePage.value && row.active !== undefined) return row.active ? 'Active' : 'Inactive';
  if (row.status) return row.status;
  if (row.folder) return row.folder;
  if (row.active !== undefined) return row.active ? 'Active' : 'Inactive';
  return row.live ? 'Published' : row.scheduledAt ? 'Scheduled' : 'Draft';
}
function format(value?: number, code?: string) {
  if (value == null || !code) return '—';
  const fmt = new Intl.NumberFormat('en', { style: 'currency', currency: code, currencyDisplay: 'code' });
  return fmt.format(value / 10 ** (fmt.resolvedOptions().maximumFractionDigits ?? 2));
}
function time(value?: string | null) {
  return value ? new Date(value).toLocaleString() : '—';
}
watch(query, () => { offset.value = 0; });
watch([query, offset, revision, () => props.agentRunning], (_, __, cleanup) => {
  const controller = new AbortController();
  const { signal } = controller;
  loading.value = true;
  issue.value = '';
  const handle = setTimeout(async () => {
    try {
      const data = await action<{ total: number; items: Row[] }>(props.section + '.' + config.value[1], {
        query: query.value.trim() || undefined, offset: offset.value, limit,
      }, signal);
      if (signal.aborted) return;
      if (offset.value && data.total <= offset.value) {
        offset.value = Math.max(0, offset.value - limit);
        return;
      }
      rows.value = data.items;
      total.value = data.total;
      if (!data.items.some(row => row.id === selected.value)) selected.value = data.items[0]?.id ?? '';
    } catch (error) {
      if (!signal.aborted) issue.value = String(error);
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  }, 160);
  cleanup(() => { clearTimeout(handle); controller.abort(); });
}, { immediate: true });
watch(() => rows.value.find(item => item.id === selected.value), async (item, _, cleanup) => {
  current.value = undefined;
  extra.value = undefined;
  detailError.value = '';
  snapshot.value = false;
  if (!item) return;
  const controller = new AbortController();
  const { signal } = controller;
  cleanup(() => controller.abort());
  const key = { [config.value[2]]: item.id };
  try {
    const row = props.section === 'reviews' || (props.section === 'orders' && item.status === 'draft') ? item : await action<Row>(props.section + '.get', key, signal);
    if (signal.aborted) return;
    current.value = row;
    let data: Extra | undefined;
    if (props.section === 'subscriptions') data = await action<Extra>('subscriptions.preview', key, signal);
    if (props.section === 'refunds') data = await action<Extra>('refunds.balance', { paymentId: row.paymentId }, signal);
    if (props.section === 'media_assets') data = await action<Extra>('media_assets.references', key, signal);
    if (props.section === 'funnels' && row.live) data = await action<Extra>('funnels.metrics', key, signal);
    if (!signal.aborted) extra.value = data;
  } catch (error) {
    if (!signal.aborted) detailError.value = String(error);
  }
}, { immediate: true });
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div>
          <h2>{{ config[0] }} <span class="contacts-total">{{ total }}</span></h2>
          <p>{{ config[3] }}</p>
        </div>
        <button class="contacts-refresh" :disabled="loading" @click="revision++">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar">
          <label class="contacts-search"><input v-model="query" maxlength="200" type="search" :placeholder="'Search ' + config[0].toLowerCase()" :aria-label="'Search ' + config[0]"></label>
        </div>
        <p v-if="issue" role="alert">{{ issue }}</p>
        <p v-else-if="!total" class="empty">{{ loading ? 'Loading…' : query ? 'No matching records.' : 'Use chat to add records to ' + config[0] + '.' }}</p>
        <div v-else class="review">
          <div>
            <button v-for="row in rows" :key="row.id" class="record" :aria-pressed="row.id === selected" @click="selected = row.id">
              <strong>{{ row.name }}</strong>
              <small>{{ display(row) }}<template v-if="section !== 'users' || Date.parse(row.updatedAt) > 0"> · {{ time(row.updatedAt) }}</template></small>
            </button>
            <footer v-if="total > limit">
              <button :disabled="!offset || loading" @click="offset -= limit">Previous</button>
              <button :disabled="offset + limit >= total || loading" @click="offset += limit">Next</button>
            </footer>
          </div>
          <article>
            <p v-if="detailError" role="alert">{{ detailError }}</p>
            <p v-if="!current && !detailError">Loading…</p>
            <template v-if="current">
              <h3>{{ current.name }}</h3>
              <small>{{ display(current) }} · {{ current.id }}</small>
              <p v-if="current.contactId">Contact · {{ current.contactId }}</p>
              <template v-if="section === 'subscriptions'">
                <h4>{{ current.quantity }} × {{ format(current.amountMinor, current.currency) }} / {{ current.interval }}</h4>
                <p>Price · {{ current.priceId }}</p>
                <p v-if="current.trialEndsAt">Trial ends · {{ time(current.trialEndsAt) }}</p>
                <p v-if="extra?.nextAt">Next cycle · {{ time(extra.nextAt) }} · {{ format(extra.totalMinor, current.currency) }}</p>
                <p v-else-if="extra">No upcoming invoice</p>
              </template>
              <template v-else-if="section === 'coupons'">
                <h4>{{ current.discountBps ? current.discountBps / 100 + '%' : format(current.amountMinor, current.currency) }} off</h4>
                <p>{{ current.description }}</p>
                <p>{{ current.uses }} redemptions · {{ current.maxUses ?? 'Unlimited' }} maximum</p>
                <p>Valid from {{ current.validFrom ? time(current.validFrom) : 'any time' }} until {{ current.validUntil ? time(current.validUntil) : 'deactivated' }}</p>
                <p>Products · {{ current.productIds?.join(', ') || 'All' }}</p>
              </template>
              <template v-else-if="section === 'orders'">
                <p v-if="current.status === 'draft'">Draft snapshot · Chat recalculates current tax and coupon eligibility before submission.</p>
                <p>{{ current.address ? Object.values(current.address).join(', ') : 'Shipping address pending' }}</p>
                <div v-for="line in current.lines" :key="line.id" class="line">
                  {{ line.quantity }} × {{ line.name }} · {{ format(line.subtotalMinor, current.currency) }}
                  <small>{{ line.sku }} · {{ line.id }}</small>
                </div>
                <p>Subtotal · {{ format(current.subtotalMinor, current.currency) }}</p>
                <p v-if="current.couponId">Coupon · −{{ format(current.discountMinor, current.currency) }} · {{ current.couponId }}</p>
                <p v-for="tax in current.breakdown" :key="tax.name + tax.taxMinor">{{ tax.name }} · {{ format(tax.taxMinor, current.currency) }} {{ tax.inclusive ? '(included)' : '(added)' }}</p>
                <h4>Total · {{ format(current.totalMinor, current.currency) }}</h4>
              </template>
              <template v-else-if="section === 'refunds'">
                <h4>{{ format(current.amountMinor, current.currency) }} · {{ current.status }}</h4>
                <p>{{ current.reason }}</p>
                <p>{{ current.decisionNote }}</p>
                <p v-if="current.executedAt">Simulated on {{ time(current.executedAt) }}</p>
                <small>Payment · {{ current.paymentId }}</small>
                <p v-if="extra">Reserved · {{ format(extra.reservedMinor, current.currency) }} · Refunded · {{ format(extra.refundedMinor, current.currency) }}</p>
                <p v-if="extra">Available · {{ format(extra.availableMinor, current.currency) }}</p>
              </template>
              <template v-else-if="section === 'tax_rules'">
                <h4>{{ (current.rateBps ?? 0) / 100 }}% · {{ current.inclusive ? 'Included' : 'Added' }}</h4>
                <p>Region · {{ current.region }}</p>
                <p>Category · {{ current.category ?? 'All' }}</p>
                <p>Exemptions · {{ current.exemptions }}</p>
              </template>
              <template v-else-if="workspacePage">
                <div v-for="(value, field) in current" :key="field" class="line" style="overflow-wrap:anywhere">
                  <strong>{{ String(field).replace(/([A-Z])/g, ' $1') }}</strong>
                  <pre v-if="value && typeof value === 'object'" style="white-space:pre-wrap">{{ JSON.stringify(value, null, 2) }}</pre>
                  <p v-else>{{ section === 'users' && field === 'updatedAt' && value === new Date(0).toISOString() ? 'No profile changes recorded' : value ?? '—' }}</p>
                </div>
              </template>
              <template v-else-if="section === 'media_assets'">
                <h4>{{ current.mime }} · {{ current.size }} bytes · v{{ current.version }}</h4>
                <p>Folder · {{ current.folder }}</p>
                <p>Alt text · {{ current.alt || 'None' }}</p>
                <h4>References · {{ extra?.items?.length ?? 0 }}</h4>
                <div v-for="entry in extra?.items" :key="entry.id" class="line">{{ entry.name }} · {{ entry.kind }}<small>{{ entry.id }}</small></div>
              </template>
              <template v-else>
                <p v-if="current.scheduledAt">Scheduled for {{ time(current.scheduledAt) }}</p>
                <a v-if="current.live" :href="current.path" target="_blank" rel="noopener noreferrer">Open local preview ↗</a>
                <p v-if="current.live && current.unpublishedChanges">Draft changes pending</p>
                <p v-if="extra?.visitors !== undefined">{{ extra.visitors }} visitors · {{ extra.conversions }} conversions · {{ extra.percent }}%</p>
                <div v-if="current.publishedAt" class="tabs">
                  <button :aria-pressed="!snapshot" @click="snapshot = false">Draft</button>
                  <button :aria-pressed="snapshot" @click="snapshot = true">{{ current.live ? 'Published' : 'Scheduled' }}</button>
                </div>
                <template v-if="draft">
                  <h4>{{ draft.name }} · /{{ current.slug }}</h4>
                  <p v-if="draft.authorId">Author · {{ draft.authorId }}</p>
                  <p v-if="draft.categories?.length">{{ draft.categories.join(' · ') }}</p>
                  <p v-if="draft.body" class="copy">{{ draft.body }}</p>
                  <small v-if="draft.assetId">Media · {{ draft.assetId }}</small>
                  <div v-for="(item, index) in parts" :key="item.id" class="line">
                    <strong>{{ index + 1 }}. {{ item.name }}</strong>
                    <span v-if="item.id === draft.homeId"> · Home</span>
                    <span v-if="item.id === draft.goalId"> · Goal</span>
                    <span v-if="draft.navigation?.includes(item.id)"> · Menu {{ draft.navigation.indexOf(item.id) + 1 }}</span>
                    <small>{{ item.id }}</small>
                    <p v-if="item.body" class="copy">{{ item.body }}</p>
                    <p v-if="item.assetId">Media · {{ item.assetId }}</p>
                    <p v-if="section === 'funnels'">Landing page · {{ item.landingPageId ?? 'Unlinked' }}</p>
                    <p v-if="snapshot && extra?.steps">{{ extra.steps.find(step => step.id === item.id)?.visits ?? 0 }} visits</p>
                  </div>
                  <p v-if="draft.formId">Form · {{ draft.formId }} · v{{ draft.formRevision }}</p>
                  <p v-if="draft.seo">SEO · {{ draft.seo.title }} · {{ draft.seo.description }}</p>
                </template>
              </template>
            </template>
          </article>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.review { display:grid; grid-template-columns:minmax(160px, 32%) minmax(0,1fr); overflow-wrap:anywhere; }
.record, article, footer, .empty, [role=alert] { padding:16px 18px; }
.record { width:100%; border:0; background:none; text-align:left; color:inherit; display:block; cursor:pointer; }
.record:hover, button[aria-pressed=true] { color:#2549ab; background:#eef3ff; }
article { border-left:1px solid var(--line); }
h3, p { margin:6px 0; }
p, small, a, .line { font-size:13px; }
small { display:block; color:#637189; margin-top:5px; }
.line { border-top:1px solid var(--line); padding:12px 0; }
footer, .tabs { display:flex; gap:10px; flex-wrap:wrap; margin-top:14px; }
.tabs button { border:1px solid var(--line); padding:7px 12px; border-radius:6px; cursor:pointer; }
.copy { white-space:pre-wrap; }
@media(max-width:760px) { .review { grid-template-columns:minmax(0,1fr); } }
</style>
