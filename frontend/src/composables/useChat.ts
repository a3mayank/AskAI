import { computed, onUnmounted, ref } from 'vue';
import type { AgentEvent, ChatMessage, ConversationSummary, SavedMessage } from '../types/chat.ts';
import { decideConfirmation, getConversation, getConversations, streamChat } from '../services/api.ts';

const selectionKey = 'ask-ai.active-conversation';
function applyEvent(assistant: ChatMessage, event: AgentEvent) {
  switch (event.type) {
    case 'message':
      if (assistant.content) assistant.progress?.push(assistant.content);
      assistant.content = event.text;
      break;
    case 'tool_started': case 'tool_completed': {
      const index = assistant.tools!.findIndex((item) => item.id === event.id);
      if (index === -1) assistant.tools!.push(event); else assistant.tools!.splice(index, 1, event);
      break;
    }
    case 'usage': {
      const previous = assistant.usage;
      assistant.usage = previous ? {
        type: 'usage', inputTokens: previous.inputTokens + event.inputTokens,
        cachedInputTokens: previous.cachedInputTokens + event.cachedInputTokens,
        outputTokens: previous.outputTokens + event.outputTokens,
        estimatedUsd: previous.estimatedUsd === undefined || event.estimatedUsd === undefined
          ? undefined : previous.estimatedUsd + event.estimatedUsd,
      } : event;
      break;
    }
    case 'error': assistant.error = event.message; break;
    case 'done':
      assistant.durationMs = event.durationMs;
      assistant.confirmations = event.confirmations;
      if (event.failed && !assistant.error) assistant.error = 'The agent could not complete the request.';
      break;
  }
}

function restoreMessage(saved: SavedMessage): ChatMessage {
  const message: ChatMessage = { id: saved.id, role: saved.role, content: saved.execution ? '' : saved.content, progress: [], tools: [], pending: saved.execution?.status === 'running' };
  if (saved.execution) {
    for (const event of saved.execution.events) applyEvent(message, event.payload);
    message.confirmations = saved.execution.confirmations;
    message.content = saved.content;
    if (saved.execution.durationMs !== null) message.durationMs = saved.execution.durationMs;
    if (saved.execution.error) message.error = saved.execution.error;
    if (saved.execution.status !== 'running') {
      for (const tool of message.tools ?? []) if (tool.type === 'tool_started') { tool.type = 'tool_completed'; tool.status = 'failed'; tool.error = 'Execution ended before this tool returned.'; }
    }
  }
  return message;
}

export function useChat() {
  const messages = ref<ChatMessage[]>([]);
  const conversations = ref<ConversationSummary[]>([]);
  const activeId = ref<string>();
  const running = ref(false);
  const loading = ref(false);
  const historyError = ref('');
  const busy = computed(() => running.value || loading.value || messages.value.some((message) => message.pending));
  let controller: AbortController | undefined;
  let poll: ReturnType<typeof setTimeout> | undefined;

  async function refreshConversations() { conversations.value = await getConversations(); }
  function remember(id: string | undefined) { activeId.value = id; localStorage.setItem(selectionKey, id ?? ''); }
  function clearPoll() { if (poll) clearTimeout(poll); poll = undefined; }
  function schedulePoll(id: string) {
    clearPoll();
    if (!messages.value.some((message) => message.pending)) return;
    poll = setTimeout(async () => {
      if (activeId.value !== id || running.value) return;
      try {
        const saved = await getConversation(id);
        if (activeId.value !== id || running.value || loading.value) return;
        messages.value = saved.messages.map(restoreMessage); historyError.value = '';
      }
      catch { historyError.value = 'Could not refresh the saved conversation.'; }
      if (activeId.value === id) schedulePoll(id);
    }, 1000);
  }
  async function selectConversation(id: string) {
    if (running.value || loading.value) return;
    clearPoll(); loading.value = true; historyError.value = '';
    try {
      const conversation = await getConversation(id);
      remember(id); messages.value = conversation.messages.map(restoreMessage);
      schedulePoll(id);
    } catch (error) { historyError.value = error instanceof Error ? error.message : 'Could not load conversation.'; }
    finally { loading.value = false; }
  }
  async function initialize() {
    loading.value = true;
    try {
      await refreshConversations();
      const saved = localStorage.getItem(selectionKey);
      const selected = saved === null ? conversations.value[0]?.id : conversations.value.find((conversation) => conversation.id === saved)?.id;
      loading.value = false;
      if (selected) await selectConversation(selected);
    } catch (error) { historyError.value = error instanceof Error ? error.message : 'Could not load conversations.'; }
    finally { loading.value = false; }
  }
  async function send(message: string) {
    if (!message.trim() || busy.value) return;
    clearPoll(); historyError.value = '';
    messages.value.push({ id: crypto.randomUUID(), role: 'user', content: message });
    messages.value.push({ id: crypto.randomUUID(), role: 'assistant', content: '', progress: [], tools: [], pending: true });
    const user = messages.value[messages.value.length - 2]!;
    const assistant = messages.value[messages.value.length - 1]!;
    controller = new AbortController();
    running.value = true;
    let done = false;
    let acknowledged = false;
    try {
      for await (const event of streamChat(message, activeId.value, controller.signal)) {
        if (event.type === 'conversation') {
          acknowledged = true;
          for (const previous of messages.value) {
            for (const item of previous.confirmations ?? []) {
              if (item.status === 'pending') {
                item.status = 'expired';
                item.outcome = 'A newer request replaced this proposal.';
              }
            }
          }
          remember(event.conversationId);
          user.id = event.userMessageId;
          assistant.id = event.assistantMessageId;
          void refreshConversations().catch(() => {});
        } else {
          applyEvent(assistant, event);
          if (event.type === 'done') done = true;
        }
      }
      if (!done) assistant.error ??= 'The response stream ended before completion.';
    } catch (error) {
      assistant.error = controller.signal.aborted ? 'Request stopped.' : error instanceof Error ? error.message : 'Request failed.';
    } finally {
      assistant.pending = false;
      controller = undefined;
      try { await refreshConversations(); } catch { historyError.value = 'Could not refresh saved conversations.'; }
      finally { running.value = false; }
      if (!done && acknowledged && activeId.value) await selectConversation(activeId.value);
    }
  }
  async function decide(id: string, decision: 'confirm' | 'cancel') {
    if (busy.value || !activeId.value) return;
    const conversationId = activeId.value;
    const proposal = messages.value.flatMap((message) => message.confirmations ?? []).find((item) => item.id === id);
    if (!proposal || proposal.status !== 'pending') return;
    loading.value = true;
    historyError.value = '';
    try {
      const result = await decideConfirmation(conversationId, id, decision);
      Object.assign(proposal, result);
    } catch (error) {
      historyError.value = error instanceof Error ? error.message : 'Could not save this decision.';
      try {
        const saved = await getConversation(conversationId);
        messages.value = saved.messages.map(restoreMessage);
        schedulePoll(conversationId);
      } catch { historyError.value = 'Could not verify the decision. Refresh the conversation before retrying.'; }
    } finally { loading.value = false; }
  }
  function stop() { controller?.abort(); }
  function reset() {
    if (running.value || loading.value) return;
    clearPoll(); remember(undefined); messages.value = []; historyError.value = '';
  }
  onUnmounted(() => { clearPoll(); controller?.abort(); });
  return { messages, conversations, activeId, running, loading, busy, historyError, initialize, selectConversation, send, decide, stop, reset };
}
