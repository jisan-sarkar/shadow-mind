import { parentPort } from 'node:worker_threads';
import { SaxesParser } from 'saxes';
import { fromBufferPromise } from 'yauzl';
import { getDocumentProxy } from 'unpdf';

async function pdf(bytes: Uint8Array, maxText: number): Promise<string> {
  const document = await getDocumentProxy(bytes, {
    stopAtErrors: true,
    useSystemFonts: false,
    isOffscreenCanvasSupported: false,
    isImageDecoderSupported: false,
    maxImageSize: 1,
  });
  try {
    if (document.numPages > 20) throw new Error('limit');
    let text = '';
    for (let number = 1; number <= document.numPages; number++) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if ('str' in item) text += item.str + (item.hasEOL ? '\n' : ' ');
        if (text.length > maxText) throw new Error('limit');
      }
      if (number < document.numPages) text += '\f';
      page.cleanup();
    }
    return text;
  } finally {
    await document.cleanup();
  }
}

async function docx(bytes: Uint8Array, maxText: number): Promise<string> {
  const zip = await fromBufferPromise(Buffer.from(bytes), { validateEntrySizes: true });
  try {
    if (zip.entryCount > 100) throw new Error('limit');
    let text: string | undefined;
    let contentTypes = false;
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName === '[Content_Types].xml') contentTypes = true;
      if (entry.fileName !== 'word/document.xml') continue;
      if (text !== undefined || entry.uncompressedSize > 192 * 1024) throw new Error('limit');
      const stream = await zip.openReadStreamPromise(entry);
      const parser = new SaxesParser({ xmlns: true });
      const decoder = new TextDecoder('utf-8', { fatal: true });
      const word = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      let inText = false;
      let contents = '';
      const append = (value: string) => {
        contents += value;
        if (contents.length > maxText) throw new Error('limit');
      };
      parser.on('doctype', () => {
        throw new Error('doctype');
      });
      parser.on('opentag', (tag) => {
        inText = tag.uri === word && tag.local === 't';
        if (tag.uri === word && tag.local === 'tab') append('\t');
        if (tag.uri === word && tag.local === 'br') append('\n');
      });
      parser.on('text', (value) => {
        if (inText) append(value);
      });
      parser.on('closetag', (tag) => {
        inText = false;
        if (tag.uri === word && tag.local === 'p') append('\n');
      });
      for await (const part of stream)
        parser.write(decoder.decode(part as Buffer, { stream: true }));
      parser.write(decoder.decode()).close();
      text = contents;
    }
    if (!contentTypes || !text?.trim()) throw new Error('invalid');
    return text;
  } finally {
    zip.close();
  }
}

parentPort?.once(
  'message',
  async ({
    kind,
    bytes,
    maxText,
  }: {
    kind: 'pdf' | 'docx';
    bytes: Uint8Array;
    maxText: number;
  }) => {
    try {
      const text = await (kind === 'pdf' ? pdf(bytes, maxText) : docx(bytes, maxText));
      parentPort?.postMessage(text);
    } catch {
      parentPort?.postMessage(null);
    }
  },
);
