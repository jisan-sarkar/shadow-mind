import type { Meter } from '../history/usage.js';
import {
  automaticAnswerPrompt,
  explicitAnswerPrompt,
  explicitMaterialPrompt,
  knowledgeAnswerRules,
  onDemandAnswerPrompt,
  questionClassificationPrompt,
} from './prompts.js';
import {
  applyCitations,
  assembleKnowledge,
  liveProfile,
  matchingContextCards,
} from '../knowledge/answer-context.js';
import type { SessionKnowledge } from '../knowledge/library.js';
import { answerGuidance, conversationMemory } from './conversation-memory.js';
import {
  assessQuestion,
  comparableQuestion,
  completionWait,
  followsEarlier,
  mayContinue,
  questionKind,
  recognizablyEnglish,
  reformulation,
  terms,
} from './question-intake.js';
import { providerFailure } from '../providers/provider-failure.js';
import type { ProviderCapability } from '../providers/types.js';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import {
  defaultAnswerPreferences,
  defaultIntelligenceSettings,
  maxConversationEntries,
  maxConversationText,
  liveQuestionKindSchema,
  liveQuestionSchema,
  maxLiveCards,
  maxLiveAnswerChars,
  maxLiveQuestionChars,
} from '@shadow-mind/shared';
import type {
  AnswerPreferences,
  Conversation,
  ConversationEntry,
  TranscriptionStatus,
  AskAction,
  LiveQuestion,
  LiveSnapshot,
  Transcript,
} from '@shadow-mind/shared';
import { visuallySimilar } from '../inputs/visual-context.js';
import { AppError } from '../lib/errors.js';
import { RequestLimiter } from '../sessions/session.routes.js';
import { forSession, ProviderOutputTruncated } from '../providers/types.js';
import type {
  ImageContext,
  LanguageProvider,
  GenerationInput,
  ProviderSource,
} from '../providers/types.js';
import { isCoveredBy, protectedTerms, reconcileFragments } from './transcript-fragments.js';
import type { Fragment } from './transcript-fragments.js';
import { extractEvidence, refersToSharedVisual, relatesTo } from './visual-evidence.js';
import type { VisualEvidence } from './visual-evidence.js';

const decisionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('ignore') }),
  z.object({ kind: z.literal('incomplete') }),
  z.object({ kind: z.literal('ambiguous') }),
  z.object({
    kind: z.literal('answer'),
    question: z.string().trim().min(1).max(maxLiveQuestionChars),
    confidence: z.number().min(0).max(1).optional(),
    depth: z.enum(['brief', 'detailed']).optional(),
    classification: liveQuestionKindSchema.optional(),
    personalExperience: z.boolean().optional(),
    correctedQuestion: z.string().trim().min(1).max(600).nullish(),
  }),
]);
const initial: LiveSnapshot = {
  revision: 0,
  armed: false,
  notice: null,
  cards: [],
  capabilities: { speech: 'off', vision: 'off' },
};
const evidenceTtlMs = 60_000;
const recentFrameTtlMs = 5000;
type VisualInput = {
  id: string;
  image: ImageContext;
  timestamp: number;
  fingerprint: string;
  shortcut?: true;
};
const continuationLead =
  /^(?:between|during|while|when|until|unless|before|after|because|and then)\b/i;

type Input = Fragment | (VisualInput & { evidence: VisualEvidence });
const MAX_INPUT_AGE_MS = 12_000;
export type LiveMeasurement = {
  stage?: 'vision' | 'stt';
  workMs: number;
  firstTextMs: number | null;
  failed: boolean;
};
type Material = {
  text: string;
  images: ImageContext[];
  ask?: {
    source: 'ask' | 'on-demand';
    classification?: LiveQuestion['classification'];
    selection?: string;
    documents?: { name: string; text: string }[];
    parentId?: string;
    operation?: Exclude<Extract<AskAction, { type: 'refine' }>['operation'], 'regenerate'>;
  };
};
type State = {
  snapshot: LiveSnapshot;
  controller: AbortController | null;
  visualController: AbortController | null;
  analysisController: AbortController | null;
  analysisId?: string;
  preferences: AnswerPreferences;
  detected?: {
    key: string;
    text: string;
    evidence?: VisualEvidence | undefined;
    kind: LiveQuestion['classification'];
    parentId?: string | undefined;
  };
  partialTimer?: ReturnType<typeof setTimeout>;
  candidateTimer?: ReturnType<typeof setTimeout>;
  completionTimer?: ReturnType<typeof setTimeout>;
  generatedContext?: string;
  waitingImage: VisualInput | null;
  recentFrame?: VisualInput;
  lastContextExtraction?: { fingerprint: string; timestamp: number };
  recentFrameTimer?: ReturnType<typeof setTimeout>;
  records: Map<string, LiveQuestion>;
  candidate: LiveQuestion | null;
  fragments: Fragment[];
  continuation: { fragment: Fragment; cardId: string } | null;
  pending: Input[];
  workSources: Set<'speech' | 'vision'>;
  evidence: VisualEvidence | undefined;
  evidenceTimer: ReturnType<typeof setTimeout> | undefined;
  seenFrames: Map<string, number>;
  seenTranscripts: Map<string, string>;
  profile: string | null;
  knowledge?: SessionKnowledge;
  instructions?: string;
  context: string[];
  limit: RequestLimiter;
};

const words = terms;

function stale(fragment: Input | VisualInput): boolean {
  const timestamp =
    'image' in fragment ? fragment.timestamp : (fragment.capturedAt ?? fragment.timestamp);
  return Date.now() - timestamp > MAX_INPUT_AGE_MS;
}

function transcriptExcerpt(transcript: string, proposed: string): string | undefined {
  if (transcript.includes(proposed)) return proposed;
  const expected = words(proposed);
  if (!expected.length) return undefined;
  const tokens = [...transcript.matchAll(/[\p{L}\p{M}\p{N}]+/gu)];
  const start = tokens.findIndex((_token, index) =>
    expected.every((word, offset) => tokens[index + offset]?.[0].toLowerCase() === word),
  );
  if (start < 0) return undefined;
  const first = tokens[start]!;
  const last = tokens[start + expected.length - 1]!;
  const end = last.index + last[0].length;
  const punctuation = transcript.slice(end).match(/^[?!.]+/)?.[0] ?? '';
  return transcript.slice(first.index, end + punctuation.length);
}

function duplicate(a: string, b: string): boolean {
  return protectedTerms(a) === protectedTerms(b) && comparableQuestion(a) === comparableQuestion(b);
}

function answerTokenBudget(base: number, question: string, language: string): number {
  return localizedAnswer(question, language) ? base * 2 : base;
}

function localizedAnswer(question: string, language: string): boolean {
  return language ? !/^(?:en|english)$/i.test(language) : !recognizablyEnglish(question);
}

function combineUtterances(first: Fragment, second: Fragment): Fragment | undefined {
  const elapsed = (second.capturedAt ?? second.timestamp) - (first.capturedAt ?? first.timestamp);
  if (first.source !== second.source || elapsed < 0 || elapsed > 5_000) return;
  if (first.id === second.id) return second;
  const revised = reformulation(second.text);
  if (!revised && !mayContinue(first.text, second.text)) return;
  return {
    ...second,
    text: revised ?? `${first.text.replace(/(?:\.{3}|…)\s*$/u, '').trimEnd()} ${second.text}`,
    relatedIds: [
      ...(first.relatedIds ?? (first.id ? [first.id] : [])),
      ...(second.relatedIds ?? (second.id ? [second.id] : [])),
    ],
  };
}

function correctedQuestion(original: string, corrected: string | undefined): string {
  if (!corrected) return original;
  const source = words(original);
  const revised = words(corrected);
  const protectedWords = /^(not|never|no|without|cannot)$/;
  if (
    source.length !== revised.length ||
    source[0] !== revised[0] ||
    source.some(
      (word, index) =>
        (protectedWords.test(word) || protectedWords.test(revised[index] ?? '')) &&
        word !== revised[index],
    ) ||
    protectedTerms(original) !== protectedTerms(corrected)
  )
    return original;
  const changes = source.filter((word, index) => word !== revised[index]).length;
  return changes <= 2 && changes <= source.length / 3 ? corrected : original;
}

function relevantProfile(profile: string | null, question: string): string | undefined {
  if (!profile) return;
  const terms = new Set(words(question).filter((term) => term.length >= 5));
  const matching = profile
    .split(/\n+|(?<=[.!?])\s+/)
    .filter((line) => words(line).some((term) => terms.has(term)));
  return matching.slice(0, 3).join('\n').slice(0, 900) || undefined;
}

function personalTalkingPoints(
  question: string,
  classifiedPersonal: boolean | undefined,
): string | undefined {
  const verification = /\bhow did you (?:test|verify|validate|confirm|check)\b/i.test(question);
  const asksForHistory =
    /\b(?:a time (?:when )?you|(?:decision|choice) you made|your (?:own )?experience|example of (?:working|handling|dealing))\b/i.test(
      question,
    );
  if (verification)
    return '• [What you were checking and what a correct result would look like.]\n• [The checks you actually ran, including an edge case if relevant.]\n• [What those checks showed and any limits on what they verified.]';
  if (classifiedPersonal || asksForHistory)
    return '• [Describe the real situation and what was at stake.]\n• [Explain the action you took and why you chose it.]\n• [Give the actual outcome and what you learned.]';
  return undefined;
}

export class LiveAnswers {
  readonly #sessions = new Map<string, State>();
  readonly #budget = new RequestLimiter(60, 60);
  #running = 0;
  #replays = new Map<
    string,
    { session: string; material: Material; timer: ReturnType<typeof setTimeout> }
  >();
  #extracting = 0;

  constructor(
    private readonly provider: ProviderSource<LanguageProvider>,
    private readonly emit: (id: string, snapshot: LiveSnapshot) => void,
    private readonly valid: (id: string) => boolean,
    private readonly measure: (measurement: LiveMeasurement) => void = () => {},
    private readonly visionProvider: ProviderSource<LanguageProvider> = provider,
    private readonly invalidate?: (id: string, capability: ProviderCapability) => void,
    private readonly explicitProvider: ProviderSource<LanguageProvider> = provider,
    private readonly meter?: Meter,
  ) {}

  snapshot(id: string): LiveSnapshot {
    return this.#sessions.get(id)?.snapshot ?? initial;
  }

  reportBackpressure(id: string): void {
    const state = this.#sessions.get(id);
    if (!state?.snapshot.armed || state.snapshot.notice === 'busy') return;
    state.snapshot.notice = 'busy';
    this.#publish(id, state);
  }

  arm(id: string): void {
    if (!forSession(this.provider, id)) throw new AppError('PROVIDER_UNAVAILABLE');
    const state = this.#sessions.get(id) ?? this.#createState(id);
    if (state.snapshot.armed) return;
    state.snapshot.armed = true;
    state.snapshot.notice = null;
    this.#publish(id, state);
  }

  #createState(id: string): State {
    const state: State = {
      snapshot: structuredClone(initial),
      controller: null,
      visualController: null,
      analysisController: null,
      preferences: defaultAnswerPreferences,
      waitingImage: null,
      records: new Map(),
      candidate: null,
      fragments: [],
      continuation: null,
      pending: [],
      workSources: new Set(),
      evidence: undefined,
      evidenceTimer: undefined,
      seenFrames: new Map(),
      seenTranscripts: new Map(),
      profile: null,
      context: [],
      limit: new RequestLimiter(30, 30),
    };
    this.#sessions.set(id, state);
    return state;
  }

  pause(id: string, interrupted = false, preserveContext = false): void {
    const state = this.#sessions.get(id);
    if (!state) return;
    state.snapshot.armed = false;
    state.snapshot.capabilities = { speech: 'off', vision: 'off' };
    this.#clearEvidence(state);
    if (!preserveContext) state.profile = null;
    state.controller?.abort();
    state.visualController?.abort();
    state.analysisController?.abort();
    state.waitingImage = null;
    state.candidate = null;
    state.pending = [];
    state.fragments = [];
    this.#resetDetected(state);
    clearTimeout(state.partialTimer);
    if (state.snapshot.conversation)
      this.#conversation(state, {
        entries: state.snapshot.conversation.entries.filter(({ final }) => final),
        transcription: 'paused',
      });
    state.continuation = null;
    if (!preserveContext) state.context = [];
    for (const card of state.snapshot.cards) {
      if (card.status !== 'streaming') continue;
      if (interrupted) this.#finish(state, card.id, 'cancelled');
      else state.records.delete(card.id);
    }
    state.snapshot.cards = interrupted
      ? state.snapshot.cards.map((card) =>
          card.status === 'streaming' ? { ...card, status: 'cancelled' } : card,
        )
      : state.snapshot.cards.filter((card) => card.status !== 'streaming');
    this.#publish(id, state);
  }

  end(id: string): void {
    const state = this.#sessions.get(id);
    if (state) {
      state.controller?.abort();
      state.visualController?.abort();
      state.analysisController?.abort();
      clearTimeout(state.partialTimer);
      clearTimeout(state.candidateTimer);
      clearTimeout(state.completionTimer);
      state.waitingImage = null;
      this.#clearEvidence(state);
    }
    this.#sessions.delete(id);
    for (const [cardId, replay] of this.#replays) {
      if (replay.session === id) this.#forgetReplay(cardId);
    }
  }

  #settings(state: State) {
    return state.preferences.intelligence ?? defaultIntelligenceSettings;
  }

  speechLanguage(id: string) {
    const state = this.#sessions.get(id);
    return (state && this.#settings(state).transcriptionLanguage) || undefined;
  }

  #conversation(state: State, patch: Partial<Conversation>) {
    state.snapshot.conversation = { entries: [], ...state.snapshot.conversation, ...patch };
  }

  setTranscription(id: string, transcription: TranscriptionStatus): void {
    const state = this.#sessions.get(id);
    if (!state?.snapshot.armed || state.snapshot.conversation?.transcription === transcription)
      return;
    this.#conversation(state, { transcription });
    this.#publish(id, state);
  }

  rememberTranscript(id: string, transcript: Transcript): void {
    const state = this.#sessions.get(id);
    if (!state?.snapshot.armed || transcript.source === 'manual') return;
    this.#rememberEntry(id, state, {
      ...transcript,
      source: transcript.source,
      speaker: 'unknown',
    });
  }

  rememberVoice(id: string, transcript: string): void {
    const state = this.#sessions.get(id);
    if (!state || !this.#settings(state).includeVoiceContext) return;
    this.#rememberEntry(id, state, {
      id: randomUUID(),
      source: 'voice',
      speaker: 'you',
      text: transcript,
      timestamp: Date.now(),
      final: true,
    });
  }

  discardPartial(id: string, entryId: string): void {
    const state = this.#sessions.get(id);
    const entries = state?.snapshot.conversation?.entries;
    if (!state || !entries?.some((entry) => entry.id === entryId && !entry.final)) return;
    this.#conversation(state, { entries: entries.filter((entry) => entry.id !== entryId) });
    this.#publish(id, state);
  }

  #rememberEntry(id: string, state: State, entry: ConversationEntry) {
    const entries = state.snapshot.conversation?.entries ?? [];
    const existing = entries.find(({ id }) => id === entry.id);
    if (existing?.final || (existing?.text === entry.text && existing?.final === entry.final))
      return;
    const text = entry.text
      .slice(0, maxConversationText)
      .replace(/[\uD800-\uDBFF]$/u, '')
      .trim();
    if (!text) return;
    const next = [
      ...entries.filter(({ id }) => id !== entry.id),
      { ...entry, text, timestamp: existing?.timestamp ?? entry.timestamp },
    ]
      .sort((a, b) => a.timestamp - b.timestamp)
      .slice(-maxConversationEntries);
    while (Buffer.byteLength(JSON.stringify(next)) > 112 * 1024) next.shift();
    this.#conversation(state, { entries: next });
    if (!entry.final) {
      clearTimeout(state.partialTimer);
      state.partialTimer = setTimeout(() => {
        if (this.#sessions.get(id) !== state) return;
        this.#conversation(state, {
          entries: (state.snapshot.conversation?.entries ?? []).filter(({ final }) => final),
        });
        this.#publish(id, state);
      }, 4500).unref();
    }
    this.#publish(id, state);
  }

  #markQuestion(state: State, ids: string[]) {
    if (
      !state.snapshot.conversation?.entries.some(
        ({ id, question }) => ids.includes(id) && !question,
      )
    )
      return;
    this.#conversation(state, {
      entries: state.snapshot.conversation.entries.map((entry) =>
        ids.includes(entry.id) ? { ...entry, question: true } : entry,
      ),
    });
  }

  #clearWaiting(state: State) {
    clearTimeout(state.completionTimer);
    if (state.snapshot.conversation?.waiting) {
      const conversation = { ...state.snapshot.conversation };
      delete conversation.waiting;
      state.snapshot.conversation = conversation;
    }
  }

  #resetDetected(state: State) {
    clearTimeout(state.candidateTimer);
    clearTimeout(state.completionTimer);
    delete state.detected;
    if (state.snapshot.conversation) {
      const conversation = { ...state.snapshot.conversation };
      delete conversation.candidate;
      delete conversation.waiting;
      state.snapshot.conversation = conversation;
    }
  }

  #setDetected(
    id: string,
    state: State,
    input: NonNullable<State['detected']>,
    source: LiveQuestion['source'],
  ) {
    this.#resetDetected(state);
    state.detected = input;
    const text = input.text.slice(0, maxLiveQuestionChars).replace(/[\uD800-\uDBFF]$/u, '');
    this.#conversation(state, {
      candidate: { id: randomUUID(), text, source, timestamp: Date.now() },
    });
    state.candidateTimer = setTimeout(() => {
      if (this.#sessions.get(id) !== state) return;
      this.#resetDetected(state);
      this.#publish(id, state);
    }, evidenceTtlMs).unref();
    this.#publish(id, state);
  }

  setSpeech(id: string, source: 'off' | 'captions' | 'tab_audio', keepRecent = false) {
    const state = this.#sessions.get(id);
    if (!state?.snapshot.capabilities) return;
    if (state.snapshot.capabilities.speech === source) return;
    state.snapshot.capabilities.speech = source;
    if (source === 'off' && state.snapshot.conversation) {
      clearTimeout(state.partialTimer);
      this.#conversation(state, {
        entries: state.snapshot.conversation.entries.filter(({ final }) => final),
        transcription: 'paused',
      });
    } else if (source !== 'off') this.#conversation(state, { transcription: 'listening' });
    if (source === 'off') {
      state.pending = state.pending.filter((item) => 'image' in item);
      if (!keepRecent) {
        state.fragments = [];
        state.candidate = null;
        state.continuation = null;
        state.context = [];
        this.#clearWaiting(state);
        if (state.snapshot.conversation?.candidate?.source !== 'vision') this.#resetDetected(state);
      }
      this.#cancelSource(state, 'speech');
    }
    this.#publish(id, state);
  }

  setVision(id: string, enabled: boolean) {
    if (enabled) {
      if (!forSession(this.visionProvider, id)) throw new AppError('PROVIDER_UNAVAILABLE');
      this.arm(id);
    }
    const state = this.#sessions.get(id);
    if (!state?.snapshot.capabilities) return;
    state.snapshot.capabilities.vision = enabled ? 'ready' : 'off';
    if (!enabled) {
      state.pending = state.pending.filter((item) => !('image' in item));
      state.visualController?.abort();
      state.waitingImage = null;
      if (state.candidate?.source !== 'speech') state.candidate = null;
      this.#clearEvidence(state);
      if (state.snapshot.conversation?.candidate?.source !== 'speech') this.#resetDetected(state);
      this.#cancelSource(state, 'vision');
    }
    this.#publish(id, state);
  }

  setProfile(id: string, text: string | null) {
    if (text !== null && !this.#sessions.has(id)) this.#createState(id);
    const state = this.#sessions.get(id);
    if (state) state.profile = text;
  }

  setKnowledge(id: string, selection: SessionKnowledge) {
    const state = this.#sessions.get(id) ?? this.#createState(id);
    state.knowledge = selection;
  }

  setInstructions(id: string, text: string) {
    const state = this.#sessions.get(id) ?? this.#createState(id);
    state.instructions = text;
  }

  #clearEvidence(state: State) {
    this.#invalidateEvidence(state);
    clearTimeout(state.recentFrameTimer);
    delete state.recentFrame;
    delete state.recentFrameTimer;
    delete state.lastContextExtraction;
    state.seenFrames.clear();
  }

  #invalidateEvidence(state: State) {
    clearTimeout(state.evidenceTimer);
    state.evidenceTimer = undefined;
    state.evidence = undefined;
  }

  #cancelSource(state: State, source: 'speech' | 'vision') {
    if (!state.workSources.has(source)) return;
    state.controller?.abort();
    for (const card of state.snapshot.cards)
      if (card.status === 'streaming' && state.records.has(card.id)) {
        card.status = 'cancelled';
        this.#finish(state, card.id, 'cancelled');
      }
  }

  setVisualContext(id: string, image: ImageContext, timestamp: number): void {
    const state = this.#sessions.get(id);
    if (!state?.snapshot.capabilities || state.snapshot.capabilities.vision === 'off') return;
    const previous = state.recentFrame;
    const unchanged =
      previous &&
      (previous.image.data === image.data ||
        visuallySimilar(previous.image.signature, image.signature));
    const fingerprint = unchanged
      ? previous.fingerprint
      : createHash('sha256').update(image.data).digest('hex');
    state.recentFrame = {
      id: unchanged ? previous.id : randomUUID(),
      image,
      timestamp,
      fingerprint,
    };
    clearTimeout(state.recentFrameTimer);
    state.recentFrameTimer = setTimeout(() => {
      delete state.recentFrame;
      delete state.recentFrameTimer;
    }, this.#frameLifetime(state)).unref();
  }

  #frameLifetime(state: State): number {
    return Math.max(recentFrameTtlMs, (this.#settings(state).visualSampleMs ?? 1800) + 2_000);
  }

  setPreferences(id: string, preferences: AnswerPreferences): void {
    const state = this.#sessions.get(id) ?? this.#createState(id);
    const previous = this.#settings(state);
    const next = preferences.intelligence ?? defaultIntelligenceSettings;
    const detectionChanged =
      previous.sensitivity !== next.sensitivity ||
      previous.detectionLanguage !== next.detectionLanguage ||
      previous.suppressDuplicates !== next.suppressDuplicates ||
      previous.useContext !== next.useContext ||
      previous.includeVoiceContext !== next.includeVoiceContext ||
      previous.ignoreOwnSpeech !== next.ignoreOwnSpeech;
    if (state.preferences.mode !== preferences.mode || detectionChanged) {
      state.pending = [];
      state.controller?.abort();
      this.#cancelAutomatic(state);
      this.#clearWaiting(state);
      if (state.preferences.mode !== preferences.mode) this.#resetDetected(state);
    }
    if (detectionChanged) {
      // A candidate classified under an older policy is not a fresh detection.
      state.candidate = null;
      state.fragments = [];
      this.#resetDetected(state);
    }
    if (!next.includeVoiceContext && state.snapshot.conversation)
      this.#conversation(state, {
        entries: state.snapshot.conversation.entries.filter(({ source }) => source !== 'voice'),
      });
    state.preferences = preferences;
    this.#publish(id, state);
  }

  #cancelAutomatic(state: State) {
    for (const card of state.snapshot.cards) {
      if (card.status === 'streaming' && state.records.has(card.id)) {
        card.status = 'cancelled';
        this.#finish(state, card.id, 'cancelled');
      }
    }
  }

  stopAnswer(id: string, answerId: string): void {
    const state = this.#sessions.get(id);
    const card = state?.snapshot.cards.find(({ id }) => id === answerId);
    if (!state || card?.status !== 'streaming') return;
    if (state.analysisId === answerId) state.analysisController?.abort();
    else if (state.records.has(answerId)) state.controller?.abort();
    card.status = 'cancelled';
    this.#finish(state, card.id, 'cancelled');
    this.#publish(id, state);
  }

  dismissDetected(id: string, candidateId: string): void {
    const state = this.#sessions.get(id);
    if (
      !state ||
      state.preferences.mode !== 'on-demand' ||
      !state.detected ||
      state.snapshot.conversation?.candidate?.id !== candidateId
    )
      throw new AppError('NO_ANSWER_CONTEXT');
    // Keep the transcript and completed answers; discard only this pending question.
    this.#resetDetected(state);
    this.#publish(id, state);
  }

  async generate(
    id: string,
    validate: (capability: 'vision' | 'language') => Promise<void> | void = () => {},
    current: () => void = () => {},
    candidateId?: string,
  ): Promise<string> {
    const state = this.#sessions.get(id);
    if (state?.preferences.mode !== 'on-demand') throw new AppError('INVALID_STATE');
    const selected = state.detected;
    if (
      !selected ||
      state.generatedContext === selected.key ||
      (candidateId !== undefined && state.snapshot.conversation?.candidate?.id !== candidateId)
    )
      throw new AppError('NO_ANSWER_CONTEXT');
    const { key, text, kind, parentId } = selected;
    const frame = selected.evidence;
    const relevantFrame =
      frame && Date.now() - frame.timestamp <= evidenceTtlMs ? frame : undefined;
    await validate(relevantFrame?.imageNeeded ? 'vision' : 'language');
    current();
    if (
      this.#sessions.get(id) !== state ||
      state.preferences.mode !== 'on-demand' ||
      state.detected !== selected
    )
      throw new AppError('INVALID_STATE');
    const card = this.submitAnalysis(id, {
      text,
      images: relevantFrame?.imageNeeded ? [relevantFrame.image] : [],
      ask: {
        source: 'on-demand',
        ...(kind && { classification: kind }),
        ...(parentId && { parentId }),
        ...(relevantFrame && { selection: relevantFrame.excerpt }),
      },
    });
    state.generatedContext = key;
    this.#resetDetected(state);
    this.#publish(id, state);
    return card;
  }

  refinementCapability(id: string, answerId: string, operation: string): 'vision' | 'language' {
    const replay = this.#replays.get(answerId);
    return operation === 'regenerate' && replay?.session === id && replay.material.images.length
      ? 'vision'
      : 'language';
  }

  refine(
    id: string,
    answerId: string,
    operation: Extract<AskAction, { type: 'refine' }>['operation'],
  ): string {
    const card = this.#sessions.get(id)?.snapshot.cards.find(({ id }) => id === answerId);
    if (!card || card.status !== 'completed') throw new AppError('INVALID_STATE');
    const replay = this.#replays.get(answerId);
    if (operation === 'regenerate' && replay?.session === id) {
      return this.submitAnalysis(id, {
        ...replay.material,
        images: [...replay.material.images],
        ask: { ...replay.material.ask!, parentId: answerId },
      });
    }
    if (
      operation === 'regenerate' &&
      (card.attachmentCount ||
        card.documentCount ||
        card.source === 'ask' ||
        card.source === 'on-demand')
    )
      throw new AppError('ATTACHMENT_EXPIRED');
    return this.submitAnalysis(id, {
      text: card.question,
      images: [],
      ask: { source: 'ask', parentId: answerId, ...(operation !== 'regenerate' && { operation }) },
    });
  }

  #forgetReplay(id: string) {
    const replay = this.#replays.get(id);
    if (replay) clearTimeout(replay.timer);
    this.#replays.delete(id);
  }

  submitAnalysis(id: string, input: Material) {
    const { text, images, ask } = input;
    const provider = forSession(
      images.length ? this.visionProvider : ask ? this.explicitProvider : this.provider,
      id,
    );
    if (!provider) throw new AppError('PROVIDER_UNAVAILABLE');
    const state = this.#sessions.get(id) ?? this.#createState(id);
    if (state.analysisController || this.#running + this.#extracting >= 4)
      throw new AppError('BACKPRESSURE');
    this.#take(id, state);
    const contextStarted = performance.now();
    const question =
      text.trim() ||
      (ask
        ? 'Analyze the attached material'
        : images.length > 1
          ? 'Analyze the screenshots'
          : 'Analyze the screenshot');
    const profile = text ? relevantProfile(state.profile, text) : undefined;
    const intelligence = this.#settings(state);
    const history = matchingContextCards(state.snapshot.cards, liveProfile(state.knowledge));
    const kind =
      ask?.classification ??
      questionKind(
        text,
        ask?.documents?.length ? 'document' : images.length ? 'visual' : undefined,
      );
    const memory = intelligence.useContext
      ? conversationMemory(
          text,
          history,
          state.snapshot.conversation?.entries ?? [],
          Date.now(),
          intelligence.includeVoiceContext,
        )
      : { answers: [], turns: [] };
    const knowledge = assembleKnowledge(
      state.knowledge,
      state.instructions,
      state.preferences,
      [question, ...(followsEarlier(question) ? [memory.answers[0]?.question ?? ''] : [])].join(
        ' ',
      ),
      (ask?.selection?.length ?? 0) +
        (ask?.documents?.reduce((sum, document) => sum + document.text.length, 0) ?? 0),
    );
    const contextMs = performance.now() - contextStarted;
    const parent = ask?.parentId && state.snapshot.cards.find(({ id }) => id === ask.parentId);
    const contextChanged =
      parent &&
      (parent.knowledgeProfile?.id !== knowledge.profile?.id ||
        parent.knowledgeProfile?.revision !== knowledge.profile?.revision ||
        parent.knowledgeSources?.some(
          (reference) =>
            !knowledge.evidence.some(
              ({ source }) =>
                source.documentId === reference.documentId &&
                source.section === reference.section &&
                source.excerpt === reference.excerpt,
            ),
        ));
    const card: LiveSnapshot['cards'][number] = {
      id: randomUUID(),
      question: question.slice(0, maxLiveQuestionChars).replace(/[\uD800-\uDBFF]$/u, ''),
      text: '',
      status: 'streaming',
      createdAt: Date.now(),
      source:
        ask?.source ??
        (images.length === 0 ? 'selection' : images.length === 1 ? 'screenshot' : 'screenshots'),
      ...((ask?.parentId ?? (followsEarlier(text) ? memory.answers[0]?.id : undefined)) && {
        parentId: (ask?.parentId ?? memory.answers[0]?.id)!,
      }),
      ...(kind && { classification: kind }),
      ...(ask?.documents?.length && { documentCount: ask.documents.length }),
      ...(images.length && { attachmentCount: images.length }),
      ...(knowledge.profile && { knowledgeProfile: knowledge.profile }),
      ...(knowledge.unavailable && { knowledgeUnavailable: true }),
      ...(contextChanged && { knowledgeContextChanged: true }),
    };
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(40_000)]);
    state.analysisController = controller;
    state.analysisId = card.id;
    this.#running++;
    const context = memory.answers.map(({ question, answer, source }) => ({
      question,
      answer,
      source,
    }));
    state.snapshot.cards.unshift(card);
    state.snapshot.notice = null;
    delete state.snapshot.providerIssue;
    this.#publish(id, state);
    const current = () =>
      !controller.signal.aborted && this.#sessions.get(id) === state && this.valid(id);

    void (async () => {
      try {
        let lastPublished = 0;
        let truncated = false;
        let received = '';
        const requestKind = ask?.parentId
          ? ask.operation
            ? 'refine'
            : 'regenerate'
          : (ask?.source ??
            (images.length ? (images.length === 1 ? 'screenshot' : 'screenshots') : 'selection'));
        for await (const chunk of (
          this.meter?.language(id, requestKind, provider) ?? provider
        ).stream(
          {
            system:
              (ask
                ? ask.source === 'on-demand'
                  ? onDemandAnswerPrompt
                  : explicitAnswerPrompt
                : explicitMaterialPrompt) +
              (knowledge.explainEvidence ? ` ${knowledgeAnswerRules}` : ''),
            text: JSON.stringify(
              ask
                ? {
                    ...(ask.source === 'on-demand'
                      ? { detectedQuestion: text }
                      : { message: text || 'Analyze the attached material.' }),
                    selectedText: ask.selection,
                    documents: ask.documents,
                    preferences: knowledge.preferences,
                    ...knowledge.prompt,
                    context,
                    ...(memory.turns.length && { recentTurns: memory.turns }),
                    ...(intelligence.formatAnswers && { suggestedStructure: answerGuidance(kind) }),
                    ...(ask.operation &&
                      parent && { refinement: ask.operation, previousAnswer: parent.text }),
                  }
                : {
                    ...(images.length ? { instruction: text || undefined } : { selection: text }),
                    context,
                    preferences: knowledge.preferences,
                    ...knowledge.prompt,
                    ...(memory.turns.length && { recentTurns: memory.turns }),
                    ...(intelligence.formatAnswers && { suggestedStructure: answerGuidance(kind) }),
                    ...(profile && { profile }),
                  },
            ),
            ...(images.length === 1 && { image: images[0]! }),
            ...(images.length > 1 && { images }),
            requireComplete: true,
            contextMs,
            maxOutputTokens: answerTokenBudget(
              knowledge.preferences.length === 'concise' ? 280 : 650,
              question,
              knowledge.preferences.language,
            ),
          },
          signal,
        )) {
          if (!current()) return;
          signal.throwIfAborted();
          received += chunk;
          // Retain a trailing high surrogate privately until the next chunk.
          card.text = received.slice(0, maxLiveAnswerChars).replace(/[\uD800-\uDBFF]$/u, '');
          if (received.length > maxLiveAnswerChars) {
            truncated = true;
            break;
          }
          const now = performance.now();
          if (now - lastPublished >= 40) {
            this.#publish(id, state);
            lastPublished = now;
          }
        }
        signal.throwIfAborted();
        if (!current()) return;
        card.status = card.text.trim() && !truncated ? 'completed' : 'failed';
        if (card.status === 'completed')
          applyCitations(card, knowledge.evidence, knowledge.managed);
        if (ask && card.status === 'completed') {
          const material = { ...input, images: [...images] };
          this.#replays.set(card.id, {
            session: id,
            material,
            timer: setTimeout(() => this.#forgetReplay(card.id), 300_000).unref(),
          });
          while (this.#replays.size > 16) this.#forgetReplay(this.#replays.keys().next().value!);
        }
        if (truncated) state.snapshot.notice = 'truncated';
        else if (card.status === 'failed') state.snapshot.notice = 'provider';
      } catch (error) {
        if (!current()) return;
        card.status = 'failed';
        if (error instanceof ProviderOutputTruncated) {
          state.snapshot.notice = 'truncated';
        } else {
          state.snapshot.notice =
            error instanceof AppError && error.code === 'USAGE_LIMIT'
              ? 'usage-limit'
              : error instanceof AppError && error.code === 'RATE_LIMITED'
                ? 'rate-limit'
                : 'provider';
          if (!(error instanceof AppError && error.code === 'USAGE_LIMIT')) {
            state.snapshot.providerIssue = providerFailure(error);
            this.invalidate?.(id, images.length ? 'vision' : 'language');
          }
        }
      } finally {
        images.length = 0;
        this.#running--;
        if (state.analysisController === controller) {
          state.analysisController = null;
          delete state.analysisId;
        }
        if (current()) this.#publish(id, state);
        this.#schedule();
      }
    })();
    return card.id;
  }

  submitImage(id: string, image: ImageContext, timestamp: number, shortcut = false) {
    const state = this.#sessions.get(id);
    if (!state?.snapshot.capabilities || state.snapshot.capabilities.vision === 'off')
      throw new AppError('INVALID_STATE');
    const hash = createHash('sha256').update(image.data).digest('hex');
    const previous = state.seenFrames.get(hash);
    if (!shortcut && previous !== undefined && timestamp - previous < evidenceTtlMs) return;
    if (state.pending.length >= 8 || state.snapshot.capabilities.vision === 'processing')
      throw new AppError('BACKPRESSURE');
    state.seenFrames.set(hash, timestamp);
    if (state.seenFrames.size > 12) state.seenFrames.delete(state.seenFrames.keys().next().value!);
    this.#invalidateEvidence(state);
    state.waitingImage = {
      id: randomUUID(),
      image,
      timestamp,
      fingerprint: hash,
      ...(shortcut && { shortcut: true }),
    };
    state.snapshot.capabilities.vision = 'processing';
    this.#publish(id, state);
    this.#schedule();
  }

  accept(id: string, transcript: Transcript, capturedAt?: number): Promise<void> | undefined {
    const state = this.#sessions.get(id);
    if (
      !forSession(this.provider, id) ||
      !state?.snapshot.armed ||
      !transcript.final ||
      !this.valid(id)
    )
      return;
    const text = transcript.text.trim();
    if (!words(text).length) return;
    const fragment: Fragment = {
      id: transcript.id,
      text: text.slice(0, 1200),
      source: transcript.source,
      timestamp: transcript.timestamp,
      ...(capturedAt === undefined ? {} : { capturedAt }),
    };
    if (stale(fragment)) {
      this.reportBackpressure(id);
      return;
    }
    const language = this.#settings(state).detectionLanguage;
    if (
      assessQuestion(text, true, language) === 'ignore' &&
      !reformulation(text) &&
      !state.controller &&
      !state.fragments.some((part) => combineUtterances(part, fragment))
    )
      return;
    if (state.seenTranscripts.get(transcript.id) === text) return;
    const pendingRevision = state.pending.findIndex(
      (item) => !('image' in item) && item.id === fragment.id,
    );
    if (pendingRevision >= 0) {
      state.pending[pendingRevision] = fragment;
      state.seenTranscripts.set(transcript.id, text);
      return;
    }
    state.seenTranscripts.set(transcript.id, text);
    if (state.seenTranscripts.size > 256)
      state.seenTranscripts.delete(state.seenTranscripts.keys().next().value!);
    if (state.pending.length + Number(Boolean(state.waitingImage)) >= 8) {
      this.reportBackpressure(id);
      return;
    }
    state.pending.push(fragment);
    return this.#next(id, state);
  }

  #schedule(): void {
    for (const [id, state] of this.#sessions) void this.#next(id, state);
    for (const [id, state] of this.#sessions) this.#startExtraction(id, state);
  }

  #readyVision(id: string, state: State): void {
    if (this.#sessions.get(id) === state && state.snapshot.capabilities?.vision === 'processing') {
      state.snapshot.capabilities.vision = 'ready';
      this.#publish(id, state);
    }
  }

  #startExtraction(id: string, state: State): void {
    const incoming = state.waitingImage;
    const visionProvider = forSession(this.visionProvider, id);
    if (
      !incoming ||
      state.visualController ||
      !visionProvider ||
      this.#extracting >= 2 ||
      this.#running + this.#extracting >= 3 ||
      !this.valid(id)
    )
      return;
    state.waitingImage = null;
    if (stale(incoming)) {
      state.seenFrames.delete(incoming.fingerprint);
      this.reportBackpressure(id);
      this.#readyVision(id, state);
      return;
    }
    const controller = new AbortController();
    state.visualController = controller;
    this.#extracting++;
    const started = performance.now();
    const current = () =>
      this.#sessions.get(id) === state && !controller.signal.aborted && this.valid(id);
    let queued = false;
    let failed = false;
    void (async () => {
      try {
        this.#take(id, state);
        const extracted = await extractEvidence(
          this.meter?.language(id, 'visual-context', visionProvider) ?? visionProvider,
          incoming.image,
          controller.signal,
        );
        if (!current()) return;
        if (!extracted) {
          this.#invalidateEvidence(state);
          state.snapshot.notice = 'unreadable';
          return;
        }
        const evidence = {
          ...extracted,
          id: incoming.id,
          fingerprint: incoming.fingerprint,
          image: incoming.image,
          timestamp: incoming.timestamp,
        };
        if (Date.now() - evidence.timestamp >= evidenceTtlMs) return;
        this.#invalidateEvidence(state);
        state.evidence = evidence;
        state.evidenceTimer = setTimeout(
          () => {
            if (state.evidence === evidence) this.#invalidateEvidence(state);
          },
          evidenceTtlMs - (Date.now() - evidence.timestamp),
        );
        state.evidenceTimer.unref();
        if (
          state.preferences.mode === 'on-demand' &&
          !incoming.shortcut &&
          !extracted.question &&
          extracted.excerpt.trim() &&
          !state.detected
        ) {
          this.#setDetected(
            id,
            state,
            {
              key: evidence.id,
              text: evidence.excerpt,
              evidence,
              kind: evidence.kind ?? 'visual-analysis',
            },
            'vision',
          );
          return;
        }
        if (
          !extracted.question &&
          !state.controller &&
          !state.fragments.some((part) => this.#related(part, evidence))
        ) {
          state.snapshot.notice = 'incomplete';
          return;
        }
        if (state.pending.length >= 8) {
          state.seenFrames.delete(incoming.fingerprint);
          this.reportBackpressure(id);
          return;
        }
        const frame = { ...incoming, evidence };
        if (incoming.shortcut) state.pending.unshift(frame);
        else state.pending.push(frame);
        queued = true;
      } catch (error) {
        if (current()) {
          failed = true;
          state.snapshot.providerIssue = providerFailure(error);
          this.invalidate?.(id, 'vision');
          state.seenFrames.delete(incoming.fingerprint);
          state.snapshot.notice =
            error instanceof AppError && error.code === 'USAGE_LIMIT'
              ? 'usage-limit'
              : error instanceof AppError && error.code === 'RATE_LIMITED'
                ? 'rate-limit'
                : 'provider';
        }
      } finally {
        this.#extracting--;
        state.visualController = null;
        if (!queued && !state.waitingImage && current()) this.#readyVision(id, state);
        this.measure({
          stage: 'vision',
          firstTextMs: null,
          workMs: performance.now() - started,
          failed,
        });
        this.#schedule();
      }
    })();
  }

  #related(part: Fragment, evidence: VisualEvidence): boolean {
    const offset = (part.capturedAt ?? part.timestamp) - evidence.timestamp;
    return (
      offset >= -MAX_INPUT_AGE_MS &&
      offset < evidenceTtlMs &&
      relatesTo(part.text, evidence, Math.abs(offset) <= MAX_INPUT_AGE_MS)
    );
  }

  #next(id: string, state: State): Promise<void> | undefined {
    if (
      this.#sessions.get(id) !== state ||
      state.controller ||
      this.#running + this.#extracting >= 3 ||
      !state.snapshot.armed ||
      state.analysisController ||
      !this.valid(id)
    )
      return;
    while (state.pending[0] && stale(state.pending[0])) {
      const dropped = state.pending.shift();
      if (dropped && 'image' in dropped) {
        state.seenFrames.delete(dropped.fingerprint);
        this.#readyVision(id, state);
      }
      this.reportBackpressure(id);
    }
    const fragment = state.pending.shift();
    if (!fragment) return;
    const controller = new AbortController();
    state.controller = controller;
    this.#running++;
    const visual = 'image' in fragment;
    state.workSources = new Set([visual ? 'vision' : 'speech']);
    return this.#process(id, state, fragment, controller)
      .finally(() => {
        this.#running--;
        state.controller = null;
        state.workSources.clear();
        if (
          visual &&
          !state.waitingImage &&
          !state.visualController &&
          !state.pending.some((item) => 'image' in item)
        )
          this.#readyVision(id, state);
        // Give sessions with waiting work a turn before returning to this session.
        if (this.#sessions.get(id) === state) {
          this.#sessions.delete(id);
          this.#sessions.set(id, state);
        }
        this.#schedule();
      })
      .catch(() => {});
  }

  #publish(id: string, state: State): void {
    this.#trim(state);
    if (state.snapshot.notice !== 'provider' && state.snapshot.notice !== 'rate-limit')
      delete state.snapshot.providerIssue;
    state.snapshot.revision++;
    this.emit(id, state.snapshot);
  }

  #transition(
    record: LiveQuestion,
    status: LiveQuestion['status'],
    patch: Partial<LiveQuestion> = {},
  ): LiveQuestion {
    return liveQuestionSchema.parse({
      ...record,
      ...patch,
      status,
      revision: (patch.revision ?? record.revision) + 1,
      updatedAt: Date.now(),
    });
  }

  #finish(state: State, id: string, status: 'completed' | 'cancelled' | 'failed') {
    const record = state.records.get(id);
    if (record) state.records.set(id, this.#transition(record, status));
  }

  #trim(state: State) {
    const cards = state.snapshot.cards;
    // JSON escapes can expand arbitrary provider text beyond its UTF-8 size.
    while (cards.length > maxLiveCards || Buffer.byteLength(JSON.stringify(cards)) > 768 * 1024) {
      const removed = cards.pop()!;
      state.records.delete(removed.id);
      this.#forgetReplay(removed.id);
      state.snapshot.historyTrimmed = true;
    }
  }

  #take(id: string, state: State): void {
    if (state.limit.take(id) !== null || this.#budget.take('live') !== null)
      throw new AppError('RATE_LIMITED');
  }

  async #process(
    id: string,
    state: State,
    incoming: Input,
    controller: AbortController,
  ): Promise<void> {
    const signal = controller.signal;
    const current = () =>
      this.#sessions.get(id) === state && state.snapshot.armed && !signal.aborted && this.valid(id);
    const visual = 'image' in incoming;
    const provider = forSession(this.provider, id);
    if (!provider) return;
    const started = performance.now();
    let firstTextMs: number | null = null;
    let failed = false;
    let card: LiveSnapshot['cards'][number] | undefined;
    let failureCapability: ProviderCapability = 'language';
    try {
      let fragment: Fragment;
      let evidence: VisualEvidence | undefined;
      let visualQuestion: string | undefined;
      if (visual) {
        evidence = incoming.evidence;
        const spoken = [...state.fragments]
          .reverse()
          .find((part) => this.#related(part, incoming.evidence));
        visualQuestion = evidence.question ?? undefined;
        if (spoken && !incoming.shortcut) {
          fragment = { ...spoken, timestamp: incoming.timestamp, capturedAt: incoming.timestamp };
          state.workSources.add('speech');
        } else if (visualQuestion) {
          fragment = {
            id: incoming.id,
            text: visualQuestion,
            source: 'caption',
            timestamp: incoming.timestamp,
          };
        } else {
          state.snapshot.notice = 'incomplete';
          this.#publish(id, state);
          return;
        }
      } else {
        fragment = incoming;
        const sensitivity = this.#settings(state).sensitivity;
        for (let part = 0; part < 3; part++) {
          const wait = completionWait(fragment.text, sensitivity);
          if (!wait) break;
          // Unfinished syntax needs more time than a finalized question.
          await delay(wait, undefined, { signal });
          if (!current()) return;
          const next = state.pending[0];
          if (!next || 'image' in next || stale(next)) break;
          const combined = combineUtterances(fragment, next);
          if (!combined) break;
          state.pending.shift();
          fragment = combined;
        }
        const previous = state.fragments.at(-1);
        const extended = previous && combineUtterances(previous, fragment);
        if (extended) fragment = extended;
        else if (!fragment.relatedIds) {
          const revised = reformulation(fragment.text);
          if (revised) fragment = { ...fragment, text: revised };
        }
        const frame = state.recentFrame;
        const attempted = state.lastContextExtraction;
        const visionProvider = forSession(this.visionProvider, id);
        if (
          frame &&
          visionProvider &&
          refersToSharedVisual(fragment.text) &&
          assessQuestion(fragment.text, true, this.#settings(state).detectionLanguage) !==
            'ignore' &&
          Date.now() - frame.timestamp < this.#frameLifetime(state) &&
          (attempted?.fingerprint !== frame.fingerprint ||
            Date.now() - attempted.timestamp >= evidenceTtlMs) &&
          state.evidence?.fingerprint !== frame.fingerprint
        ) {
          state.workSources.add('vision');
          try {
            this.#take(id, state);
            const extracted = await extractEvidence(
              this.meter?.language(id, 'visual-context', visionProvider) ?? visionProvider,
              frame.image,
              signal,
            );
            if (!current()) return;
            state.lastContextExtraction = { fingerprint: frame.fingerprint, timestamp: Date.now() };
            if (extracted) {
              this.#invalidateEvidence(state);
              const derived = { ...extracted, ...frame };
              state.evidence = derived;
              state.evidenceTimer = setTimeout(() => {
                if (state.evidence === derived) this.#invalidateEvidence(state);
              }, evidenceTtlMs).unref();
            }
          } catch {
            if (!current()) return;
            state.workSources.delete('vision');
          }
        }
        const candidate = state.evidence;
        if (
          candidate &&
          Date.now() - candidate.timestamp < evidenceTtlMs &&
          (!frame || candidate.fingerprint === frame.fingerprint) &&
          this.#related(fragment, candidate)
        ) {
          evidence = candidate;
          state.workSources.add('vision');
        }
      }
      const visualOnly = visual && !state.workSources.has('speech');
      const previous = visual ? null : state.continuation;
      if (!visual) state.continuation = null;
      const continuation =
        previous &&
        previous.fragment.source === fragment.source &&
        fragment.timestamp >= previous.fragment.timestamp &&
        fragment.timestamp - previous.fragment.timestamp <= 5_000 &&
        continuationLead.test(fragment.text)
          ? previous
          : null;
      const reconciled = visual
        ? fragment
        : continuation
          ? undefined
          : reconcileFragments(state.fragments, fragment);
      const recent = state.fragments.filter(
        (part) =>
          part.id !== fragment.id &&
          part.source === fragment.source &&
          fragment.timestamp >= part.timestamp &&
          fragment.timestamp - part.timestamp <= 12_000,
      );
      const fragments = continuation
        ? [continuation.fragment, fragment]
        : reconciled
          ? [reconciled]
          : fragment.relatedIds ||
              assessQuestion(fragment.text, true, this.#settings(state).detectionLanguage) ===
                'clear'
            ? [fragment]
            : [...recent, fragment].slice(-3);
      const text = fragments.map((part) => part.text).join(' ');
      const source = (reconciled ?? fragment).source;
      const intelligence = this.#settings(state);
      const activeProfile = liveProfile(state.knowledge);
      const automatic = state.preferences.mode === 'automatic' && !(visual && incoming.shortcut);
      const matchesAnswered = (question: string) =>
        automatic &&
        intelligence.suppressDuplicates &&
        state.snapshot.cards.some((item) => {
          const previous = state.records.get(item.id);
          if (
            item.status !== 'completed' ||
            item.knowledgeProfile?.id !== activeProfile?.id ||
            item.knowledgeProfile?.revision !== activeProfile?.revision ||
            item.id === continuation?.cardId ||
            fragment.timestamp - item.createdAt >= 25_000 ||
            (previous?.visualFingerprint &&
              evidence &&
              previous.visualFingerprint !== evidence.fingerprint &&
              evidence.imageNeeded !== false)
          )
            return false;
          const original = previous?.original ?? item.question;
          return duplicate(original, question) || isCoveredBy(original, question);
        });
      const memory = intelligence.useContext
        ? conversationMemory(
            text,
            matchingContextCards(state.snapshot.cards, activeProfile),
            state.snapshot.conversation?.entries ?? [],
            Date.now(),
            intelligence.includeVoiceContext && !intelligence.ignoreOwnSpeech,
          )
        : { answers: [], turns: [] };
      const recentContext = intelligence.useContext ? state.context : [];
      const queryTerms = new Set(words(text));
      const context = followsEarlier(text)
        ? recentContext.slice(-3)
        : recentContext
            .filter((turn) => words(turn).some((term) => term.length >= 5 && queryTerms.has(term)))
            .slice(-2);
      if (!context.length && source === 'remote_audio' && recentContext.length)
        context.push(recentContext.at(-1)!);
      const relevantHistory = memory.answers.slice(0, 2);
      if (!visual) state.fragments = [];
      if (matchesAnswered(text)) return;

      const input: GenerationInput = {
        system: questionClassificationPrompt,
        text: JSON.stringify({
          transcript: text,
          context,
          source,
          ...(memory.turns.length && { recentTurns: memory.turns }),
          ...(intelligence.detectionLanguage && {
            detectionLanguage: intelligence.detectionLanguage,
          }),
          ...(evidence && { visualEvidence: evidence.excerpt }),
        }),
        json: true,
        outputSchema: z.toJSONSchema(decisionSchema, { io: 'input' }),
        temperature: 0,
        maxOutputTokens: Math.min(400, 128 + Math.ceil(text.length / 2)),
      };
      const inputIds = [
        ...new Set([
          ...fragments.flatMap((part) => part.relatedIds ?? (part.id ? [part.id] : [])),
          ...(evidence ? [evidence.id] : []),
        ]),
      ];
      const previousCandidate = state.candidate;
      const createdAt = Date.now();
      const continuesCandidate =
        previousCandidate &&
        createdAt - previousCandidate.updatedAt <= MAX_INPUT_AGE_MS &&
        previousCandidate.inputIds.some((inputId) => inputIds.includes(inputId));
      let record = liveQuestionSchema.parse({
        id: continuesCandidate ? previousCandidate.id : randomUUID(),
        sessionId: id,
        inputIds,
        original: text,
        normalized: text,
        status: 'received',
        source: visualOnly ? 'vision' : evidence ? 'combined' : 'speech',
        intent: null,
        confidence: null,
        ambiguity: null,
        ...(evidence && { visualEvidenceId: evidence.id, visualFingerprint: evidence.fingerprint }),
        contextIds: relevantHistory.map((item) => item.id),
        revision: continuesCandidate ? previousCandidate.revision + 1 : 0,
        createdAt: continuesCandidate ? previousCandidate.createdAt : createdAt,
        updatedAt: createdAt,
      });
      const shape = assessQuestion(
        text,
        relevantHistory.length > 0 || context.length > 0 || memory.turns.length > 0,
        intelligence.detectionLanguage,
      );
      let decision: z.infer<typeof decisionSchema>;
      if (!evidence && refersToSharedVisual(text)) {
        decision = { kind: 'ambiguous' };
      } else if (visualOnly && visualQuestion) {
        decision = { kind: 'answer', question: visualQuestion, confidence: evidence?.confidence };
      } else if (shape === 'ignore') {
        decision = { kind: 'ignore' };
      } else if (shape === 'incomplete') {
        decision = { kind: 'incomplete' };
      } else if (
        shape === 'clear' &&
        recognizablyEnglish(text) &&
        (!intelligence.detectionLanguage || intelligence.detectionLanguage === 'en') &&
        intelligence.sensitivity !== 'conservative' &&
        !reconciled &&
        !continuation &&
        ((source === 'caption' && fragment.capturedAt !== undefined) ||
          state.preferences.mode === 'on-demand' ||
          (followsEarlier(text) && text.length <= 18 && relevantHistory.length > 0))
      ) {
        decision = {
          kind: 'answer',
          question: text.slice(0, maxLiveQuestionChars),
          confidence: 0.93,
        };
      } else {
        this.#take(id, state);
        let raw = '';
        try {
          for await (const chunk of (
            this.meter?.language(id, 'classification', provider) ?? provider
          ).stream(input, signal)) {
            if (!current()) return;
            raw += chunk;
            if (raw.length > 4096) throw new AppError('PROVIDER_UNAVAILABLE');
          }
          if (!current()) return;
          decision = decisionSchema.parse(JSON.parse(raw));
        } catch (error) {
          if (!current()) return;
          if (!(error instanceof SyntaxError || error instanceof z.ZodError)) throw error;
          // Malformed classification is safe to ignore. Clear requests can still use ordinary generation.
          decision =
            shape === 'clear' && intelligence.sensitivity !== 'conservative'
              ? { kind: 'answer', question: text.slice(0, maxLiveQuestionChars) }
              : { kind: 'ambiguous' };
        }
      }
      const minimumConfidence = { conservative: 0.86, balanced: 0.75, responsive: 0.64 }[
        intelligence.sensitivity
      ];
      if (
        decision.kind === 'incomplete' ||
        decision.kind === 'ambiguous' ||
        (decision.kind === 'answer' &&
          decision.confidence !== undefined &&
          decision.confidence < minimumConfidence)
      ) {
        if (!visualOnly) {
          state.fragments = fragments.slice(-2);
          state.candidate = this.#transition(
            record,
            decision.kind === 'incomplete' ? 'incomplete' : 'ambiguous',
            {
              confidence: decision.kind === 'answer' ? (decision.confidence ?? null) : null,
              ambiguity: decision.kind === 'answer' ? 'low-confidence' : 'missing-context',
            },
          );
          if (state.snapshot.conversation) {
            clearTimeout(state.completionTimer);
            if (!state.snapshot.conversation.waiting) {
              this.#conversation(state, { waiting: true });
              this.#publish(id, state);
            }
            state.completionTimer = setTimeout(() => {
              if (this.#sessions.get(id) !== state || !state.snapshot.conversation?.waiting) return;
              this.#clearWaiting(state);
              this.#publish(id, state);
            }, 5500).unref();
          }
          if (visual || refersToSharedVisual(text)) {
            state.snapshot.notice = 'incomplete';
            this.#publish(id, state);
          }
        }
        return;
      }
      if (!visualOnly && decision.kind !== 'ignore')
        state.context = [...context, (reconciled ?? fragment).text.slice(0, 240)].slice(-6);
      if (!visualOnly || continuesCandidate) state.candidate = null;
      if (decision.kind === 'ignore') return;
      const excerpt = transcriptExcerpt(text, decision.question);
      if (!excerpt) throw new AppError('PROVIDER_UNAVAILABLE');
      const question = continuation && text.startsWith(excerpt) ? text : excerpt;
      if (matchesAnswered(question)) return;
      const displayQuestion =
        question.length <= maxLiveQuestionChars
          ? question
          : `${question
              .slice(0, maxLiveQuestionChars - 1)
              .replace(/[\uD800-\uDBFF]$/u, '')
              .trimEnd()}…`;
      // Never start an answer that became stale during classification or backpressure.
      if (stale(fragment)) return;
      const normalized =
        source === 'remote_audio' && (decision.confidence ?? 0) >= 0.9
          ? correctedQuestion(question, decision.correctedQuestion ?? undefined)
          : question;
      if (normalized !== question && matchesAnswered(normalized)) return;
      const detectedKind = decision.classification ?? evidence?.kind ?? questionKind(question);
      this.#markQuestion(state, inputIds);
      this.#clearWaiting(state);
      const parentId = followsEarlier(question) ? relevantHistory[0]?.id : undefined;
      if (state.preferences.mode === 'on-demand' && !(visual && incoming.shortcut)) {
        this.#setDetected(
          id,
          state,
          {
            key: fragment.id ?? randomUUID(),
            text: normalized,
            evidence,
            kind: detectedKind,
            parentId,
          },
          record.source,
        );
        return;
      }
      const contextStarted = performance.now();
      const knowledge = assembleKnowledge(
        state.knowledge,
        state.instructions,
        state.preferences,
        followsEarlier(question) ? `${question} ${relevantHistory[0]?.question ?? ''}` : question,
      );
      const personalTemplate = personalTalkingPoints(question, decision.personalExperience);
      const personal =
        localizedAnswer(question, knowledge.preferences.language) ||
        knowledge.hasPersonalFacts ||
        state.instructions ||
        knowledge.prompt.userInstructions
          ? undefined
          : personalTemplate;

      const retry = state.snapshot.cards.find((item) => {
        if (item.status !== 'failed' && item.status !== 'cancelled') return false;
        const previous = state.records.get(item.id);
        const original = previous?.original ?? item.question;
        return (
          previous?.visualFingerprint === evidence?.fingerprint &&
          protectedTerms(original) === protectedTerms(question) &&
          words(original).join(' ') === words(question).join(' ')
        );
      });
      const previousRecord = retry && state.records.get(retry.id);
      record = this.#transition(record, 'validated', {
        id: retry?.id ?? record.id,
        revision: previousRecord?.revision ?? record.revision,
        createdAt: retry?.createdAt ?? record.createdAt,
        original: question,
        normalized,
        classification: detectedKind ?? 'general',
        ...(evidence?.details && { visualDetails: evidence.details }),
        intent: personalTemplate ? 'personal' : 'guidance',
        confidence: decision.confidence ?? null,
      });
      record = this.#transition(this.#transition(record, 'queued'), 'generating');
      if (personal) record = this.#transition(record, 'completed');
      state.records.set(record.id, record);
      card = {
        id: record.id,
        question: displayQuestion,
        text: personal ?? '',
        status: personal ? 'completed' : 'streaming',
        createdAt: record.createdAt,
        source: record.source,
        ...(parentId && { parentId }),
        ...(record.classification && { classification: record.classification }),
        ...(knowledge.profile && { knowledgeProfile: knowledge.profile }),
        ...(knowledge.unavailable && { knowledgeUnavailable: true }),
      };
      state.snapshot.notice = null;
      state.snapshot.cards = retry
        ? state.snapshot.cards.map((item) => (item.id === card!.id ? card! : item))
        : [card, ...state.snapshot.cards];
      this.#trim(state);
      this.#publish(id, state);
      if (personal) {
        firstTextMs = Date.now() - fragment.timestamp;
        if (!/[.!?]$/.test(question))
          state.continuation = { fragment: { ...fragment, text: question }, cardId: card.id };
        return;
      }
      const authorizedProfile = relevantProfile(state.profile, question);
      const image =
        evidence &&
        (evidence.imageNeeded !== false || evidence.kind === 'diagram' || evidence.kind === 'math')
          ? evidence.image
          : undefined;
      const answer: GenerationInput = {
        system:
          automaticAnswerPrompt + (knowledge.explainEvidence ? ` ${knowledgeAnswerRules}` : ''),
        text: JSON.stringify({
          question: record.normalized,
          context: text === question ? context : [...context, text],
          ...(relevantHistory.length > 0 && { relevantHistory }),
          depth: decision.depth ?? 'brief',
          classification: record.classification,
          ...(personalTemplate && !knowledge.hasPersonalFacts && { personalTemplate }),
          ...(memory.turns.length && { recentTurns: memory.turns }),
          ...(intelligence.formatAnswers && {
            suggestedStructure: answerGuidance(record.classification),
          }),
          ...(evidence && { visualEvidence: evidence.excerpt }),
          ...(authorizedProfile && { authorizedProfile }),
          ...knowledge.prompt,
          ...((state.preferences !== defaultAnswerPreferences || knowledge.profile) && {
            preferences: knowledge.preferences,
          }),
        }),
        ...(image && { image }),
        contextMs: performance.now() - contextStarted,
        maxOutputTokens: answerTokenBudget(
          evidence || decision.depth === 'detailed' || knowledge.preferences.length === 'detailed'
            ? 480
            : 300,
          record.normalized,
          knowledge.preferences.language,
        ),
        temperature: 0,
        requireComplete: true,
      };
      this.#take(id, state);
      if (image) failureCapability = 'vision';
      const answerProvider = image ? forSession(this.visionProvider, id) : provider;
      if (!answerProvider) throw new AppError('PROVIDER_UNAVAILABLE');
      let lastPublished = performance.now();
      let truncated = false;
      let received = '';
      for await (const chunk of (
        this.meter?.language(id, 'automatic', answerProvider) ?? answerProvider
      ).stream(answer, signal)) {
        if (!current()) return;
        received += chunk;
        card.text = received.slice(0, maxLiveAnswerChars).replace(/[\uD800-\uDBFF]$/u, '');
        if (firstTextMs === null && card.text.trim()) {
          firstTextMs = Date.now() - (fragment.capturedAt ?? fragment.timestamp);
          this.#publish(id, state);
          lastPublished = performance.now();
        } else if (performance.now() - lastPublished >= 40) {
          this.#publish(id, state);
          lastPublished = performance.now();
        }
        if (received.length > maxLiveAnswerChars) {
          truncated = true;
          break;
        }
      }
      if (!current()) return;
      card.status = card.text.trim() && !truncated ? 'completed' : 'failed';
      if (truncated) state.snapshot.notice = 'truncated';
      else if (card.status === 'failed') state.snapshot.notice = 'provider';
      if (card.status === 'completed') applyCitations(card, knowledge.evidence, knowledge.managed);
      failed = card.status === 'failed';
      this.#finish(state, card.id, card.status);
      if (!visual && !failed && !/[.!?]$/.test(question))
        state.continuation = { fragment: { ...fragment, text: question }, cardId: card.id };
      this.#publish(id, state);
    } catch (error) {
      if (!current()) return;
      failed = true;
      if (
        !(error instanceof ProviderOutputTruncated) &&
        !(error instanceof AppError && error.code === 'USAGE_LIMIT')
      ) {
        state.snapshot.providerIssue = providerFailure(error);
        this.invalidate?.(id, failureCapability);
      }
      if (card) {
        card.status = 'failed';
        this.#finish(state, card.id, 'failed');
      }
      state.snapshot.notice =
        error instanceof ProviderOutputTruncated
          ? 'truncated'
          : error instanceof AppError && error.code === 'USAGE_LIMIT'
            ? 'usage-limit'
            : error instanceof AppError && error.code === 'RATE_LIMITED'
              ? 'rate-limit'
              : 'provider';
      this.#publish(id, state);
    } finally {
      if (visual && failed) state.seenFrames.delete(incoming.fingerprint);
      this.measure({ firstTextMs, workMs: performance.now() - started, failed });
    }
  }
}
