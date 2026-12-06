import { LIMITS, maxAttachmentBytes, maxDocumentBytes } from '@shadow-mind/shared';
import type { AskDocument, VisualFrame } from '@shadow-mind/shared';
import { toBase64 } from './voice';

export const documentAccept =
  '.pdf,.docx,.txt,.md,.markdown,.json,.csv,.tsv,.js,.jsx,.mjs,.cjs,.ts,.tsx,.py,.rs,.go,.java,.kt,.cs,.cpp,.cc,.c,.h,.hpp,.rb,.php,.swift,.sql,.sh,.html,.css,.scss,.xml,.yaml,.yml,.toml';
export const imageAccept = '.jpg,.jpeg,.png';
export function isImage(file: File) {
  return /\.(?:jpe?g|png)$/i.test(file.name);
}
export function validateFile(file: File) {
  const extension = file.name.toLowerCase().match(/\.[^.]+$/)?.[0];
  const image = isImage(file);
  if (!extension || !`${documentAccept},${imageAccept}`.split(',').includes(extension))
    throw new Error('Choose a PDF, DOCX, UTF-8 text or code file, or a JPEG/PNG image.');
  if (!file.size || file.size > (image ? 8 * 1024 * 1024 : maxDocumentBytes))
    throw new Error(image ? 'Choose an image under 8 MiB.' : 'Choose a document under 96 KiB.');
  if (file.name.length > 120) throw new Error('Choose a file with a shorter name.');
  if (/[\p{C}/\\]/u.test(file.name))
    throw new Error('Choose a file with a valid filename.');
}

export async function encodeDocument(file: File): Promise<AskDocument> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    return { name: file.name, data: toBase64(bytes) };
  } finally {
    bytes.fill(0);
  }
}

export async function encodeImage(file: File): Promise<VisualFrame> {
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.join(',') === '137,80,78,71,13,10,26,10';
  if (!jpeg && !png) throw new Error('The image is not a valid JPEG or PNG.');
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(
      1,
      LIMITS.maxFrameWidth / image.width,
      LIMITS.maxFrameHeight / image.height,
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(image.width * scale));
    canvas.height = Math.max(1, Math.floor(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image processing is unavailable.');
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.82, 0.64, 0.47]) {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality),
      );
      if (blob && blob.size <= maxAttachmentBytes)
        return { mimeType: 'image/jpeg', data: toBase64(new Uint8Array(await blob.arrayBuffer())) };
    }
    throw new Error('The image is too large after compression.');
  } finally {
    image.close();
  }
}
