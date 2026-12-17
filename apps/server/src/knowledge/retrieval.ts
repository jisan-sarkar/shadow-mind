import type { ContextProfile, KnowledgeSource } from '@shadow-mind/shared';

type Section = { label: string; text: string; terms: Set<string> };
type Document = { id: string; name: string; text: string; extension: string };
const ignored = new Set([
  'the',
  'and',
  'that',
  'this',
  'does',
  'with',
  'from',
  'what',
  'which',
  'when',
  'where',
  'would',
  'could',
  'should',
  'about',
  'tell',
  'please',
  'show',
  'explain',
  'describe',
  'give',
  'summarize',
  'document',
  'file',
  'into',
  'their',
  'there',
  'experience',
  'background',
  'resume',
  'résumé',
]);

function keywords(text: string) {
  const expanded = text
    .normalize('NFKC')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return new Set(
    (expanded.match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? []).filter((word) => !ignored.has(word)),
  );
}

function crop(text: string, limit: number) {
  return text
    .slice(0, limit)
    .replace(/[\uD800-\uDBFF]$/u, '')
    .trimEnd();
}

function sections(text: string, pdf = false): Section[] {
  const result: Section[] = [];
  let label = '';
  let block = '';
  const flush = () => {
    const content = block.trim();
    if (content)
      result.push({
        label: label || `Section ${result.length + 1}`,
        text: content,
        terms: keywords(label + ' ' + content),
      });
    block = '';
  };
  for (const [index, page] of text.split('\f').entries()) {
    label = pdf ? `Page ${index + 1}` : '';
    let fenced = false;
    for (const line of page.replace(/\r\n?/g, '\n').split('\n')) {
      const heading = !fenced && /^#{1,6}\s+(.+)/u.exec(line)?.[1];
      if (heading) {
        flush();
        label = crop(pdf ? `Page ${index + 1} · ${heading}` : heading, 140);
      }
      if (!block && !line.trim()) continue;
      if (/^\s*(?:```|~~~)/.test(line)) fenced = !fenced;
      if (block.length > 620 && !fenced && !line.trim()) flush();
      let remaining = line;
      while (remaining.length > 850) {
        flush();
        const part = remaining.slice(0, 850).replace(/[\uD800-\uDBFF]$/u, '');
        block = part;
        remaining = remaining.slice(part.length);
        flush();
      }
      if (block.length + remaining.length > 850) flush();
      block += remaining + '\n';
    }
    flush();
  }
  return result;
}

const index = new WeakMap<Document, Section[]>();
function chunks(document: Document) {
  const prior = index.get(document);
  if (prior) return prior;
  const prepared = sections(document.text, document.extension === 'pdf');
  index.set(document, prepared);
  return prepared;
}

function matches(query: Set<string>, words: Set<string>) {
  return [...query].filter((term) => words.has(term));
}

export function retrieveKnowledge(queryText: string, documents: Document[]) {
  const query = keywords(queryText);
  if (!query.size) return [];
  const frequency = new Map<string, number>();
  const ranked = documents.flatMap((document) => {
    const titleMatches = matches(query, keywords(document.name)).length;
    return chunks(document).flatMap((section) => {
      const matching = matches(query, section.terms);
      if (!matching.length && !titleMatches) return [];
      for (const term of matching) frequency.set(term, (frequency.get(term) ?? 0) + 1);
      return [{ document, section, matching, titleMatches }];
    });
  });
  const weight = (hit: (typeof ranked)[number]) =>
    hit.titleMatches * 2 +
    hit.matching.reduce((total, term) => total + 1 + 1 / (frequency.get(term) ?? 1), 0);
  ranked.sort((a, b) => weight(b) - weight(a));
  const used = new Set<string>();
  const counts = new Map<string, number>();
  let remaining = 2800;
  const results: { source: KnowledgeSource; text: string }[] = [];
  for (const { document, section } of ranked) {
    const comparable = section.text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ');
    const count = counts.get(document.id) ?? 0;
    if (count >= 2 || used.has(comparable)) continue;
    const text = crop(section.text, remaining);
    if (!text) continue;
    used.add(comparable);
    counts.set(document.id, count + 1);
    results.push({
      source: {
        id: `S${results.length + 1}` as KnowledgeSource['id'],
        documentId: document.id,
        name: document.name,
        section: section.label,
        excerpt: crop(text.replace(/\s+/gu, ' '), 240),
      },
      text,
    });
    remaining -= text.length;
    if (results.length === 4 || remaining < 140) break;
  }
  return results;
}

function relevantBackground(
  text: string,
  query: Set<string>,
  limit: number,
  includeOverview: boolean,
) {
  const ranked = sections(text)
    .map((section) => ({ section, score: matches(query, section.terms).length }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map(({ section }) => section.text)
    .join('\n');
  return crop(ranked || (includeOverview ? (sections(text)[0]?.text ?? '') : ''), limit);
}

export function profileContext(profile: ContextProfile, request: string) {
  const query = keywords(request);
  const personal =
    /\b(?:about yourself|(?:summarize|overview|describe|outline) (?:my|your) (?:professional )?(?:background|experience|resume|résumé|career))\b/iu.test(
      request,
    );
  const role =
    /\b(?:job description|role requirements|target (?:role|position|job)|qualifications for (?:this|the) (?:role|position))\b/iu.test(
      request,
    );
  return {
    purpose: profile.purpose,
    role: profile.role,
    experienceLevel: profile.level,
    domain: profile.domain,
    technologies: profile.stack,
    professionalBackground: relevantBackground(profile.background, query, 650, personal),
    resume: relevantBackground(profile.resume, query, 850, personal),
    jobRequirements: relevantBackground(profile.jobDescription, query, 750, role),
  };
}
