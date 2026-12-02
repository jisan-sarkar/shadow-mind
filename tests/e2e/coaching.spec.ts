import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

async function start(page: Page, track: string) {
  await page.goto('/practice');
  await page.getByRole('link', { name: 'Coached interview' }).click();
  await page.getByRole('radio', { name: track }).check();
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Begin interview' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Question 1 of 3' })).toBeFocused();
}

async function answer(page: Page, text: string) {
  const heading = page.locator('#coach-step');
  const previous = (await heading.textContent()) ?? '';
  await page.getByRole('textbox').fill(text);
  await page.getByRole('button', { name: 'Submit answer' }).press('Enter');
  await expect(heading).not.toHaveText(previous);
}

test('completes a keyboard-friendly self-scored round and controls browser progress', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await start(page, 'Behavioral');
  await answer(page, 'I owned the fictional packing checklist.');
  await page.getByRole('button', { name: 'Action and reasoning' }).press('Enter');
  await expect(page.getByRole('heading', { name: 'Follow-up question' })).toBeFocused();
  await answer(page, 'I chose a paper checklist to keep it visible.');
  await answer(page, 'I discussed the timetable with a fictional partner.');
  await page.getByRole('button', { name: 'Outcome and learning' }).press('Enter');
  await answer(page, 'We finished the fictional shipment on time.');
  await answer(page, 'I changed how I ordered the work.');
  await expect(page.getByRole('heading', { name: 'Review your responses' })).toBeFocused();
  await page.getByLabel('Context and ownership').selectOption('2');
  await page.getByLabel('Action and reasoning').selectOption('1');
  await page.getByLabel('Outcome and learning').selectOption('2');
  await page.getByRole('button', { name: 'Save self-assessment to this interview' }).press('Enter');
  await expect(
    page.getByRole('heading', { name: /Targeted retry · Action and reasoning/ }),
  ).toBeVisible();
  await page.getByRole('textbox').fill('I weighed the cost of two approaches.');
  await page.getByLabel('Score your retry').selectOption('3');
  await page.getByRole('button', { name: 'Complete retry' }).press('Enter');
  await expect(page.getByText(/Original score.*1\/3.*Retry score.*3\/3/)).toBeVisible();

  await page.getByRole('link', { name: 'View practice progress' }).click();
  await expect(page.getByText('No saved attempts.')).toBeVisible();
  await page.goBack();
  await page.getByRole('button', { name: 'Save progress' }).click();
  await expect(page.getByText('Progress saved in this browser.')).toBeVisible();
  await page.getByRole('button', { name: 'Save progress' }).click();
  await expect(page.getByText('Progress saved in this browser.')).toBeVisible();
  await page.getByRole('link', { name: 'View practice progress' }).click();
  await page.reload();
  await expect(page.getByText('1 saved attempt · 1 completed retry')).toBeVisible();
  await expect(page.getByText('I weighed the cost of two approaches.')).toHaveCount(0);
  const persisted = await page.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const open = indexedDB.open('shadow-mind-practice-progress', 1);
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const database = open.result;
          const tx = database.transaction('attempts');
          const rows = tx.objectStore('attempts').getAll();
          tx.oncomplete = () => {
            database.close();
            resolve(JSON.stringify(rows.result));
          };
          tx.onabort = () => reject(tx.error);
        };
      }),
  );
  expect(persisted).not.toContain('fictional');
  expect(persisted).not.toContain('evidence');
  await page.getByRole('button', { name: /Delete attempt from/ }).click();
  await expect(page.getByText('No saved attempts.')).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(360);
});

test('selects an AI follow-up, recovers from cancellation and reports verified retry evidence', async ({
  page,
}) => {
  await start(page, 'Technical communication');
  await answer(page, 'Cancel this coaching request with this synthetic example.');
  await page.getByRole('button', { name: 'Choose with AI' }).click();
  await expect(page.getByText('AI is working.')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel AI request' }).click();
  await expect(page.getByText('AI request cancelled.')).toBeVisible();
  await page.getByRole('button', { name: 'Verification and outcome' }).click();
  await answer(page, 'We verified the fictional outcome.');
  await answer(page, 'I chose a fictional option that addressed the main constraint.');
  await page.getByRole('button', { name: 'Choose with AI' }).click();
  await expect(page.getByLabel(/What signal showed/)).toBeVisible();
  await answer(page, 'The fictional error count went down.');
  await answer(page, 'I reran the fictional check after making the change.');
  await page.getByRole('button', { name: 'Score with AI' }).click();
  await expect(page.getByRole('heading', { name: 'Interview scorecard' })).toBeVisible();
  await expect(page.locator('q').first()).toHaveText(
    'Cancel this coaching request with this synthetic example.',
  );
  await page
    .getByRole('textbox')
    .fill('A clearer fictional description of the problem and stakes.');
  await page.getByRole('button', { name: 'Score retry with AI' }).click();
  await expect(page.getByText(/Original score.*0\/3.*Retry score.*2\/3/)).toBeVisible();
  await expect(page.locator('blockquote q')).toHaveText(
    'A clearer fictional description of the problem and stakes.',
  );
  await page.evaluate(() => {
    Object.defineProperty(indexedDB, 'open', {
      value: () => {
        throw new Error('Synthetic storage failure');
      },
    });
  });
  await page.getByRole('button', { name: 'Save progress' }).click();
  await expect(
    page.getByText('Progress was not saved. Your debrief is still available.'),
  ).toBeVisible();
  await expect(page.locator('blockquote q')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Begin interview' })).toBeVisible();
  await expect(page.locator('blockquote q')).toHaveCount(0);
});

test('prunes expired and excess attempts and keeps scoring sources separate', async ({ page }) => {
  await page.goto('/practice/progress');
  await expect(page.getByText('No saved attempts.')).toBeVisible();
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.open('shadow-mind-practice-progress', 1);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const database = request.result;
          const tx = database.transaction('attempts', 'readwrite');
          const store = tx.objectStore('attempts');
          const now = Date.now();
          for (let index = 0; index < 102; index++) {
            store.put({
              id: crypto.randomUUID(),
              date: index === 101 ? now - 91 * 24 * 60 * 60 * 1000 : now - index * 1000,
              track: 'behavioral',
              rubricVersion: 1,
              source: index === 1 ? 'ai' : 'self',
              scores: index === 0 ? [3, 3, 3] : index === 1 ? [0, 0, 0] : [2, 2, 2],
              retryScore: null,
            });
          }
          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onabort = () => reject(tx.error);
        };
      }),
  );
  await page.reload();
  await expect(page.getByText('99 saved attempts · 0 completed retries')).toBeVisible();
  await expect(page.getByText('(+1 since previous attempt)')).toHaveCount(3);
  await page.getByLabel('Compare attempts').selectOption('behavioral/ai/1');
  await expect(page.getByText('1 saved attempt · 0 completed retries')).toBeVisible();
  await expect(page.getByText(/since previous attempt/)).toHaveCount(0);
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Clear all progress' }).click();
  await expect(page.getByText('No saved attempts.')).toBeVisible();
});
