import {
  aiCapabilitiesSchema,
  aiSettingsPaths,
  aiSettingsSchema,
  providerIssueMessage,
} from '@shadow-mind/shared';
import type { AiSettingsCommand } from '@shadow-mind/shared';

const messages: Record<string, string> = {
  'endpoint-not-allowed': 'Choose the custom endpoint approved by the backend operator.',
  'missing-key': 'Enter the API key required by this provider selection.',
  conflict: 'Settings changed in another tab. Reload the saved settings and try again.',
  busy: 'Another update or session is active. Finish it before trying again.',
  storage: 'The backend could not write its credential store. Check the store permissions.',
  disabled: 'Ask the backend operator to enable managed provider settings.',
  ...providerIssueMessage,
};

export function createAiSettingsClient(server: string, dashboard?: () => Promise<string | null>) {
  async function request<T>(
    path: string,
    body: object,
    schema: { safeParse(value: unknown): { success: true; data: T } | { success: false } },
    admin?: string,
    signal?: AbortSignal,
  ): Promise<T> {
    const timeout = AbortSignal.timeout(path === aiSettingsPaths.change ? 48_000 : 5000);
    const grant = await dashboard?.();
    if (dashboard && !grant)
      throw new Error(
        'In the extension, unlock AI configuration and authorize Web Companion under Advanced provider settings.',
      );
    let response: Response;
    try {
      response = await fetch(server + path, {
        method: 'POST',
        body: JSON.stringify(body),
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        headers: {
          'content-type': 'application/json',
          ...(admin && { authorization: `Bearer ${admin}` }),
          ...(grant && { 'x-shadow-mind-dashboard': grant }),
        },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      throw new Error(
        'Could not reach the Shadow Mind backend. Check that it is running and reachable.',
      );
    }
    if (!response.ok) {
      if (response.status === 401) throw new Error('The backend rejected the admin token.');
      if (response.status === 403)
        throw new Error(
          dashboard
            ? 'Authorize Web Companion under Advanced provider settings in the extension, or ask the server operator to enable managed settings.'
            : 'Ask the backend operator to enable Settings for this extension.',
        );
      const failure: unknown = await response.json().catch(() => null);
      const reason =
        failure && typeof failure === 'object' && 'reason' in failure ? failure.reason : undefined;
      throw new Error(
        typeof reason === 'string' && Object.hasOwn(messages, reason)
          ? messages[reason]
          : response.status === 429
            ? messages['rate-limit']
            : 'The backend could not update Settings. Check that it is running and try again.',
      );
    }
    const parsed = schema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) throw new Error('The backend returned an invalid AI settings response.');
    return parsed.data;
  }

  function readAiCapabilities(signal?: AbortSignal) {
    return request(aiSettingsPaths.capabilities, {}, aiCapabilitiesSchema, undefined, signal);
  }

  function readAiSettings(token: string, signal?: AbortSignal) {
    return request(aiSettingsPaths.settings, {}, aiSettingsSchema, token, signal);
  }

  function changeAiSettings(token: string, command: AiSettingsCommand, signal?: AbortSignal) {
    return request(aiSettingsPaths.change, command, aiSettingsSchema, token, signal);
  }

  return { readAiCapabilities, readAiSettings, changeAiSettings };
}
export type AiSettingsClient = ReturnType<typeof createAiSettingsClient>;
