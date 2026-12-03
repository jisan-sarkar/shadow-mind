import { z } from 'zod';

export const providerIssueSchema = z.enum([
  'missing-configuration',
  'configuration-unavailable',
  'disabled-capability',
  'model-unavailable',
  'invalid-key',
  'provider-access',
  'billing',
  'rate-limit',
  'timeout',
  'provider-unavailable',
]);
export type ProviderIssue = z.infer<typeof providerIssueSchema>;

export const providerIssueMessage: Record<ProviderIssue, string> = {
  'missing-configuration': 'Choose an AI provider and verify its API key in Settings.',
  'configuration-unavailable':
    'The backend could not load the saved AI configuration. Check Settings or contact the backend operator.',
  'disabled-capability':
    'This capability is disabled or has no provider configured. Check AI Configuration in Settings.',
  'model-unavailable':
    'The configured model cannot perform this task. In Settings, choose a provider with this capability or ask the backend operator to check the model.',
  'invalid-key': 'The provider rejected the API key. Replace and verify the key in Settings.',
  'provider-access':
    'The provider denied access. Check the key’s project permissions and model access, then verify it in Settings.',
  billing:
    'The provider account has exhausted its quota or requires billing. Check usage and billing with the provider, then verify the configuration in Settings.',
  'rate-limit': 'A request limit was reached at the AI provider. Wait briefly, then try again.',
  timeout: 'The AI provider took too long to respond. Try again in a moment.',
  'provider-unavailable':
    'The AI provider could not respond. Check its service status and try again.',
};

export function needsProviderSettings(issue: ProviderIssue): boolean {
  return issue !== 'rate-limit' && issue !== 'timeout' && issue !== 'provider-unavailable';
}
