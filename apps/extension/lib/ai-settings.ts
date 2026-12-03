import {
  aiCapabilitiesSchema,
  aiSettingsPaths,
  aiSettingsSchema,
  providerIssueMessage,
} from '@shadow-mind/shared';
import type { AiSettingsCommand } from '@shadow-mind/shared';
import { SERVER_URL } from './api';

const messages: Record<string, string> = {
  'missing-key': 'Enter the API key required by this provider selection.',
  conflict: 'Settings changed in another tab. Reload the saved settings and try again.',
  busy: 'Another update or session is active. Finish it before trying again.',
  storage: 'The backend could not write its credential store. Check the store permissions.',
  disabled: 'Ask the backend operator to enable managed provider settings.',
  ...providerIssueMessage,
};

async function request(path: string, body: object, admin?: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(path === aiSettingsPaths.change ? 48_000 : 5000);
  let response: Response;
  try {
    response = await fetch(SERVER_URL + path, {
      method: 'POST',
      body: JSON.stringify(body),
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers: {
        'content-type': 'application/json',
        ...(admin && { authorization: `Bearer ${admin}` }),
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
      throw new Error('Ask the backend operator to enable Settings for this extension.');
    const failure = (await response.json().catch(() => ({}))) as { reason?: string };
    throw new Error(
      failure.reason && Object.hasOwn(messages, failure.reason)
        ? messages[failure.reason]
        : response.status === 429
          ? messages['rate-limit']
          : 'The backend could not update Settings. Check that it is running and try again.',
    );
  }
  return response.json() as Promise<unknown>;
}

export async function readAiCapabilities(signal?: AbortSignal) {
  return aiCapabilitiesSchema.parse(
    await request(aiSettingsPaths.capabilities, {}, undefined, signal),
  );
}

export async function readAiSettings(token: string, signal?: AbortSignal) {
  return aiSettingsSchema.parse(await request(aiSettingsPaths.settings, {}, token, signal));
}

export async function changeAiSettings(
  token: string,
  command: AiSettingsCommand,
  signal?: AbortSignal,
) {
  return aiSettingsSchema.parse(await request(aiSettingsPaths.change, command, token, signal));
}
