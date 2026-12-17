import { expect, it } from 'vitest';
import { answerMarkdown, safeAnswerLink } from '../src/answer-markdown.js';
import { defaultAppearance, readAppearance } from '../src/appearance.js';

it('upgrades a saved theme and validates appearance preferences independently', () => {
  expect(readAppearance('dark')).toEqual({ ...defaultAppearance, theme: 'dark' });
  expect(readAppearance({ theme: 'unsafe', answerSize: 'large', overlaySize: -10 })).toEqual({
    ...defaultAppearance,
    answerSize: 'large',
  });
  expect(readAppearance(null)).toEqual(defaultAppearance);
  expect(readAppearance({ overlayOpacity: 75 }).overlayOpacity).toBe(75);
  expect(readAppearance({ overlayOpacity: 100 }).overlayOpacity).toBe(100);
  expect(readAppearance({ overlayOpacity: 20 }).overlayOpacity).toBe(85);
  expect(readAppearance({ overlayOpacity: '90' }).overlayOpacity).toBe(85);
});

it('builds safe Markdown for complete and streaming answers', () => {
  const nodes = answerMarkdown(
    [
      '## Question',
      '',
      'A **bold** result with [a link](https://example.test) and [unsafe](javascript:alert%281%29).',
      '',
      '<script>alert(1)</script>',
      '',
      '| One | Two |',
      '| --- | --- |',
      '| A | B |',
      '',
      '```ts',
      'const result = 42;',
    ].join('\n'),
  );
  const rendered = JSON.stringify(nodes);
  expect(rendered).toContain('"tag":"h3"');
  expect(rendered).toContain('"tag":"strong"');
  expect(rendered).toContain('"tag":"table"');
  expect(rendered).toContain('"tag":"pre"');
  expect(rendered).toContain('"className":"code-keyword"');
  expect(rendered).toContain('"href":"https://example.test/"');
  expect(rendered).not.toMatch(/javascript:|alert\(1\)|"tag":"script"/);
  expect(safeAnswerLink('https://secret@example.test/')).toBeUndefined();
});
