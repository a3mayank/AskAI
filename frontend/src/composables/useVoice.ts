import { computed, onScopeDispose, ref, type Ref } from 'vue';
import MarkdownIt from 'markdown-it';

interface RecognitionResult { isFinal: boolean; 0: { transcript: string } }
interface RecognitionEvent { results: ArrayLike<RecognitionResult> }
interface BrowserRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionConstructor = new () => BrowserRecognition;

const markdown = new MarkdownIt({ html: false });
function speechText(content: string) {
  const html = markdown.render(content).replace(/<\/(?:td|th|li|p|h[1-6]|tr)>/gi, '$& ');
  return new DOMParser().parseFromString(html, 'text/html').body.textContent?.replace(/\s+/g, ' ').trim() ?? '';
}
function speechChunks(text: string) {
  return text.match(/.{1,200}(?:\s|$)|.{1,200}/g)?.map((chunk) => chunk.trim()).filter(Boolean) ?? [];
}

const recognitionErrors: Record<string, string> = {
  'not-allowed': 'Microphone access was denied. Allow microphone access in your browser and try again.',
  'service-not-allowed': 'Speech recognition is unavailable in this browser.',
  'audio-capture': 'No microphone is available. Check your microphone connection.',
  'no-speech': 'No speech detected. Try recording again.',
  network: 'Speech recognition could not connect. Check your connection and try again.',
  'language-not-supported': 'Speech recognition does not support your current language.',
};

export function useVoice(draft: Ref<string>) {
  const browser = window as Window & { SpeechRecognition?: RecognitionConstructor; webkitSpeechRecognition?: RecognitionConstructor };
  const Recognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  const recognitionAvailable = Boolean(Recognition);
  const speechAvailable = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;
  const recordingState = ref<'idle' | 'starting' | 'listening' | 'stopping'>('idle');
  const recording = computed(() => recordingState.value !== 'idle');
  const voiceError = ref('');
  const speakingId = ref<string>();
  const autoRead = ref(false);
  let recognition: BrowserRecognition | undefined;
  let base = '';
  let finalTranscript = '';
  let playback: SpeechSynthesisUtterance | undefined;
  let playbackGeneration = 0;

  function updateDraft(transcript: string) { draft.value = [base.trimEnd(), transcript.trim()].filter(Boolean).join(' '); }
  function cancelRecording() {
    const active = recognition;
    recognition = undefined;
    if (active) {
      updateDraft(finalTranscript);
      active.onstart = active.onresult = active.onerror = active.onend = null;
      try { active.abort(); } catch { /* The service may already have ended. */ }
    }
    recordingState.value = 'idle';
  }
  function stopRecording() {
    if (recordingState.value === 'starting') { cancelRecording(); return; }
    if (!recognition || recordingState.value !== 'listening') return;
    recordingState.value = 'stopping';
    try { recognition.stop(); } catch { cancelRecording(); }
  }
  function startRecording() {
    if (!Recognition || recording.value) return;
    stopSpeaking();
    voiceError.value = '';
    base = draft.value;
    finalTranscript = '';
    const active = new Recognition();
    recognition = active;
    active.lang = navigator.language || 'en-US';
    active.continuous = true;
    active.interimResults = true;
    active.onstart = () => { if (recognition === active) recordingState.value = 'listening'; };
    active.onresult = ({ results }) => {
      if (recognition !== active) return;
      const segments = Array.from(results);
      finalTranscript = segments.filter((result) => result.isFinal).map((result) => result[0].transcript).join(' ');
      updateDraft(segments.map((result) => result[0].transcript).join(' '));
    };
    active.onerror = ({ error }) => {
      if (recognition !== active) return;
      if (error !== 'aborted') voiceError.value = recognitionErrors[error] ?? 'Voice recording failed. Try again.';
      cancelRecording();
    };
    active.onend = () => {
      if (recognition !== active) return;
      updateDraft(finalTranscript);
      recognition = undefined;
      recordingState.value = 'idle';
    };
    recordingState.value = 'starting';
    try { active.start(); }
    catch { voiceError.value = 'Could not start the microphone. Try again.'; cancelRecording(); }
  }
  function toggleRecording() { if (recording.value) stopRecording(); else startRecording(); }
  function stopSpeaking() {
    playbackGeneration++;
    playback = undefined;
    speakingId.value = undefined;
    if (speechAvailable) window.speechSynthesis.cancel();
  }
  function speak(id: string, content: string) {
    if (!speechAvailable || recording.value) return;
    stopSpeaking();
    voiceError.value = '';
    const chunks = speechChunks(speechText(content));
    if (!chunks.length) return;
    const generation = playbackGeneration;
    speakingId.value = id;
    const playNext = () => {
      if (generation !== playbackGeneration) return;
      const chunk = chunks.shift();
      if (!chunk) { speakingId.value = undefined; playback = undefined; return; }
      const utterance = new SpeechSynthesisUtterance(chunk);
      utterance.lang = navigator.language || 'en-US';
      const voice = window.speechSynthesis.getVoices().find((candidate) => candidate.localService && candidate.lang === utterance.lang);
      if (voice) utterance.voice = voice;
      utterance.onend = playNext;
      utterance.onerror = () => {
        if (generation !== playbackGeneration) return;
        voiceError.value = 'Could not play the response. Try the speaker button again.';
        stopSpeaking();
      };
      playback = utterance;
      try { window.speechSynthesis.speak(playback); }
      catch { voiceError.value = 'Could not play the response. Try the speaker button again.'; stopSpeaking(); }
    };
    playNext();
  }
  function toggleSpeaking(id: string, content: string) { if (speakingId.value === id) stopSpeaking(); else speak(id, content); }
  onScopeDispose(() => { cancelRecording(); stopSpeaking(); });
  return { recognitionAvailable, speechAvailable, recordingState, recording, voiceError, speakingId, autoRead, toggleRecording, cancelRecording, speak, toggleSpeaking, stopSpeaking };
}
