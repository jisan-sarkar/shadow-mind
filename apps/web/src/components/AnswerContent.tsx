import { useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

function CodeBlock({ text }: { text: string }) {
  const [notice, setNotice] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setNotice('Code copied.');
    } catch {
      setNotice('Select the code to copy it.');
    }
  }
  return (
    <div className="code-block">
      <button type="button" onClick={() => void copy()}>
        Copy code
      </button>
      <span role="status">{notice}</span>
      <pre tabIndex={0}>
        <code>{text}</code>
      </pre>
    </div>
  );
}

export default function AnswerContent({ text }: { text: string }) {
  return (
    <div className="markdown">
      <Markdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        allowedElements={[
          'p',
          'strong',
          'em',
          'ul',
          'ol',
          'li',
          'blockquote',
          'pre',
          'code',
          'h1',
          'h2',
          'h3',
          'h4',
          'h5',
          'h6',
          'hr',
          'br',
          'table',
          'thead',
          'tbody',
          'tr',
          'th',
          'td',
        ]}
        unwrapDisallowed
        components={{
          h1: ({ children }) => <h3>{children}</h3>,
          h2: ({ children }) => <h3>{children}</h3>,
          h5: ({ children }) => <h4>{children}</h4>,
          h6: ({ children }) => <h4>{children}</h4>,
          pre: ({ children }) => <>{children}</>,
          table: ({ children }) => (
            <div className="table-scroll" role="region" aria-label="Answer table" tabIndex={0}>
              <table>{children}</table>
            </div>
          ),
          code: ({ children, className }) =>
            className || String(children).includes('\n') ? (
              <CodeBlock text={String(children).replace(/\n$/, '')} />
            ) : (
              <code>{children}</code>
            ),
        }}
      >
        {text || 'No response was produced.'}
      </Markdown>
    </div>
  );
}
