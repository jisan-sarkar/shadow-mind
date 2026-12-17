/// <reference lib="dom" />

import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';

export type AnswerNode =
  string | { tag: string; children: AnswerNode[]; href?: string; className?: string };

type MarkdownNode = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: MarkdownNode[];
};

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkRehype).freeze();
const tags = new Set([
  'a',
  'p',
  'strong',
  'em',
  'del',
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
]);

export function safeAnswerLink(value: unknown): string | undefined {
  if (typeof value !== 'string') return;
  try {
    const url = new URL(value);
    if ((url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password)
      return url.href;
  } catch {
    return;
  }
}

// Token colors are presentation only. The complete original code remains selectable.
export function highlightCode(code: string, language: string): AnswerNode[] {
  if (
    !/^(?:js|jsx|ts|tsx|javascript|typescript|json|py|python|sql|sh|bash|css|c|cpp|java|go|rust|rs)$/i.test(
      language,
    )
  )
    return [code];
  const tokens =
    /(?:\/\/|#|--)[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b(?:const|let|var|function|return|class|import|export|from|async|await|if|else|for|while|try|catch|def|in|yield|fn|struct|pub|enum|package|func|SELECT|FROM|WHERE|JOIN|INSERT|UPDATE|CREATE|null|true|false|None|True|False)\b|\b\d+(?:\.\d+)?\b/g;
  const nodes: AnswerNode[] = [];
  let offset = 0;
  for (const match of code.matchAll(tokens)) {
    const token = match[0];
    const start = match.index;
    if (start > offset) nodes.push(code.slice(offset, start));
    const kind = /^(?:\/\/|#|--)/.test(token)
      ? 'comment'
      : /^["'`]/.test(token)
        ? 'string'
        : /^\d/.test(token)
          ? 'number'
          : 'keyword';
    nodes.push({ tag: 'span', className: `code-${kind}`, children: [token] });
    offset = start + token.length;
  }
  if (offset < code.length) nodes.push(code.slice(offset));
  return nodes;
}

function safeNodes(nodes: MarkdownNode[]): AnswerNode[] {
  return nodes.flatMap((node): AnswerNode[] => {
    if (node.type === 'text') return [node.value ?? ''];
    if (node.type !== 'element' || !node.tagName || !tags.has(node.tagName)) return [];
    const children = safeNodes(node.children ?? []);
    const tag = /^h[12]$/.test(node.tagName) ? 'h3' : node.tagName;
    if (tag === 'a') {
      const href = safeAnswerLink(node.properties?.href);
      return href ? [{ tag, children, href }] : children;
    }
    if (tag === 'code') {
      const classes = node.properties?.className;
      const language =
        Array.isArray(classes) && typeof classes[0] === 'string'
          ? classes[0].match(/^language-([\w-]+)$/)?.[1]
          : undefined;
      if (language && children.every((child) => typeof child === 'string'))
        return [{ tag, children: highlightCode(children.join(''), language) }];
    }
    return [{ tag, children }];
  });
}

export function answerMarkdown(text: string): AnswerNode[] {
  const parsed = parser.runSync(parser.parse(text));
  return safeNodes(parsed.children as MarkdownNode[]);
}
