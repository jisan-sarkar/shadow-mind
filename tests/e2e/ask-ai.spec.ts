import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { createCapture, endViewer, pairViewer } from './support/session';

test('composes an authorized mixed request, refines it, and stops a follow-up in On-demand mode', async ({
  page,
  request,
}) => {
  const capture = await createCapture(request);
  await page.goto('/live');
  await pairViewer(page, capture.pairingCode);
  const composer = page.getByRole('form', { name: 'Ask AI' });
  const textbox = composer.getByRole('textbox', { name: 'Ask AI' });
  await composer.getByRole('checkbox').check();
  await expect(composer.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await composer.locator('input[type=file]').setInputFiles([
    { name: 'fixture.md', mimeType: 'text/markdown', buffer: Buffer.from('A synthetic fixture.') },
    { name: 'remove.txt', mimeType: 'text/plain', buffer: Buffer.from('Do not send me.') },
  ]);
  await composer.getByRole('button', { name: 'Remove remove.txt' }).click();
  await textbox.fill('Explain the synthetic fixture.');
  await textbox.press('Enter');
  const answer = page.getByRole('article', { name: 'Explain the synthetic fixture.' }).first();
  await expect(answer).toContainText('1 document');
  await expect(answer).toContainText('Completed draft.');
  await expect(textbox).toHaveValue('');
  await answer.getByText('Refine', { exact: true }).click();
  await answer.getByRole('button', { name: 'Shorten' }).click();
  await expect(page.getByText('Refined synthetic answer.')).toBeVisible();
  await expect(page.getByText('Answer variant', { exact: false })).toBeVisible();

  await page.getByRole('combobox', { name: 'Answer mode', exact: true }).selectOption('on-demand');
  await page.getByRole('button', { name: 'Generate Answer', exact: true }).click();
  await expect(
    page.getByText('No new question or useful captured context is available.'),
  ).toBeVisible();
  await textbox.fill('Please hold this synthetic stream.');
  await textbox.press('Enter');
  const followUp = page.getByRole('article', { name: 'Please hold this synthetic stream.' });
  await expect(followUp).toContainText('Synthetic Ask AI response.');
  await composer.getByRole('button', { name: 'Stop Generation' }).click();
  await expect(followUp).toContainText('Answer interrupted');
  await expect(followUp).not.toContainText('Completed draft.');
  await expect(textbox).toHaveValue('Please hold this synthetic stream.');
  const shots = process.env.SHADOW_MIND_UI_SHOTS;
  if (shots) await page.screenshot({ path: resolve(shots, 'phase4-companion.png') });
  await endViewer(page);
});

test('preserves a typed question when microphone permission is denied', async ({
  page,
  request,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        throw new DOMException('Synthetic permission denial', 'NotAllowedError');
      },
    });
  });
  const capture = await createCapture(request);
  await page.goto('/live');
  await pairViewer(page, capture.pairingCode);
  const composer = page.getByRole('form', { name: 'Ask AI' });
  const question = composer.getByRole('textbox', { name: 'Ask AI' });
  await composer.getByRole('checkbox').check();
  await question.fill('Can I send this draft without the microphone?');
  await composer.getByRole('button', { name: 'Record question' }).click();
  await expect(composer.getByRole('status')).toContainText('Microphone permission was denied');
  await expect(question).toHaveValue('Can I send this draft without the microphone?');
  await composer.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page.getByRole('article', { name: 'Can I send this draft without the microphone?' }),
  ).toContainText('Completed draft.');
  await endViewer(page);
});
