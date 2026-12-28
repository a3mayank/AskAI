<script setup lang="ts">
import type { ActionConfirmation } from '../../types/chat.ts';
defineProps<{ item: ActionConfirmation; disabled: boolean }>();
const emit = defineEmits<{ decide: [decision: 'confirm' | 'cancel'] }>();
</script>

<template>
  <section class="action-review" :class="item.status" :aria-label="item.preview.title">
    <header><strong>{{ item.preview.title }}</strong><span>{{ item.status === 'pending' ? 'Review required' : item.status }}</span></header>
    <template v-if="item.status === 'pending'">
      <p style="white-space: pre-wrap; overflow-wrap: anywhere">{{ item.preview.description }}</p>
      <div v-for="record in item.preview.records" :key="record.id" class="review-record">
        <small>{{ record.label }}</small>
        <strong>{{ record.name }}</strong>
        <span v-if="record.email || record.phone">{{ [record.email, record.phone].filter(Boolean).join(' · ') }}</span>
        <span v-if="record.domain">{{ record.domain }}</span>
        <span v-if="record.industry">{{ record.industry }}</span>
        <span v-if="record.manager">Account manager: {{ record.manager }}</span>
        <span v-if="record.contactCount !== undefined">{{ record.contactCount }} active contacts</span>
        <code>{{ record.id }}</code>
        <template v-if="item.actionKey === 'contacts.merge'">
          <span>Owner: {{ record.ownerId ?? 'Unassigned' }}</span>
          <span>Opt-outs: {{ [!record.emailAllowed && 'Email', !record.smsAllowed && 'SMS', !record.phoneAllowed && 'Phone'].filter(Boolean).join(', ') || 'None' }}</span>
        </template>
      </div>
      <p v-if="item.actionKey === 'contacts.merge' && item.preview.relationshipIds.length">Source relationships to reconcile: {{ item.preview.relationshipIds.length }}</p>
      <p v-if="item.preview.companyIds?.length">Company links to reconcile: {{ item.preview.companyIds.length }}</p>
      <p class="review-note">Sending another message in this chat expires this preview.</p>
      <footer>
        <button type="button" :disabled="disabled" @click="emit('decide', 'cancel')">Cancel</button>
        <button type="button" class="approve" :disabled="disabled" @click="emit('decide', 'confirm')">{{ item.preview.confirmLabel ?? (item.actionKey === 'contacts.merge' ? 'Confirm merge' : 'Confirm archive') }}</button>
      </footer>
    </template>
    <p v-else role="status">{{ item.outcome }}</p>
  </section>
</template>

<style scoped>
.action-review { margin: 12px 0; max-width: 540px; padding: 16px; border: 1px solid #dfdfd6; border-radius: 12px; background: #fafbf8; color: #294034; font-size: 13px; line-height: 1.55; }
header, footer { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
header strong { font-size: 15px; }
header span { border-radius: 12px; padding: 3px 9px; background: #ebece7; text-transform: capitalize; font-size: 11px; font-weight: 600; }
.pending header span { background: #fbedd1; color: #855913; }
.confirmed header span { background: #dceede; color: #2b673c; }
p { margin: 8px 0 0; overflow-wrap: anywhere; }
.review-record { display: grid; gap: 2px; margin-top: 10px; padding: 11px 12px; background: white; border: 1px solid #e4e8e1; border-radius: 8px; overflow-wrap: anywhere; }
.review-record small { color: #7b6b46; font-weight: 600; }
.review-record code { font-size: 11px; color: #69776c; }
.review-note { font-size: 11px; color: #677467; }
footer { justify-content: flex-end; margin-top: 15px; }
button { padding: 8px 13px; border: 1px solid #d7dfd5; border-radius: 7px; background: white; font: inherit; font-weight: 600; color: inherit; }
.approve { background: #244d3c; border-color: #244d3c; color: white; }
button:hover:not(:disabled) { filter: brightness(.94); }
</style>
