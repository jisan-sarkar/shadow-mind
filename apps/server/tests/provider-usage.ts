import type { LanguageMetrics } from '../src/providers/llm.js';

export function providerUsage() {
  let requests = 0;
  let measured = 0;
  let input = 0;
  let output = 0;
  const metrics: LanguageMetrics = {
    onRequest() {
      requests++;
    },
    onUsage(usage) {
      measured++;
      input += usage.prompt_tokens;
      output += usage.completion_tokens;
    },
  };
  return {
    metrics,
    summary: () =>
      `Provider calls: ${requests}. Token usage reported on ${measured} calls: ${input} input and ${output} output.`,
  };
}
