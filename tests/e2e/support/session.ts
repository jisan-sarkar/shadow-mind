import { PROTOCOL_VERSION } from '../../../packages/shared/dist/index.js';
import { expect } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';

type Capture = { sessionId: string; token: string; pairingCode: string };
type Reply = {
  type: string;
  role?: string;
  snapshot?: { captureState: string };
  error?: { code: string };
};
// Only the synthetic backend is used. Never capture actual media in these tests.
export async function createCapture(request: APIRequestContext): Promise<Capture> {
  const response = await request.post('/api/sessions', {
    data: { version: PROTOCOL_VERSION, intent: 'pair' },
  });
  expect(response.status()).toBe(201);
  expect(response.headers()['cache-control']).toBe('no-store');
  return (await response.json()) as Capture;
}
export async function pairViewer(page: Page, code: string): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Session mode').selectOption('manual');
  await page.getByLabel('Pairing code').fill(code);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Connect session' }).click();
  await expect(page.getByRole('heading', { name: 'Practice workspace' })).toBeVisible();
  await expect(page.getByText('Connected', { exact: true })).toBeVisible();
}
export async function openCapture(page: Page, token: string): Promise<Reply> {
  await page.goto('/health');
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const socket = new WebSocket(`ws://${location.host}/ws`);
        (window as Window & { syntheticCapture?: WebSocket }).syntheticCapture = socket;
        const timer = setTimeout(() => {
          socket.close();
          reject(new Error('Capture connection timed out'));
        }, 5000);
        socket.addEventListener(
          'open',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        socket.addEventListener(
          'error',
          () => {
            clearTimeout(timer);
            reject(new Error('Capture connection failed'));
          },
          { once: true },
        );
      }),
  );
  return sendCapture(page, { type: 'auth', token });
}
export async function sendCapture(page: Page, command: Record<string, unknown>): Promise<Reply> {
  return page.evaluate(
    ({ command, protocol }) =>
      new Promise<Reply>((resolve, reject) => {
        const socket = (window as Window & { syntheticCapture?: WebSocket }).syntheticCapture;
        if (!socket || socket.readyState !== WebSocket.OPEN) {
          reject(new Error('Capture not connected'));
          return;
        }
        const requestId = crypto.randomUUID();
        const timer = setTimeout(() => {
          socket.removeEventListener('message', receive);
          reject(new Error('Capture reply timed out'));
        }, 5000);
        function receive(message: MessageEvent) {
          const reply = JSON.parse(String(message.data)) as Reply & { requestId?: string };
          if (reply.requestId !== requestId) return;
          clearTimeout(timer);
          socket?.removeEventListener('message', receive);
          resolve(reply);
        }
        socket.addEventListener('message', receive);
        socket.send(JSON.stringify({ ...command, version: protocol, requestId }));
      }),
    { command, protocol: PROTOCOL_VERSION },
  );
}
export async function endViewer(page: Page): Promise<void> {
  page.once('dialog', (dialog) => {
    void dialog.accept();
  });
  await page.getByRole('button', { name: 'End session' }).click();
  await expect(page.getByRole('heading', { name: 'Session unavailable' })).toBeVisible();
}
