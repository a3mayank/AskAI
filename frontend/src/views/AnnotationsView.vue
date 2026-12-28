<script setup lang="ts">
import { ref, watch } from 'vue';
import { action } from '../services/actions.ts';

interface RecordLink { recordType: string; recordId: string; recordName: string }
interface Note {
  id: string;
  body: string;
  pinned: boolean;
  version: number;
  updatedAt: string;
  links: RecordLink[];
}
interface Tag { id: string; name: string; color: string; _count: { links: number } }
interface Revision { version: number; body: string; createdAt: string }

const props = defineProps<{ section: 'notes' | 'tags'; agentRunning: boolean }>();
const query = ref('');
const pinned = ref(false);
const offset = ref(0);
const refresh = ref(0);
const notes = ref<Note[]>([]);
const tags = ref<Tag[]>([]);
const total = ref(0);
const selected = ref('');
const detailOffset = ref(0);
const revisions = ref<Revision[]>([]);
const records = ref<RecordLink[]>([]);
const detailTotal = ref(0);
const loading = ref(false);
const error = ref('');
const detailError = ref('');
const busy = ref(false);
const limit = 20;

watch([query, pinned], () => { offset.value = 0; });
watch([query, pinned, offset, refresh, () => props.agentRunning], (_, __, cleanup) => {
  const controller = new AbortController();
  const signal = controller.signal;
  loading.value = true;
  selected.value = '';
  error.value = '';
  const timer = setTimeout(async () => {
    try {
      const filters = { offset: offset.value, limit, query: query.value.trim() || undefined };
      if (props.section === 'notes') {
        const result = await action<{ notes: Note[]; total: number }>('notes.search', { ...filters, pinned: pinned.value || undefined }, signal);
        if (signal.aborted) return;
        notes.value = result.notes;
        total.value = result.total;
      } else {
        const result = await action<{ tags: Tag[]; total: number }>('tags.list', filters, signal);
        if (signal.aborted) return;
        tags.value = result.tags;
        total.value = result.total;
      }
      if (offset.value && offset.value >= total.value) offset.value = 0;
    } catch (cause) {
      if (!signal.aborted) error.value = cause instanceof Error ? cause.message : 'Could not load records';
    } finally {
      if (!signal.aborted) loading.value = false;
    }
  }, 180);
  cleanup(() => { clearTimeout(timer); controller.abort(); });
}, { immediate: true });

function toggle(id: string) {
  detailOffset.value = 0;
  selected.value = selected.value === id ? '' : id;
}
watch([selected, detailOffset], async ([id, skip], _, cleanup) => {
  if (!id) return;
  const controller = new AbortController();
  cleanup(() => controller.abort());
  const signal = controller.signal;
  busy.value = true;
  detailError.value = '';
  try {
    const range = { offset: skip, limit };
    if (props.section === 'notes') {
      const result = await action<{ revisions: Revision[]; total: number }>('notes.history', { ...range, noteId: id }, signal);
      if (signal.aborted) return;
      revisions.value = result.revisions;
      detailTotal.value = result.total;
    } else {
      const result = await action<{ records: RecordLink[]; total: number }>('tags.list_records', { ...range, tagId: id }, signal);
      if (signal.aborted) return;
      records.value = result.records;
      detailTotal.value = result.total;
    }
  } catch (cause) {
    if (!signal.aborted) detailError.value = cause instanceof Error ? cause.message : 'Could not load details';
  } finally {
    if (!signal.aborted) busy.value = false;
  }
});
</script>

<template>
  <section class="contacts-page">
    <div class="contacts-content">
      <div class="contacts-title-row">
        <div>
          <h2>{{ section === 'notes' ? 'Notes' : 'Tags' }} <span class="contacts-total">{{ total }}</span></h2>
          <p>{{ section === 'notes' ? 'Review linked records and earlier versions of each note.' : 'Select a tag to see the records that use it.' }}</p>
        </div>
        <button class="contacts-refresh" :disabled="loading" @click="refresh++">↻ Refresh</button>
      </div>
      <div class="contacts-table-card">
        <div class="contacts-toolbar">
          <label class="contacts-search"><input v-model="query" type="search" :placeholder="'Search ' + section" :aria-label="'Search ' + section" maxlength="200" /></label>
          <label v-if="section === 'notes'"><input v-model="pinned" type="checkbox" /> Pinned only</label>
        </div>
        <p v-if="error" class="contacts-error" role="alert">{{ error }}</p>
        <p v-else-if="!total" class="empty">{{ loading ? 'Loading…' : 'No matching ' + section + '.' }}</p>
        <template v-else>
          <article v-for="row in section === 'notes' ? notes : tags" :key="row.id">
            <template v-if="'body' in row">
              <small>{{ row.pinned ? 'Pinned · ' : '' }}Version {{ row.version }} · {{ new Date(row.updatedAt).toLocaleString() }}</small>
              <p class="body">{{ row.body }}</p>
              <p v-for="link in row.links" :key="link.recordType + link.recordId">{{ link.recordType }} · {{ link.recordName }}</p>
              <button :aria-expanded="selected === row.id" @click="toggle(row.id)">{{ selected === row.id ? 'Hide history' : 'View history' }}</button>
            </template>
            <button v-else class="tag" :aria-expanded="selected === row.id" @click="toggle(row.id)">
              <span class="color" :style="{ background: row.color }"></span>
              <strong>{{ row.name }}</strong><small>{{ row.color }}</small>
              <span>{{ row._count.links }} linked · {{ selected === row.id ? 'Hide' : 'Show' }}</span>
            </button>
            <div v-if="selected === row.id" class="details">
              <p v-if="busy">Loading…</p>
              <p v-else-if="detailError" role="alert">{{ detailError }}</p>
              <template v-else>
                <div v-for="revision in revisions" :key="revision.version">
                  <small>Version {{ revision.version }} · {{ new Date(revision.createdAt).toLocaleString() }}</small>
                  <p class="body">{{ revision.body }}</p>
                </div>
                <p v-if="!detailTotal">No linked records.</p>
                <p v-for="item in records" :key="item.recordType + item.recordId">
                  <strong>{{ item.recordName }}</strong> · {{ item.recordType }} · {{ item.recordId }}
                </p>
                <div v-if="detailTotal > limit" class="pager">
                  <button :disabled="!detailOffset" @click="detailOffset -= limit">Previous</button>
                  {{ detailOffset + 1 }}–{{ Math.min(detailOffset + limit, detailTotal) }} of {{ detailTotal }}
                  <button :disabled="detailOffset + limit >= detailTotal" @click="detailOffset += limit">Next</button>
                </div>
              </template>
            </div>
          </article>
        </template>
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
small, article p:not(.body) { color: #606c7c; }
article p { margin: 6px 0; }
.body { white-space: pre-wrap; line-height: 1.55; }
article > button:not(.tag) { color: #315cbe; margin-top: 8px; font-weight: 600; }
.tag, .pager { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; width: 100%; }
.tag span:last-child { margin-left: auto; }
.color { width: 16px; height: 16px; border-radius: 50%; border: 1px solid #0002; }
.details { margin-top: 14px; border-left: 2px solid #cbd5e1; padding-left: 16px; }
.details > div + div { margin-top: 14px; }
</style>
