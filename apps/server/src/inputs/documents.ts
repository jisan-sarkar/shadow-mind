import { Worker } from 'node:worker_threads';
import { maxDocumentBytes, maxDocumentText } from '@shadow-mind/shared';
import type { AskDocument } from '@shadow-mind/shared';
import { AppError } from '../lib/errors.js';

const plain =
  /\.(?:txt|md|markdown|json|csv|tsv|js|jsx|mjs|cjs|ts|tsx|py|rs|go|java|kt|cs|cpp|cc|c|h|hpp|rb|php|swift|sql|sh|html|css|scss|xml|yaml|yml|toml)$/iu;

export function supportsDocument(name: string): boolean {
  return plain.test(name) || /\.(?:pdf|docx)$/iu.test(name);
}

export class EmptyDocument extends AppError {
  constructor() {
    super('ATTACHMENT_INVALID');
  }
}

async function structuredDocument(
  bytes: Uint8Array,
  kind: 'docx' | 'pdf',
  signal: AbortSignal,
  maxText: number,
) {
  const entry = import.meta.url.endsWith('.ts') ? './document-worker.ts' : './document-worker.js';
  const worker = new Worker(new URL(entry, import.meta.url), {
    execArgv: [],
    stdout: true,
    stderr: true,
    resourceLimits: { maxOldGenerationSizeMb: 48, maxYoungGenerationSizeMb: 12, stackSizeMb: 2 },
  });
  worker.stdout.resume();
  worker.stderr.resume();
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(3500)]);
  try {
    deadline.throwIfAborted();
    return await new Promise<unknown>((resolve, reject) => {
      const failed = () => reject(new AppError('ATTACHMENT_INVALID'));
      deadline.addEventListener('abort', failed, { once: true });
      worker.once('message', resolve);
      worker.once('error', failed);
      worker.once('exit', () => {
        deadline.removeEventListener('abort', failed);
        failed();
      });
      worker.postMessage({ kind, bytes, maxText });
    });
  } finally {
    await worker.terminate();
  }
}

export async function extractDocument(
  document: AskDocument,
  signal: AbortSignal,
  limits = { bytes: maxDocumentBytes, text: maxDocumentText, keepPages: false },
) {
  signal.throwIfAborted();
  const bytes = Buffer.from(document.data, 'base64');
  try {
    if (!bytes.length || bytes.length > limits.bytes) throw new AppError('PAYLOAD_TOO_LARGE');
    const extension = document.name.toLowerCase().split('.').at(-1);
    const text = plain.test(document.name)
      ? new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      : extension === 'pdf' && bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))
        ? await structuredDocument(bytes, 'pdf', signal, limits.text)
        : extension === 'docx' && bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50
          ? await structuredDocument(bytes, 'docx', signal, limits.text)
          : null;
    signal.throwIfAborted();
    if (typeof text === 'string' && !text.trim()) throw new EmptyDocument();
    if (
      typeof text !== 'string' ||
      text.length > limits.text ||
      [...text].some((char) => {
        const code = char.charCodeAt(0);
        return (
          (code < 32 && ![9, 10, 13, ...(extension === 'pdf' ? [12] : [])].includes(code)) ||
          code === 127
        );
      })
    )
      throw new AppError('ATTACHMENT_INVALID');
    return { name: document.name, text: limits.keepPages ? text : text.replaceAll('\f', '\n') };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError('ATTACHMENT_INVALID');
  } finally {
    bytes.fill(0);
  }
}
