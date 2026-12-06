import { personalProviderSchema, personalProviderTestPath } from '@shadow-mind/shared';
import type { PersonalProvider } from '@shadow-mind/shared';
import { SERVER_URL } from './api';

const storageKey = () => 'personal-provider:' + SERVER_URL;

function requireSecureTransport() {
  const url = new URL(SERVER_URL);
  if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    throw new Error('Personal credentials require HTTPS or a local loopback backend.');
}

export async function readPersonalProvider(): Promise<PersonalProvider | undefined> {
  // Restrict access before reading or writing private configuration.
  if (!globalThis.chrome?.storage?.local) return undefined;
  const saved = (await chrome.storage.local.get(storageKey()))[storageKey()];
  if (saved === undefined) return undefined;
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  requireSecureTransport();
  return personalProviderSchema.parse(saved);
}

export async function testPersonalProvider(value: PersonalProvider) {
  requireSecureTransport();
  const response = await fetch(new URL(personalProviderTestPath, SERVER_URL), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(personalProviderSchema.parse(value)),
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error('Provider test failed. Check the key, model and server policy.');
}

export async function savePersonalProvider(value: PersonalProvider) {
  requireSecureTransport();
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
  await chrome.storage.local.set({ [storageKey()]: personalProviderSchema.parse(value) });
}

export async function removePersonalProvider() {
  await chrome.storage.local.remove(storageKey());
}
