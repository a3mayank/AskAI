<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import ChatMessage from './components/chat/ChatMessage.vue';
import ContactsView from './views/ContactsView.vue';
import ExtensionView from './views/ExtensionView.vue';
import CommerceView from './views/CommerceView.vue';
import BookingEventsView from './views/BookingEventsView.vue';
import SchedulingView from './views/SchedulingView.vue';
import SurveyCalendarView from './views/SurveyCalendarView.vue';
import IntakeView from './views/IntakeView.vue';
import AutomationsView from './views/AutomationsView.vue';
import TemplatesView from './views/TemplatesView.vue';
import InboxView from './views/InboxView.vue';
import AudiencesView from './views/AudiencesView.vue';
import AnnotationsView from './views/AnnotationsView.vue';
import OperationsView from './views/OperationsView.vue';
import LeadsView from './views/LeadsView.vue';
import CompaniesView from './views/CompaniesView.vue';
import { useChat } from './composables/useChat.ts';
import { useVoice } from './composables/useVoice.ts';
import { getModules, getStatus } from './services/api.ts';
import type { ModuleSummary, ProviderStatus } from './types/chat.ts';

const { messages, conversations, activeId, running, loading, busy, historyError, initialize, selectConversation, send, decide, stop, reset } = useChat();
const draft = ref('');
const { recognitionAvailable, speechAvailable, recordingState, recording, voiceError, speakingId, autoRead, toggleRecording, cancelRecording, speak, toggleSpeaking, stopSpeaking } = useVoice(draft);
const status = ref<ProviderStatus>();
const modules = ref<ModuleSummary[]>([]);
const connectionError = ref('');
const scrollArea = ref<HTMLElement>();
const input = ref<HTMLTextAreaElement>();
const drawer = ref<'history' | 'modules' | null>(null);
const modulePages = ['contacts', 'companies', 'leads', 'opportunities', 'pipelines', 'tasks', 'notes', 'tags', 'smart_lists', 'custom_fields', 'conversations', 'sms', 'email', 'templates', 'campaigns', 'workflows', 'triggers', 'forms', 'surveys', 'calendars', 'appointments', 'availability', 'booking_pages', 'events', 'products', 'prices', 'quotes', 'invoices', 'payments', 'subscriptions', 'coupons', 'orders', 'refunds', 'tax_rules', 'websites', 'funnels', 'landing_pages', 'blogs', 'media_assets', 'courses', 'lessons', 'enrollments', 'communities', 'memberships', 'reviews', 'business_listings', 'support_tickets', 'users', 'teams', 'reports'] as const;
type ModulePage = typeof modulePages[number];
type Page = 'chat' | ModulePage;
function isModulePage(key: string): key is ModulePage {
  return modulePages.some(item => item === key);
}
function currentPage(): Page {
  const key = location.hash.slice(1).split('/')[0] ?? '';
  return isModulePage(key) ? key : 'chat';
}
const page = ref<Page>(currentPage());
const extension = computed(() => {
  const key = page.value;
  switch (key) {
    case 'subscriptions': case 'coupons': case 'orders': case 'refunds': case 'tax_rules':
    case 'websites': case 'funnels': case 'landing_pages': case 'blogs': case 'media_assets':
    case 'courses': case 'lessons': case 'enrollments': case 'communities': case 'memberships': case 'reviews': case 'business_listings': case 'support_tickets': case 'users': case 'teams': case 'reports': return key;
    default: return null;
  }
});
function syncPage() { drawer.value = null; page.value = currentPage(); }
watch(page, (destination) => { if (destination !== 'chat') { cancelRecording(); stopSpeaking(); } });
function navigate(destination: Page) { page.value = destination; location.hash = destination; drawer.value = null; }
const suggestions = [
  { icon: '⌕', title: 'Find a contact', text: 'Find Sarah Morgan and tell me her email address.' },
  { icon: '+', title: 'Create a contact', text: 'Create a contact named Jamie Parker with email jamie@example.test.' },
  { icon: '☷', title: 'Explore contacts', text: 'Show me the active contacts in the CRM.' },
];
const actionCount = computed(() => modules.value.reduce((total, module) => total + module.actionCount, 0));
const providerLabel = computed(() => status.value?.provider === 'codex' ? 'Codex' : 'Antigravity');
const statusText = computed(() => connectionError.value ? 'Backend offline' : !status.value ? 'Connecting' : status.value.authenticated ? providerLabel.value + ' connected' : status.value.available ? 'Sign-in required' : providerLabel.value + ' unavailable');
async function refresh() {
  connectionError.value = '';
  try { [status.value, modules.value] = await Promise.all([getStatus(), getModules()]); }
  catch { connectionError.value = 'Could not connect to the backend.'; status.value = undefined; }
}
onMounted(() => { window.addEventListener('hashchange', syncPage); void refresh(); void initialize(); });
onUnmounted(() => window.removeEventListener('hashchange', syncPage));
watch(messages, async () => { await nextTick(); scrollArea.value?.scrollTo({ top: scrollArea.value.scrollHeight, behavior: 'smooth' }); }, { deep: true });
async function submit() {
  if (!draft.value.trim() || busy.value || recording.value) return;
  stopSpeaking();
  const message = draft.value.trim(); draft.value = '';
  await send(message);
  const reply = messages.value.at(-1);
  if (autoRead.value && page.value === 'chat' && reply?.role === 'assistant' && !reply.error && reply.content && !reply.pending) speak(reply.id, reply.content);
}
async function handleDecision(id: string, decision: 'confirm' | 'cancel') {
  stopSpeaking();
  await decide(id, decision);
}
function newChat() { cancelRecording(); stopSpeaking(); navigate('chat'); reset(); draft.value = ""; drawer.value = null; void nextTick(() => input.value?.focus()); }
async function openConversation(id: string) { cancelRecording(); stopSpeaking(); navigate('chat'); if (activeId.value !== id) await selectConversation(id); draft.value = ""; drawer.value = null; }
function keydown(event: KeyboardEvent) { if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); submit(); } }
</script>

<template>
  <div class="layout" @keydown.esc="drawer = null">
    <button v-if="drawer" class="drawer-shade" aria-label="Close navigation" @click="drawer = null"></button>
    <aside id="history-panel" aria-label="Conversations" :class="['sidebar', { 'sidebar-open': drawer === 'history' }]">
      <div class="brand"><span class="brand-mark">✳</span><span>ask<span class="brand-accent">ai</span><small>WORKSPACE</small></span></div>
      <button class="new-chat" :disabled="running || loading" @click="newChat"><span>＋</span> New conversation</button>
      <div class="section-label">CONVERSATIONS</div>
      <div class="conversation-list">
        <button v-for="conversation in conversations" :key="conversation.id" :class="['conversation-link', { selected: page === 'chat' && activeId === conversation.id }]" :disabled="loading || (running && activeId !== conversation.id)" :title="conversation.title" @click="openConversation(conversation.id)"><span>▱</span><span>{{ conversation.title }}</span></button>
      </div>
      <div class="sidebar-footer"><div class="provider-icon">›_</div><div><strong>{{ providerLabel }} CLI</strong><small>Local agent runtime</small></div><span class="provider-dot" :class="{ offline: !status?.authenticated }"></span></div>
    </aside>
    <main class="main-panel">
      <header class="header">
        <div class="header-left">
          <button class="mobile-menu" aria-label="Open conversations" aria-controls="history-panel" :aria-expanded="drawer === 'history'" @click="drawer = 'history'">☰</button>
          <h1 v-if="page === 'chat'">Ask AI</h1>
          <button v-else class="back-chat" @click="navigate('chat')">← Back to chat</button>
        </div>
        <button class="status-button" @click="refresh" :title="status?.message ?? connectionError"><span :class="['status-dot', { offline: !status?.authenticated }]"></span>{{ statusText }}<span class="refresh-icon">↻</span></button>
        <button class="mobile-menu" aria-label="Open modules" aria-controls="modules-panel" :aria-expanded="drawer === 'modules'" @click="drawer = 'modules'">▦</button>
      </header>
      <ExtensionView v-if="extension" :key="extension" :section="extension" :agent-running="running" />
      <CommerceView v-else-if="page === 'products' || page === 'prices' || page === 'quotes' || page === 'invoices' || page === 'payments'" :key="page" :section="page" :agent-running="running" />
      <BookingEventsView v-else-if="page === 'booking_pages' || page === 'events'" :key="page" :section="page" :agent-running="running" />
      <SchedulingView v-else-if="page === 'appointments' || page === 'availability'" :key="page" :section="page" :agent-running="running" />
      <SurveyCalendarView v-else-if="page === 'surveys' || page === 'calendars'" :key="page" :section="page" :agent-running="running" />
      <IntakeView v-else-if="page === 'forms' || page === 'triggers'" :key="page" :section="page" :agent-running="running" />
      <AutomationsView v-else-if="page === 'campaigns' || page === 'workflows'" :key="page" :section="page" :agent-running="running" />
      <TemplatesView v-else-if="page === 'templates'" :agent-running="running" />
      <InboxView v-else-if="page === 'conversations' || page === 'sms' || page === 'email'" :key="page" :section="page" :agent-running="running" />
      <AudiencesView v-else-if="page === 'smart_lists' || page === 'custom_fields'" :key="page" :section="page" :agent-running="running" />
      <AnnotationsView v-else-if="page === 'notes' || page === 'tags'" :key="page" :section="page" :agent-running="running" />
      <OperationsView v-else-if="page === 'opportunities' || page === 'pipelines' || page === 'tasks'" :key="page" :section="page" :agent-running="running" />
      <LeadsView v-else-if="page === 'leads'" :agent-running="running" />
      <CompaniesView v-else-if="page === 'companies'" :agent-running="running" />
      <ContactsView v-else-if="page === 'contacts'" :agent-running="running" />
      <template v-else>
      <p v-if="historyError" class="history-error">{{ historyError }}</p>
      <section ref="scrollArea" class="chat-scroll">
        <div v-if="!messages.length" class="welcome">
          <div class="welcome-mark">✳</div>
          <h2>What can I help you<br />get done today<span>?</span></h2>
          <p>Ask a question or give me a task. I can work across your business data and show you the results.</p>
          <div class="suggestions"><button v-for="suggestion in suggestions" :key="suggestion.title" @click="draft = suggestion.text; input?.focus()"><span class="suggestion-icon">{{ suggestion.icon }}</span><span><strong>{{ suggestion.title }}</strong><small>{{ suggestion.text }}</small></span><span class="suggestion-arrow">↗</span></button></div>
        </div>
        <div v-else class="conversation"><ChatMessage v-for="message in messages" :key="message.id" :message="message" :decision-disabled="busy || recording" @decide="handleDecision" :speech-available="speechAvailable" :speaking="speakingId === message.id" :voice-recording="recording" @speak="toggleSpeaking(message.id, message.confirmations?.length ? message.confirmations.map((item) => item.outcome || message.content).join(' ') : message.content)" /></div>
      </section>
      <footer class="composer-area">
        <div :class="['composer', { 'composer-recording': recording }]">
          <textarea ref="input" v-model="draft" :disabled="busy || recording" placeholder="Ask anything about your business…" rows="2" @keydown="keydown"></textarea>
          <p v-if="recording" class="voice-status" role="status"><span class="recording-dot"></span>{{ recordingState === 'starting' ? 'Starting microphone…' : recordingState === 'stopping' ? 'Finishing transcription…' : 'Listening… speak now' }}</p>
          <p v-if="voiceError" class="voice-error" role="alert">{{ voiceError }}</p>
          <div class="composer-bottom">
            <span class="composer-provider"><span>›_</span> {{ providerLabel }} CLI</span>
            <div class="composer-controls">
              <button v-if="speechAvailable" type="button" :class="['voice-button', { active: autoRead }]" :aria-pressed="autoRead" :title="autoRead ? 'Disable automatic read aloud' : 'Automatically read AI responses aloud'" :aria-label="autoRead ? 'Disable automatic read aloud' : 'Enable automatic read aloud'" @click="autoRead = !autoRead; if (!autoRead) stopSpeaking()">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7m3-10a9 9 0 0 1 0 13" v-if="autoRead"/><path v-else d="m16 10 5 5m0-5-5 5"/></svg>
              </button>
              <button type="button" :class="['voice-button', { recording }]" :disabled="!recognitionAvailable || busy || recordingState === 'stopping'" :aria-pressed="recording" :title="!recognitionAvailable ? 'Voice input is unavailable in this browser' : recording ? 'Stop recording' : 'Record voice (uses browser speech recognition)'" :aria-label="recording ? 'Stop recording' : 'Record voice'" @click="toggleRecording">
                <svg v-if="!recording" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2m-7 9v3m-3 0h6"/></svg>
                <svg v-else viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
              </button>
              <button v-if="running" class="send-button stop-button" @click="stop" aria-label="Stop response">■ Stop</button>
              <button v-else class="send-button" :disabled="busy || recording || !draft.trim()" @click="submit" aria-label="Send message">Send <span>↑</span></button>
            </div>
          </div>
        </div>
        <p class="composer-note">Synthetic workspace · AI can make mistakes. Review action results.</p>
      </footer>
      </template>
    </main>
    <aside id="modules-panel" aria-label="Modules" :class="['sidebar', 'modules-panel', { 'sidebar-open': drawer === 'modules' }]">
      <div class="section-label catalog-label">MODULES</div>
      <div class="catalog-summary"><div class="catalog-title">Action catalog <span class="count-pill">{{ actionCount }}</span></div><div class="catalog-track"><div :style="{ width: `${Math.min(actionCount / 500 * 100, 100)}%` }"></div></div><div class="catalog-caption">{{ modules.length }} of 50 modules · {{ actionCount }} of 500 actions</div></div>
      <nav class="module-scroll" aria-label="Business tools">
        <template v-for="module in modules" :key="module.id">
          <button v-if="isModulePage(module.key)" :class="['module-item', 'module-nav', { selected: page === module.key }]"
            :aria-current="page === module.key ? 'page' : undefined" @click="navigate(module.key)">
            <span class="module-icon">▦</span>
            <span>{{ module.name }}<small>{{ module.actionCount }} actions</small></span>
            <span class="module-nav-arrow">›</span>
          </button>
          <div v-else class="module-item">
            <span class="module-icon">▦</span>
            <div>{{ module.name }}<small>{{ module.actionCount }} actions</small></div>
          </div>
        </template>
      </nav>
    </aside>
  </div>
</template>
