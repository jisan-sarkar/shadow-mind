import type { ConversationEntry, LiveQuestion, LiveSnapshot } from '@shadow-mind/shared';
import { followsEarlier, terms } from './question-intake.js';

const guidance: Partial<Record<NonNullable<LiveQuestion['classification']>, string>> = {
  concept: 'Give a direct definition and a short useful example.',
  comparison:
    'State the distinction first, then compare trade-offs and use cases. Use a compact table only when it helps.',
  code: 'Give the approach, readable code when requested, key edge cases, and complexity when it matters.',
  debugging:
    'Separate confirmed evidence from assumptions, then suggest a fix and how to verify it.',
  'system-design':
    'State requirements and assumptions, then outline components, data flow, reliability and trade-offs.',
  behavioral:
    'Offer a STAR outline with placeholders for the participant’s real facts. Never fabricate personal history.',
  math: 'Give the assumptions, formula, essential calculation and result.',
  document: 'Ground the answer in the submitted excerpts and identify missing evidence.',
  'visual-analysis':
    'Describe relevant visible evidence and distinguish observations from inference.',
  'follow-up':
    'Resolve references using relevant earlier turns. Ask a concise clarifying question if the reference is ambiguous.',
};
export function answerGuidance(kind: LiveQuestion['classification']): string | undefined {
  return kind && guidance[kind];
}

const ignored = new Set([
  'please',
  'explain',
  'could',
  'about',
  'would',
  'should',
  'there',
  'their',
  'which',
  'another',
]);
function relevantTerms(text: string) {
  return new Set(terms(text).filter((word) => word.length >= 4 && !ignored.has(word)));
}
function score(query: Set<string>, text: string) {
  return [...relevantTerms(text)].filter((word) => query.has(word)).length;
}

export function conversationMemory(
  text: string,
  cards: readonly LiveSnapshot['cards'][number][],
  entries: readonly ConversationEntry[],
  now: number,
  voiceContext = false,
) {
  const query = relevantTerms(text);
  const referring = followsEarlier(text) || /\b(?:it|that|those|previous|earlier)\b/i.test(text);
  const exactAnswer = /\b(?:code|implementation|previous answer|earlier answer)\b/i.test(text);
  const answers = cards
    .filter((card) => card.status === 'completed')
    .map((card, index) => ({
      card,
      rank:
        score(query, card.question) * 3 +
        score(query, card.text) +
        (referring && index === 0 ? 5 : 0),
    }))
    .filter(({ rank }) => rank > 0)
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 3)
    .map(({ card }, index) => ({
      id: card.id,
      question: card.question,
      answer: card.text
        .slice(0, index === 0 && referring && exactAnswer ? 1600 : 520)
        .replace(/[\uD800-\uDBFF]$/u, ''),
      source: card.source,
    }));
  const recent = entries
    .filter(
      (entry) =>
        entry.final &&
        now - entry.timestamp <= 120_000 &&
        (entry.source !== 'voice' || voiceContext) &&
        entry.text.trim() !== text.trim(),
    )
    .slice(-12)
    .map((entry) => ({
      entry,
      rank: score(query, entry.text) * 3 + (referring ? 1 : 0),
    }))
    .filter(({ rank }) => rank > 0)
    .sort((a, b) => b.rank - a.rank || b.entry.timestamp - a.entry.timestamp)
    .slice(0, 3)
    .sort((a, b) => a.entry.timestamp - b.entry.timestamp)
    .map(({ entry }) => ({
      source: entry.source,
      text: entry.text.slice(0, 320).replace(/[\uD800-\uDBFF]$/u, ''),
    }));
  return { answers, turns: recent };
}
