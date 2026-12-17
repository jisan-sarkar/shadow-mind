import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import type { APIRequestContext, Page } from '@playwright/test';
import { createCapture, endViewer, openCapture, pairViewer, sendCapture } from './support/session';

import { auditAccessibility } from './support/accessibility';

async function dashboard(page: Page, request: APIRequestContext) {
  const credential = randomBytes(32).toString('hex');
  const access = await request.post('/api/history/access', {
    headers: {
      origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      authorization: 'Bearer ' + credential,
    },
    data: {},
  });
  expect(access.status()).toBe(200);
  const { ticket } = (await access.json()) as { ticket: string };
  await page.goto('/history#' + ticket);
  await expect(page.getByText(/No matching sessions/)).toBeVisible();
  await page.getByRole('link', { name: 'Data settings' }).click();
  await page.getByLabel('Session history').selectOption('7');
  await page.getByLabel('Retain finalized transcripts').check();
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByText('Settings saved.')).toBeVisible();
  return credential;
}

test('guided practice, speech draft, and feedback use the authorized history', async ({
  page,
  request,
  baseURL,
}) => {
  test.setTimeout(60_000);
  await dashboard(page, request);
  await page.getByRole('link', { name: 'Workspace', exact: true }).click();
  await page.getByRole('link', { name: 'Practice' }).click();
  await page.getByLabel('Target role').fill('Synthetic backend role');
  await page.getByLabel('Question count').fill('2');
  await page.getByRole('checkbox', { name: /agree to send/ }).check();
  await page.getByRole('button', { name: 'Start practice' }).click();
  await expect(page.getByText('How would you explain a retry budget?')).toBeVisible();
  await page.getByRole('button', { name: 'Get hint' }).click();
  await expect(page.getByText('Start with why a limit matters.')).toBeVisible();
  const token = await page.evaluate(() => sessionStorage.getItem('shadow-mind-dashboard'));
  const headers = { origin: baseURL!, authorization: 'Bearer ' + token };
  const result = await request.post('/api/history', {
    headers,
    data: { type: 'interview', command: { action: 'status' } },
  });
  const { id } = (await result.json()) as { id: string };
  const pcm = Buffer.alloc(4000);
  for (let offset = 0; offset < pcm.length; offset += 2)
    pcm.writeInt16LE(offset % 4 ? 800 : -800, offset);
  const input = { type: 'voice', authorizedUse: true, pcm: pcm.toString('base64') };
  const voice = await request.post('/api/history/practice-voice', { headers, data: { id, input } });
  expect(voice.status()).toBe(200);
  const { text } = (await voice.json()) as { text: string };
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Practice paused' })).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.getByLabel('Your answer').fill(text);
  await page.getByRole('button', { name: 'Submit answer' }).click();
  await expect(page.getByText('Name the failure condition.')).toBeVisible();
  await page.getByRole('button', { name: 'Skip question' }).click();
  await page.getByRole('button', { name: 'End practice and get feedback' }).click();
  await expect(page.getByText('The answer uses a bounded retry budget.')).toBeVisible();
  const shots = process.env.SHADOW_MIND_UI_SHOTS;
  if (shots) await page.screenshot({ path: resolve(shots, 'phase8-practice.png'), fullPage: true });
  await page.getByRole('link', { name: 'View and export in History' }).click();
  await expect(page.getByRole('heading', { name: 'AI practice feedback' })).toBeVisible();
  await page.getByRole('button', { name: 'Answers', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Copy response', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use in Ask AI', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  await page.getByLabel('Practice mode').selectOption('simulation');
  await page.getByRole('checkbox', { name: /agree to send/ }).check();
  await page.getByRole('button', { name: 'Start practice' }).click();
  await expect(page.getByRole('heading', { name: 'Question 1 of 4' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Get hint' })).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.getByLabel('Your answer').focus();
  await expect(page.getByLabel('Your answer')).toBeFocused();
  await auditAccessibility(page);
  if (shots)
    await page.screenshot({ path: resolve(shots, 'phase8-practice-mobile.png'), fullPage: true });
});

test('meeting review cites transcript, drops unsupported action fields, and exports edits', async ({
  page,
  context,
  request,
}) => {
  test.setTimeout(60_000);
  const credential = await dashboard(page, request);
  const issued = await createCapture(request);
  const capture = await context.newPage();
  await openCapture(capture, issued.token);
  expect(await sendCapture(capture, { type: 'history.attach', credential })).toMatchObject({
    type: 'ack',
  });
  await page.getByRole('link', { name: 'Workspace', exact: true }).click();
  await pairViewer(page, issued.pairingCode);
  await sendCapture(capture, { type: 'live.enable', authorizedUse: true });
  const activation = crypto.randomUUID();
  await sendCapture(capture, {
    type: 'capture.state',
    source: 'captions',
    state: 'active',
    authorizedUse: true,
    activation,
  });
  const statement = 'Mira said I will draft the retry checklist.';
  await sendCapture(capture, {
    type: 'input.caption',
    automatic: true,
    utteranceId: crypto.randomUUID(),
    activation,
    final: true,
    text: statement,
  });
  await page.getByRole('button', { name: 'Transcript', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Transcript entries' })).toContainText(statement);
  await endViewer(page);
  await page.getByRole('link', { name: 'Session history' }).click();
  await page.getByRole('link', { name: statement, exact: true }).click();
  await page.getByRole('button', { name: 'Meeting', exact: true }).click();
  await page.getByRole('button', { name: 'Generate Meeting Summary' }).click();
  await expect(
    page.getByText('Mira · No due date specified · Priority not specified'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Task', { exact: true }).fill('Draft and review the retry checklist');
  await page.getByRole('button', { name: 'Save action item' }).click();
  await expect(page.getByText('AI extracted, edited by you')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Complete', exact: true }).check();
  await expect(page.getByRole('checkbox', { name: 'Complete', exact: true })).toBeChecked();
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  await auditAccessibility(page);
  const shots = process.env.SHADOW_MIND_UI_SHOTS;
  if (shots) await page.screenshot({ path: resolve(shots, 'phase8-meeting.png'), fullPage: true });
  await page.getByText('Export', { exact: true }).click();
  await page.getByRole('combobox', { name: 'Content', exact: true }).selectOption('actions');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download', exact: true }).click();
  expect((await download).suggestedFilename()).toMatch(/actions\.md$/);
});

test('answer playback starts explicitly and supports pause, resume, and audio gating', async ({
  page,
  context,
  request,
}) => {
  await page.addInitScript(() => {
    const synth = Object.assign(new EventTarget(), {
      getVoices: () => [
        { voiceURI: 'synthetic-local', name: 'Local fixture', lang: 'en-US', localService: true },
      ],
      speak: () => {
        document.documentElement.dataset.voice = 'playing';
      },
      pause: () => {
        document.documentElement.dataset.voice = 'paused';
      },
      resume: () => {
        document.documentElement.dataset.voice = 'playing';
      },
      cancel: () => {
        document.documentElement.dataset.voice = 'stopped';
      },
    });
    Object.defineProperty(window, 'speechSynthesis', { value: synth });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class {
        constructor(readonly text: string) {}
      },
    });
  });
  const issued = await createCapture(request);
  const capture = await context.newPage();
  await openCapture(capture, issued.token);
  await page.goto('/live');
  await pairViewer(page, issued.pairingCode);
  const ask = page.getByRole('form', { name: 'Ask AI' });
  await ask.getByRole('textbox').fill('Explain the fixture retry budget.');
  await ask.getByRole('checkbox').check();
  await ask.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('Completed draft.')).toBeVisible();
  await page.getByText('Voice playback', { exact: true }).click();
  const root = page.locator('html');
  await expect(root).not.toHaveAttribute('data-voice', 'playing');
  await page.getByRole('button', { name: 'Play answer' }).click();
  await expect(root).toHaveAttribute('data-voice', 'playing');
  await page.getByRole('button', { name: 'Pause playback' }).click();
  await expect(root).toHaveAttribute('data-voice', 'paused');
  await page.getByRole('button', { name: 'Resume playback' }).click();
  await expect(root).toHaveAttribute('data-voice', 'playing');
  await page.getByRole('button', { name: 'Stop playback' }).click();
  await expect(root).toHaveAttribute('data-voice', 'stopped');
  await page.getByRole('button', { name: 'Play answer' }).click();
  expect(await sendCapture(capture, { type: 'live.enable', authorizedUse: true })).toMatchObject({
    type: 'ack',
  });
  expect(
    await sendCapture(capture, {
      type: 'capture.state',
      source: 'tab_audio',
      state: 'active',
      authorizedUse: true,
      activation: crypto.randomUUID(),
    }),
  ).toMatchObject({ type: 'ack' });
  await expect(root).toHaveAttribute('data-voice', 'stopped');
  await expect(page.getByRole('button', { name: 'Play answer' })).toBeDisabled();
  await endViewer(page);
});
