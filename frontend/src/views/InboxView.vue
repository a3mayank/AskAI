<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { action } from '../services/actions.ts';

interface Entry {
  id: string;
  direction: 'internal' | 'outbound' | 'inbound';
  phone: string | null;
  email: string | null;
  subject: string | null;
  body: string;
  occurredAt: string;
  scheduledAt: string | null;
  status: string;
  thread: { contactId: string };
}
interface Conversation {
  id: string;
  contactId: string;
  contact: { firstName: string; lastName: string | null; phone: string | null; emailAllowed: boolean; smsAllowed: boolean };
  channel: string;
  owner: { name: string } | null;
  closedAt: string | null;
  unread: boolean;
  unanswered: boolean;
  entries: Entry[];
}
const props = defineProps<{ section: 'conversations' | 'sms' | 'email'; agentRunning: boolean }>();
const messagesOnly = computed(() => props.section !== 'conversations');
const email = computed(() => props.section === 'email');
const title = computed(() => email.value ? 'Email' : messagesOnly.value ? 'SMS' : 'Conversations');
const filters = computed(() => messagesOnly.value ? ['draft', 'scheduled', 'delivered', 'cancelled', 'blocked', 'received'] : ['open', 'closed', 'unread', 'unanswered']);
const query = ref('');
const status = ref('');
const refresh = ref(0);
const offset = ref(0);
const limit = 20;
const threads = ref<Conversation[]>([]);
const messages = ref<Entry[]>([]);
const total = ref(0);
const error = ref('');
const busy = ref(false);
const selected = ref('');
const history = ref<Entry[]>([]);
const historyCount = ref(0);
const historyError = ref('');
const pending = ref(false);
const historyOffset = ref(0);
const local = (stamp: string) => new Date(stamp).toLocaleString();
watch([query, status], () => { offset.value = 0; });
watch([query, status, offset, refresh, () => props.agentRunning], (_, __, cleanup) => {
  const controller = new AbortController();
  const signal = controller.signal;
  busy.value = true;
  error.value = '';
  const timer = setTimeout(async () => {
    try {
      const args = { query: query.value.trim() || undefined, offset: offset.value, limit };
      if (messagesOnly.value) {
        const data = await action<{ messages: Entry[]; total: number }>(props.section + '.search', { ...args, status: status.value || undefined }, signal);
        if (signal.aborted) return;
        messages.value = data.messages;
        total.value = data.total;
      } else {
        const key = status.value === 'unanswered' ? 'conversations.unanswered' : 'conversations.search';
        const data = await action<{ conversations: Conversation[]; total: number }>(key, {
          ...args, unread: status.value === 'unread' ? true : undefined,
          status: ['open', 'closed'].includes(status.value) ? status.value : undefined,
        }, signal);
        if (signal.aborted) return;
        threads.value = data.conversations;
        total.value = data.total;
      }
      if (offset.value && offset.value >= total.value) offset.value = 0;
    } catch (cause) {
      if (!signal.aborted) error.value = cause instanceof Error ? cause.message : 'Unable to load inbox';
    } finally {
      if (!signal.aborted) busy.value = false;
    }
  }, 180);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true });

function toggle(id: string) {
  historyOffset.value = 0;
  selected.value = selected.value === id ? '' : id;
}
watch([query, status, offset], () => { selected.value = ''; });
watch([selected, historyOffset, refresh, () => props.agentRunning], async ([conversationId, skip], _, cleanup) => {
  if (!conversationId) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  pending.value = true;
  historyError.value = '';
  try {
    const data = await action<{ entries: Entry[]; total: number }>('conversations.get', { conversationId, offset: skip, limit }, controller.signal);
    if (controller.signal.aborted) return;
    history.value = data.entries;
    historyCount.value = data.total;
  } catch (cause) {
    if (!controller.signal.aborted) historyError.value = cause instanceof Error ? cause.message : 'Could not read thread';
  } finally {
    if (!controller.signal.aborted) pending.value = false;
  }
});
const timer = setInterval(() => {
  if (!document.hidden && !busy.value && messages.value.some(m => m.status === 'scheduled' && m.scheduledAt && Date.parse(m.scheduledAt) <= Date.now())) refresh.value++;
}, 5000);
onUnmounted(() => clearInterval(timer));
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div>
          <h2>{{ title }} <span class="contacts-total">{{ total }}</span></h2>
          <p>{{ messagesOnly ? 'Local simulation only. No messages leave AskAI.' : 'Customer messages and internal comments. Only delivered replies answer a customer.' }}</p>
        </div>
        <button class="contacts-refresh" :disabled="busy" @click="refresh++">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar">
          <label class="contacts-search"><input v-model="query" type="search" :placeholder="email ? 'Search email, subject or body' : messagesOnly ? 'Search text or phone' : 'Search name, phone or message'" :aria-label="'Search ' + title" maxlength="200" /></label>
          <select v-model="status" :aria-label="title + ' status'">
            <option value="">All statuses</option>
            <option v-for="choice in filters" :key="choice" :value="choice">{{ choice }}</option>
          </select>
        </div>
        <p v-if="error" class="contacts-error" role="alert">{{ error }}</p>
        <p v-else-if="!total" class="empty">{{ busy ? 'Loading…' : 'No matching ' + (messagesOnly ? 'messages' : 'conversations') + '.' }}</p>
        <template v-else-if="messagesOnly">
          <article v-for="item in messages" :key="item.id">
            <div class="line">
              <a :href="'#contacts/' + encodeURIComponent(item.thread.contactId)">{{ item.email || item.phone }}</a>
              <span>{{ item.direction }}</span>
              <strong>{{ item.status }}</strong>
              <time>{{ item.status === 'scheduled' && item.scheduledAt ? 'Due ' + local(item.scheduledAt) : local(item.occurredAt) }}</time>
            </div>
            <strong v-if="item.subject">{{ item.subject }}</strong>
            <p>{{ item.body }}</p>
            <small>{{ title }} ID · {{ item.id }}</small>
          </article>
        </template>
        <template v-else>
          <article v-for="row in threads" :key="row.id">
            <button class="thread" :aria-expanded="selected === row.id" @click="toggle(row.id)">
              <span class="line">
                <strong>{{ row.contact.firstName }} {{ row.contact.lastName }}</strong>
                <span>{{ row.channel.toUpperCase() }}</span>
                <span v-if="row.unread" class="unread">Unread</span>
                <span v-if="row.closedAt">Closed</span>
                <span v-else-if="row.unanswered">Awaiting reply</span>
                <span v-if="row.channel === 'email' ? !row.contact.emailAllowed : !row.contact.smsAllowed">Opted out</span>
                <span>{{ row.owner?.name || 'Unassigned' }}</span>
              </span>
              <span class="snippet">{{ row.entries[0]?.subject || row.entries[0]?.body || 'No exchanged messages' }}</span>
            </button>
            <div v-if="selected === row.id" class="history">
              <a :href="'#contacts/' + encodeURIComponent(row.contactId)">Open contact</a>
              <p v-if="historyError" role="alert">{{ historyError }}</p>
              <p v-else-if="pending">Loading…</p>
              <template v-else>
                <div v-for="item in history" :key="item.id" :class="item.direction">
                  <small>{{ item.direction === 'internal' ? 'Internal comment' : item.direction === 'inbound' ? 'Customer' : 'Simulated reply' }} · {{ local(item.occurredAt) }}</small>
                  <strong v-if="item.subject">{{ item.subject }}</strong>
                  <p>{{ item.body }}</p>
                </div>
                <div v-if="historyCount > limit" class="contacts-toolbar">
                  <button :disabled="!historyOffset" @click="historyOffset -= limit">Newer</button>
                  <button :disabled="historyOffset + limit >= historyCount" @click="historyOffset += limit">Older</button>
                </div>
              </template>
            </div>
          </article>
        </template>
        <div v-if="total > limit" class="contacts-toolbar">
          <button :disabled="!offset || busy" @click="offset -= limit">Previous</button>
          {{ offset + 1 }}–{{ Math.min(total, offset + limit) }} of {{ total }}
          <button :disabled="offset + limit >= total || busy" @click="offset += limit">Next</button>
        </div>
      </div>
    </div>
  </section>
</template>
<style scoped>
article, .empty { padding: 16px 20px; border-top: 1px solid #e2e8f0; overflow-wrap: anywhere; }
button, select { cursor: pointer; font: inherit; color: inherit; }
select { border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px; }
.thread { display: block; text-align: left; width: 100%; }
.line { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.line > :last-child { margin-left: auto; }
.line span, small, time { color: #576579; font-size: 13px; }
a, .line .unread { color: #2455bd; font-weight: 600; }
.snippet { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; margin-top: 6px; }
.history { margin-top: 16px; }
.history > div { margin-top: 10px; padding: 12px; background: #f4f7fb; border-radius: 8px; }
.history .internal { background: #fff6da; }
.history .outbound { background: #edf7ee; }
article p { white-space: pre-wrap; margin: 6px 0; }
</style>
