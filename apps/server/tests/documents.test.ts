import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { extractDocument } from '../src/inputs/documents.js';

const read = (name: string, bytes: string | Buffer) =>
  extractDocument(
    { name, data: Buffer.from(bytes).toString('base64') },
    new AbortController().signal,
  );

function zip(files: Record<string, string>): Buffer {
  const sections: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const [filename, value] of Object.entries(files)) {
    const name = Buffer.from(filename);
    const file = Buffer.from(value);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc32(file), 14);
    local.writeUInt32LE(file.length, 18);
    local.writeUInt32LE(file.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    local.copy(central, 6, 4, 30);
    central.writeUInt32LE(offset, 42);
    sections.push(local, name, file);
    directory.push(central, name);
    offset += local.length + name.length + file.length;
  }
  const records = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(records.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...sections, records, end]);
}

function pdf(): Buffer {
  const stream = 'BT /F1 14 Tf 20 50 Td (Synthetic PDF paragraph) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 120] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let file = '%PDF-1.4\n';
  const offsets = [];
  for (const [index, body] of objects.entries()) {
    offsets.push(file.length);
    file += `${index + 1} 0 obj\n${body}\nendobj\n`;
  }
  const xref = file.length;
  file += `xref\n0 6\n0000000000 65535 f \n${offsets
    .map((position) => String(position).padStart(10, '0') + ' 00000 n \n')
    .join('')}`;
  return Buffer.from(file + `trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${xref}\n%%EOF\n`);
}

describe('temporary Ask AI document extraction', () => {
  it('preserves code formatting and rejects invalid binary and oversized extraction', async () => {
    await expect(read('example.ts', 'function a() {\n   return 1;\n}')).resolves.toMatchObject({
      text: 'function a() {\n   return 1;\n}',
    });
    await expect(read('binary.txt', Buffer.from([0, 0xff, 0xc0]))).rejects.toMatchObject({
      code: 'ATTACHMENT_INVALID',
    });
    await expect(read('long.md', 'x'.repeat(14_001))).rejects.toMatchObject({
      code: 'ATTACHMENT_INVALID',
    });
  });

  it('does not extract text after cancellation', async () => {
    await expect(
      extractDocument(
        { name: 'note.txt', data: Buffer.from('Synthetic note').toString('base64') },
        AbortSignal.abort(),
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('extracts PDF and DOCX text without rendering either file', async () => {
    await expect(read('notes.pdf', pdf())).resolves.toMatchObject({
      text: expect.stringContaining('Synthetic PDF paragraph'),
    });
    await expect(
      read(
        'notes.docx',
        zip({
          '[Content_Types].xml': '<Types />',
          'word/document.xml':
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Sample &amp; note</w:t></w:r></w:p></w:body></w:document>',
        }),
      ),
    ).resolves.toMatchObject({ text: 'Sample & note\n' });
  });

  it('rejects invalid structured documents and XML doctypes', async () => {
    await expect(read('bad.pdf', '%PDF-bogus')).rejects.toMatchObject({
      code: 'ATTACHMENT_INVALID',
    });
    await expect(
      read(
        'bad.docx',
        zip({
          '[Content_Types].xml': '<Types />',
          'word/document.xml': '<!DOCTYPE a [<!ENTITY x "bad">]><a>&x;</a>',
        }),
      ),
    ).rejects.toMatchObject({ code: 'ATTACHMENT_INVALID' });
  });
});
