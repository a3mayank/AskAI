<script setup lang="ts">
import ConfirmationCard from './ConfirmationCard.vue';
import MarkdownIt from 'markdown-it';
import type { ChatMessage } from '../../types/chat.ts';
import { computed } from 'vue';

const props = defineProps<{ message: ChatMessage; decisionDisabled: boolean; speechAvailable: boolean; speaking: boolean; voiceRecording: boolean }>();
const emit = defineEmits<{ speak: []; decide: [id: string, decision: 'confirm' | 'cancel'] }>();
const markdown = new MarkdownIt({ html: false, breaks: true, linkify: false });
const resolved = computed(() => props.message.confirmations?.length && props.message.confirmations.every((item) => item.status !== 'pending'));
const rendered = computed(() => markdown.render(props.message.content));
const currentTool = computed(() => {
  const tools = props.message.tools ?? [];
  return props.message.pending ? [...tools].reverse().find((tool) => tool.type === 'tool_started') ?? tools.at(-1) : tools.at(-1);
});
const labels: Record<string, string> = { list_modules: 'Discover modules', search_actions: 'Find business actions', describe_action: 'Inspect action schema', execute_action: 'Execute business action' };
function toolLabel(tool: string, args: unknown) {
  if (tool === 'execute_action' && args && typeof args === 'object' && 'identifier' in args) return String(args.identifier).replaceAll('_', ' ').replace('.', ' · ');
  return labels[tool] ?? tool;
}
function failed(tool: NonNullable<ChatMessage['tools']>[number]) {
  return Boolean(tool.error || tool.status === 'failed' || (tool.result && typeof tool.result === 'object' && 'isError' in tool.result && tool.result.isError));
}
</script>
<template>
  <article :class="['message-row', message.role]">
    <div v-if="message.role === 'assistant'" class="avatar ai-avatar">✳</div>
    <div class="message-body">
      <div v-if="message.role === 'assistant'" class="message-heading">Ask AI <span v-if="message.pending" class="working-dot"></span></div>
      <div v-if="message.role === 'user'" class="user-bubble">{{ message.content }}</div>
      <template v-else>
        <div v-if="currentTool && !message.confirmations?.length" class="execution-status" role="status" aria-live="polite">
          <span :class="['tool-state', { failed: failed(currentTool), spinning: currentTool.type === 'tool_started' }]">{{ currentTool.type === 'tool_started' ? '◌' : failed(currentTool) ? '!' : '✓' }}</span>
          <span class="execution-status-label">{{ toolLabel(currentTool.tool, currentTool.arguments) }}</span>
        </div>
        <details v-if="resolved && message.content" class="original-proposal">
          <summary>Original request preview</summary>
          <div class="markdown" v-html="rendered"></div>
        </details>
        <div v-else-if="message.content" class="markdown" v-html="rendered"></div>
        <div v-else-if="message.pending && !currentTool" class="thinking"><span></span><span></span><span></span> Working on your request</div>
        <ConfirmationCard v-for="item in message.confirmations" :key="item.id" :item="item" :disabled="decisionDisabled || message.pending === true" @decide="emit('decide', item.id, $event)" />
        <p v-if="message.error" class="error-message">{{ message.error }}</p>
        <div v-if="!message.pending && message.content && speechAvailable || message.usage || message.durationMs !== undefined" class="message-metrics">
          <button v-if="!message.pending && message.content && speechAvailable" class="message-speech" :class="{ active: speaking }" :disabled="voiceRecording" :aria-label="speaking ? 'Stop reading aloud' : 'Read response aloud'" :title="speaking ? 'Stop reading aloud' : 'Read response aloud'" @click="emit('speak')"><svg v-if="!speaking" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4zM15.5 8.5a5 5 0 0 1 0 7m3-10a9 9 0 0 1 0 13"/></svg><svg v-else viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg></button>
          <span v-if="message.durationMs !== undefined">{{ (message.durationMs / 1000).toFixed(1) }}s</span>
          <span v-if="message.usage">{{ message.usage.inputTokens.toLocaleString() }} input · {{ message.usage.outputTokens.toLocaleString() }} output</span>
          <span v-if="message.usage?.cachedInputTokens">{{ message.usage.cachedInputTokens.toLocaleString() }} cached</span>
          <span v-if="message.usage?.estimatedUsd !== undefined" title="Token estimate at configured rates, excluding subscriptions and other charges">≈ {{ message.usage.estimatedUsd.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 6 }) }}</span>
        </div>
      </template>
    </div>
  </article>
</template>
