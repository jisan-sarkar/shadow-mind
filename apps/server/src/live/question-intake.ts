import type { IntelligenceSettings, LiveQuestion } from '@shadow-mind/shared';

export function terms(text: string): string[] {
  return (
    text
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  );
}

const courtesy =
  /^(?:hi|hello|hey|good (?:morning|afternoon|evening)|i appreciate (?:that|it|the explanation)|that makes sense|thanks(?: a lot)?|thank you(?: very much)?|thank you for (?:joining|asking)|sure|okay|ok|yeah|yep|right|exactly|of course|no problem|sounds good|nice to meet you|umm*|uhh*|hmm*|হ্যালো|ধন্যবাদ|ঠিক আছে|hola|gracias|bonjour|merci)(?:[,.!?…।！？؟\s]+(?:everyone|there|so|um+|uh+|thanks|okay))*[,.!?…।！？؟\s]*$/iu;
const routine =
  /^(?:how are you(?: doing)?|can you hear me|is my (?:mic|camera) (?:on|working)|are we ready|how was your (?:day|weekend)|shall we start)[?!.\s]*$/iu;
const direct =
  /^(?:what|who|why|how|where|when|which|can|could|would|should|does|do|did|is|are|will|est-ce que|was ist|wie (?:kann|funktioniert))\b/i;
const task =
  /^(?:(?:please|now)\s+)*(?:explain|compare|contrast|describe|implement|write|solve|design|calculate|debug|show me|give (?:me|an)|tell me|walk me through|find|demonstrate)\b/i;
const indirect =
  /\b(?:i(?:['’]d| would) like (?:you to|to (?:know|understand|see))|i(?:['’]m| am) wondering|i wonder|help me (?:understand|figure out)|the task is to|your task is to|the question is|let(?:'s| us) (?:look at|consider|explore))\b/i;
const nonEnglishQuestion =
  /(?:কীভাবে|কেন|কিভাবে|কী|কি\s|কোনটি|বলুন|ব্যাখ্যা|পার্থক্য|লিখুন|¿|^(?:cómo|qué|pourquoi|comment|como|qual)(?=\s|[?？]|$))/iu;
const trailing =
  /(?:[,:–—-]|\.{3}|…|\b(?:if|whether|to|because|for|with|the|a|an|of|and|or|would|could|should|(?:would|could|should|can|will) you))\s*$/iu;
const spokenAnswer =
  /^(?:i (?:used|implemented|built|designed|worked|started|solved|chose|think|believe|would|usually)|we (?:used|implemented|built|designed|worked|started|solved|chose)|my (?:approach|experience) (?:was|is))\b/i;
const bengaliOnly = /^[\p{Script=Bengali}\p{Script=Common}\p{Script=Inherited}]+$/u;
const newRequest =
  /[.!।]\s+(?:what|who|when|how|why|which|explain|compare|describe|write|design|return)\b/i;

export function followsEarlier(text: string): boolean {
  return /^(?:how[?？.\s]*$|why\b|how so|and (?:why|how|what)|what about|what if|could you elaborate|can you (?:elaborate|explain further)|explain (?:that|again)|give (?:me )?another)|\b(?:previous (?:answer|code)|your earlier|another example|the second approach|same thing|its (?:time|space) complexity|(?:measure|test|verify|improve|implement|handle|explain) (?:that|it|those))\b|^(?:কেন|আরও একটি)/iu.test(
    text.trim(),
  );
}

export type Intake = 'ignore' | 'incomplete' | 'clear' | 'uncertain';

export function assessQuestion(
  text: string,
  hasContext: boolean,
  language: IntelligenceSettings['detectionLanguage'] = '',
): Intake {
  const value = text.trim();
  const words = terms(value);
  if (!words.length || courtesy.test(value) || routine.test(value)) return 'ignore';
  if (
    spokenAnswer.test(value) &&
    !/[?？؟]/u.test(value) &&
    !indirect.test(value) &&
    !newRequest.test(value)
  )
    return 'ignore';
  const followUp = followsEarlier(value);
  const framedProblem = /^(?:given|suppose|imagine|consider|assume)\b/i.test(value);
  const containsQuestion = /[?？؟]/u.test(value);
  const cue =
    direct.test(value) ||
    task.test(value) ||
    indirect.test(value) ||
    nonEnglishQuestion.test(value) ||
    framedProblem;
  if (
    framedProblem &&
    !containsQuestion &&
    !/\b(?:return|find|calculate|design|implement|explain|write|determine)\b/i.test(value)
  )
    return 'incomplete';
  if (cue && trailing.test(value.replace(/[?？؟]$/, ''))) return 'incomplete';
  if (
    !cue &&
    !containsQuestion &&
    !followUp &&
    (!language || language === 'bn') &&
    bengaliOnly.test(value)
  )
    return 'ignore';
  if (
    !cue &&
    !containsQuestion &&
    !followUp &&
    (!language || language === 'en') &&
    recognizablyEnglish(value) &&
    !newRequest.test(value)
  )
    return 'ignore';
  if (followUp && words.length <= 3) return hasContext ? 'clear' : 'uncertain';
  if (
    (direct.test(value) && /[?？؟]$/u.test(value) && words.length >= 4) ||
    (task.test(value) && words.length >= 4 && !indirect.test(value))
  )
    return 'clear';
  return 'uncertain';
}

export function completionWait(
  text: string,
  sensitivity: IntelligenceSettings['sensitivity'],
): number {
  const incomplete = trailing.test(text.trim());
  if (!incomplete && /[?？؟。]$/u.test(text.trim())) return 0;
  if (!incomplete && /[.!]$/u.test(text.trim()) && !/\b(?:e\.g|i\.e|etc)\.$/i.test(text.trim()))
    return 0;
  const wait = incomplete ? 1050 : 600;
  return wait + (sensitivity === 'conservative' ? 250 : sensitivity === 'responsive' ? -200 : 0);
}

export function mayContinue(first: string, second: string): boolean {
  const next = second.trim();
  return (
    !direct.test(next) &&
    !courtesy.test(next) &&
    !routine.test(next) &&
    !spokenAnswer.test(next) &&
    (trailing.test(first.trim()) ||
      /^(?:and then|as well as|including|in which|whereby|with|for|without|between|during|while|until|unless|before|after|because)\b/i.test(
        next,
      ))
  );
}

export function reformulation(text: string): string | undefined {
  const rest = /^(?:sorry[, ]+(?:i meant|let me rephrase)[,: ]*|actually[, ]+|i mean[, ]+)(.+)$/iu
    .exec(text.trim())?.[1]
    ?.trim();
  return rest && assessQuestion(rest, true) !== 'ignore' ? rest : undefined;
}

export function comparableQuestion(text: string): string {
  return terms(
    text
      .trim()
      .replace(
        /^(?:(?:please|kindly|um|uh)\s+)*(?:(?:can|could|would) you\s+)?(?:explain|tell me|show me)\s+(?=(?:how|what|when|where|why|which)\b)/iu,
        '',
      ),
  )
    .filter((word) => !/^(?:please|kindly|uh|um|the|a|an)$/.test(word))
    .join(' ');
}

export function questionKind(
  text: string,
  attachments?: 'document' | 'visual',
): LiveQuestion['classification'] {
  if (
    /\b(?:tell me about a time|describe a time|your (?:experience|actual|work history)|how did you (?:handle|verify|test))\b/i.test(
      text,
    )
  )
    return 'behavioral';
  if (/\b(?:debug|stack trace|exception|fails?|error message|not working)\b/i.test(text))
    return 'debugging';
  if (
    /\b(?:system design|design (?:a|the) (?:distributed|scalable|service|system)|architecture|reliability)\b/i.test(
      text,
    )
  )
    return 'system-design';
  if (/\b(?:compare|versus|differences?|trade-offs|contrast|advantages)\b|পার্থক্য/iu.test(text))
    return 'comparison';
  if (/\b(?:function|implement|algorithm|linked list|time complexity|refactor)\b/i.test(text))
    return 'code';
  if (/\b(?:calculate|solve|equation|probability|derivative)\b/i.test(text)) return 'math';
  if (followsEarlier(text)) return 'follow-up';
  if (attachments === 'document') return 'document';
  if (attachments === 'visual') return 'visual-analysis';
  if (/^(?:what (?:is|are)|explain|define)\b|কী/iu.test(text)) return 'concept';
  return 'general';
}

export function recognizablyEnglish(text: string): boolean {
  return !/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(text);
}
