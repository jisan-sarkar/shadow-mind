import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import AnswerContent from '../src/components/AnswerContent';

it('renders reading and coding elements while blocking active Markdown and HTML', () => {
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
    'const sample = 42;',
    'Link label',
  ])
    expect(html).toContain(fragment);
  expect(html).not.toMatch(/<a\b|<img\b|href=|src=|example\.invalid/);
});
