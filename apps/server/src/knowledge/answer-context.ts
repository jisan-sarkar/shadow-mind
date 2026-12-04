import type { AnswerPreferences, LiveSnapshot, ProfileReference } from '@shadow-mind/shared';
import type { SessionKnowledge } from './library.js';

export function liveProfile(selection?: SessionKnowledge): ProfileReference | undefined {
  try {
    return selection?.profile();
  } catch {
    return undefined;
  }
}

export function matchingContextCards(
  cards: LiveSnapshot['cards'],
  profile: ProfileReference | undefined,
): LiveSnapshot['cards'] {
  return cards.filter(
    ({ knowledgeProfile }) =>
      !knowledgeProfile ||
      (knowledgeProfile.id === profile?.id && knowledgeProfile.revision === profile.revision),
  );
}

export function assembleKnowledge(
  selection: SessionKnowledge | undefined,
  sessionInstructions: string | undefined,
  defaults: AnswerPreferences,
  query: string,
  attachmentLength = 0,
) {
  let resolved: ReturnType<SessionKnowledge['resolve']> | undefined;
  let unavailable = false;
  try {
    resolved = selection?.resolve(query);
  } catch {
    unavailable = true;
  }
  let budget = Math.max(2500, 7500 - Math.ceil(attachmentLength / 5));
  const include = (value = '') => {
    const trimmed = value
      .slice(0, budget)
      .replace(/[\uD800-\uDBFF]$/u, '')
      .trimEnd();
    budget -= trimmed.length;
    return trimmed;
  };
  const session = include(sessionInstructions);
  const profile = include(resolved?.profileInstructions);
  const global = include(resolved?.globalInstructions);
  const fields = Object.entries(resolved?.background ?? {});
  const background = Object.fromEntries(
    fields.map(([name, value]) => [name, include(value)]).filter(([, value]) => value),
  );
  const evidence = (resolved?.evidence ?? []).flatMap(({ source, text }) => {
    if (budget < 140) return [];
    const excerpt = include(text);
    return [
      {
        source: {
          ...source,
          excerpt: excerpt
            .replace(/\s+/gu, ' ')
            .slice(0, 240)
            .replace(/[\uD800-\uDBFF]$/u, ''),
        },
        text: excerpt,
      },
    ];
  });
  const documentRequest =
    /\b(?:according to|from|based on|in|use) (?:my|our|the|this) (?:docs?|documents?|handbook|notes|knowledge (?:base|library))\b/iu.test(
      query,
    );
  return {
    profile: resolved?.profile,
    preferences: {
      ...defaults,
      length: resolved?.preferences?.length ?? defaults.length,
      tone: resolved?.preferences?.tone ?? defaults.tone,
      language: resolved?.preferences?.language ?? defaults.language,
      programmingLanguage:
        resolved?.preferences?.programmingLanguage ?? defaults.programmingLanguage,
    },
    unavailable,
    managed: Boolean(selection),
    explainEvidence: Boolean(evidence.length || (selection && documentRequest)),
    hasPersonalFacts: Boolean(background.professionalBackground || background.resume),
    evidence,
    prompt: {
      ...((session || profile || global) && { userInstructions: { session, profile, global } }),
      ...(Object.keys(background).length > 0 && { profileBackground: background }),
      ...(selection &&
        documentRequest &&
        !evidence.length && {
          knowledgeEvidenceStatus: unavailable
            ? 'Library unavailable'
            : 'No relevant excerpts available',
        }),
      ...(evidence.length > 0 && {
        knowledgeEvidence: evidence.map(({ source, text }) => ({
          reference: source.id,
          document: source.name,
          section: source.section,
          text,
        })),
      }),
    },
  };
}

export function applyCitations(
  card: LiveSnapshot['cards'][number],
  evidence: ReturnType<typeof assembleKnowledge>['evidence'],
  managed: boolean,
) {
  if (!managed) return;
  const cited = new Set<string>();
  const allowed = new Set(evidence.map(({ source }) => source.id as string));
  card.text = card.text.replace(/\[(S\d+)\]/g, (marker: string, id: string) => {
    if (!allowed.has(id)) return '';
    cited.add(id);
    return marker;
  });
  const sources = evidence.filter(({ source }) => cited.has(source.id)).map(({ source }) => source);
  if (sources.length) card.knowledgeSources = sources;
}
