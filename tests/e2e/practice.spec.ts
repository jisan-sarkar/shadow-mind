import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function begin(page: Page, track: 'Behavioral' | 'Technical communication') {
  await page.goto('/');
  await page.getByRole('link', { name: 'Start mock interview' }).click();
  await page.getByRole('radio', { name: track }).check();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Begin interview' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Question 1 of 3' })).toBeFocused();
}

async function review(page: Page, firstAnswer: string) {
  const answer = page.getByRole('textbox');
  await answer.fill(firstAnswer);
  await page.getByRole('button', { name: 'Next question' }).press('Enter');
  await answer.fill('Synthetic answer two.');
  await page.getByRole('button', { name: 'Next question' }).press('Enter');
  await expect(page.getByRole('button', { name: 'Review answers' })).toBeDisabled();
  await answer.fill('Synthetic answer three.');
  await page.getByRole('button', { name: 'Review answers' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Review your answers' })).toBeFocused();
}

test('completes a mobile behavioral self-review and clears drafts on end', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  let debriefs = 0;
  page.on('websocket', (socket) =>
    socket.on('framesent', (frame) => {
      if (String(frame.payload).includes('"type":"practice.debrief"')) debriefs++;
    }),
  );
  await begin(page, 'Behavioral');
  await review(page, 'Synthetic original answer.');
  await page.getByRole('button', { name: 'Edit answer 1' }).press('Enter');
  await expect(page.getByRole('textbox')).toHaveValue('Synthetic original answer.');
  await page.getByRole('textbox').fill('Synthetic edited answer.');
  await page.getByRole('button', { name: 'Review answers' }).press('Enter');
  await expect(page.getByText('Synthetic edited answer.')).toBeVisible();
  await page
    .getByRole('group', { name: 'Self-review checklist' })
    .getByRole('checkbox')
    .first()
    .check();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(360);
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'End interview' }).press('Enter');
  await expect(page.getByText('Session ended. Temporary content cleared.')).toBeVisible();
  await expect(page.getByText('Synthetic edited answer.')).toHaveCount(0);
  expect(debriefs).toBe(0);
});

test('streams technical feedback and restores it after explicit reconnect', async ({ page }) => {
  await page.addInitScript(() => {
    const NativeSocket = window.WebSocket;
    window.WebSocket = class extends NativeSocket {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        if (new URL(url, location.href).pathname === '/ws')
          (window as Window & { testPracticeSocket?: WebSocket }).testPracticeSocket = this;
      }
    };
  });
  await begin(page, 'Technical communication');
  await review(page, 'Synthetic technical answer.');
  await page.getByRole('button', { name: 'Generate feedback' }).press('Enter');
  const announcement = page.locator('[aria-live="polite"][aria-atomic="true"]');
  await expect(announcement).toHaveText('Interview feedback is ready.');
  await expect(page.getByLabel('Interview feedback')).toHaveText('Synthetic practice feedback.');
  await page.evaluate(() =>
    (window as Window & { testPracticeSocket?: WebSocket }).testPracticeSocket?.close(),
  );
  await expect(page.getByRole('button', { name: 'Reconnect' })).toBeVisible();
  await expect(page.getByLabel('Interview feedback')).toHaveCount(0);
  await page.getByRole('button', { name: 'Reconnect' }).press('Enter');
  await expect(page.getByLabel('Interview feedback')).toHaveText('Synthetic practice feedback.');
  await expect(page.getByText('Synthetic technical answer.')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Begin interview' })).toBeVisible();
  await expect(page.getByText('Synthetic technical answer.')).toHaveCount(0);
  await expect(page.getByLabel('Interview feedback')).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
});

test('announces provider failure, then supports explicit retry and cancellation', async ({
  page,
}) => {
  await begin(page, 'Behavioral');
  await review(page, 'Synthetic provider failure');
  await page.getByRole('button', { name: 'Generate feedback' }).click();
  const announcement = page.locator('[aria-live="polite"][aria-atomic="true"]');
  await expect(announcement).toHaveText(
    'Could not generate interview feedback. You can try again.',
  );
  await expect(page.getByText('Too many requests. Try again later.')).toBeVisible();
  await page.getByRole('button', { name: 'Edit answer 1' }).click();
  await page.getByRole('textbox').fill('Cancel this synthetic practice request');
  await page.getByRole('button', { name: 'Review answers' }).click();
  await page.getByRole('button', { name: 'Retry feedback' }).click();
  await expect(announcement).toHaveText('Generating interview feedback.');
  await page.getByRole('button', { name: 'Cancel feedback' }).click();
  await expect(announcement).toHaveText('Interview feedback cancelled.');
  await expect(page.getByRole('button', { name: 'Retry feedback' })).toBeEnabled();
});
