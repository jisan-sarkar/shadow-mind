import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import AnswerContent from '../src/components/AnswerContent';
import { ErrorBoundary } from '../src/components/ErrorBoundary';

it('renders reading and coding elements with safe links and blocks raw HTML', () => {
  const text = [
    '### Heading',
    '',
    '**Safe emphasis** and `inline`',
    '',
    '- One',
    '- Two',
    '',
    '| Label | Value |',
    '| --- | --- |',
    '| Name | Test |',
    '',
    '```js',
    'const sample = 42;',
    '```',
    '',
    '[Link label](https://example.invalid/link)',
    '',
    '[Unsafe](javascript:alert%281%29)',
    '',
    '![Image](https://example.invalid/image)',
    '',
    '<img src="https://example.invalid/html" />',
  ].join('\n');
  const html = renderToStaticMarkup(<AnswerContent text={text} />);
  for (const fragment of [
    '<h3>Heading</h3>',
    '<strong>Safe emphasis</strong>',
    '<code>inline</code>',
    '<li>One</li>',
    '<table>',
    '<td>Test</td>',
    '<span class="code-keyword">const</span> sample = <span class="code-number">42</span>;',
    'href="https://example.invalid/link"',
    'rel="noopener noreferrer"',
  ])
    expect(html).toContain(fragment);
  expect(html).not.toMatch(
    /<img\b|<script\b|javascript:|example\.invalid\/image|example\.invalid\/html/,
  );
});

it('moves focus to recovery and leaves a link back to pairing after a render failure', () => {
  function Broken(): never {
    throw new Error('Synthetic render failure');
  }
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container, { onCaughtError: () => {} });
  try {
    act(() =>
      root.render(
        <ErrorBoundary>
          <Broken />
        </ErrorBoundary>,
      ),
    );
    expect(document.activeElement).toBe(container.querySelector('main'));
    expect(container.querySelector('a')?.getAttribute('href')).toBe('/');
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
