import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  aiEndpointSchema,
  aiModelSchema,
  aiProviderSchema,
  speechProviderSchema,
} from '@shadow-mind/shared';
import { z } from 'zod';

const secretsSchema = z.strictObject({
  revision: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  primary: aiProviderSchema.optional(),
  speech: speechProviderSchema.nullable().optional(),
  model: aiModelSchema.optional(),
  endpoint: aiEndpointSchema.optional(),
  custom: z
    .strictObject({ endpoint: aiEndpointSchema, key: z.string().min(1).max(4096) })
    .optional(),
  credentials: z.partialRecord(aiProviderSchema, z.string().min(1).max(4096).nullable()),
  purged: z.literal(true).optional(),
});
export type Secrets = z.infer<typeof secretsSchema>;
const format = Buffer.from('SM-AI-1\n');
const maxBytes = 48 * 1024;

function verifyDirectory(filename: string, create: boolean) {
  const directory = dirname(resolve(filename));
  if (create) mkdirSync(directory, { mode: 0o700, recursive: true });
  const info = lstatSync(directory);
  if (
    !info.isDirectory() ||
    realpathSync(directory) !== directory ||
    (info.mode & 0o077) !== 0 ||
    info.uid !== process.getuid?.()
  )
    throw new Error('AI secret storage requires a private directory owned by the server user');
  return directory;
}

export class SecretStore {
  readonly #filename: string;
  readonly #key: Buffer;

  constructor(filename: string, key: string) {
    this.#filename = resolve(filename);
    this.#key = Buffer.from(key, 'base64url');
    if (this.#key.length !== 32) throw new Error('Invalid AI storage key');
  }

  load(): Secrets {
    verifyDirectory(this.#filename, true);
    let info;
    try {
      info = lstatSync(this.#filename);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { revision: 0, credentials: {} };
      throw error;
    }
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o077) !== 0 ||
      info.size > maxBytes
    )
      throw new Error('Invalid AI secret file permissions or size');
    const fd = openSync(this.#filename, constants.O_RDONLY | constants.O_NOFOLLOW);
    let data: Buffer;
    try {
      const opened = fstatSync(fd);
      if (opened.ino !== info.ino || opened.dev !== info.dev || opened.size > maxBytes)
        throw new Error('AI secret file changed during read');
      data = readFileSync(fd);
    } finally {
      closeSync(fd);
    }
    if (
      data.length < format.length + 28 ||
      data.length > maxBytes ||
      !data.subarray(0, format.length).equals(format)
    )
      throw new Error('Invalid AI secret file format');
    const noncePosition = format.length;
    const tagPosition = noncePosition + 12;
    const contentPosition = tagPosition + 16;
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.#key,
      data.subarray(noncePosition, tagPosition),
    );
    decipher.setAAD(format);
    decipher.setAuthTag(data.subarray(tagPosition, contentPosition));
    const clear = Buffer.concat([
      decipher.update(data.subarray(contentPosition)),
      decipher.final(),
    ]);
    try {
      return secretsSchema.parse(JSON.parse(clear.toString('utf8')));
    } finally {
      clear.fill(0);
    }
  }

  save(value: Secrets): void {
    const directory = verifyDirectory(this.#filename, true);
    const temporary = join(
      directory,
      `${basename(this.#filename)}.pending-${randomBytes(12).toString('hex')}`,
    );
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, nonce);
    cipher.setAAD(format);
    const payload = Buffer.concat([
      cipher.update(JSON.stringify(secretsSchema.parse(value)), 'utf8'),
      cipher.final(),
    ]);
    const data = Buffer.concat([format, nonce, cipher.getAuthTag(), payload]);
    if (data.length > maxBytes) throw new Error('AI secret file exceeds its limit');
    const fd = openSync(temporary, 'wx', 0o600);
    try {
      try {
        writeFileSync(fd, data);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(temporary, this.#filename);
      // The rename has committed. A directory fsync failure must not restore stale in-memory state.
      try {
        const dir = openSync(directory, 'r');
        try {
          fsyncSync(dir);
        } finally {
          closeSync(dir);
        }
      } catch {
        /* The renamed file remains the current store. */
      }
    } finally {
      if (existsSync(temporary)) unlinkSync(temporary);
    }
  }
}

export function purgeSecretFiles(filename: string): void {
  const path = resolve(filename);
  if (!existsSync(dirname(path))) return;
  const directory = verifyDirectory(path, false);
  const name = basename(path);
  for (const entry of readdirSync(directory)) {
    if (
      entry !== name &&
      !(entry.startsWith(name + '.pending-') && /^[a-f0-9]{24}$/.test(entry.slice(name.length + 9)))
    )
      continue;
    const target = join(directory, entry);
    const info = lstatSync(target);
    if (!info.isFile() || info.uid !== process.getuid?.() || (info.mode & 0o077) !== 0)
      throw new Error('Unexpected AI secret file');
    const descriptor = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const header = Buffer.alloc(format.length);
      if (readSync(descriptor, header) !== header.length || !header.equals(format))
        throw new Error('Refusing to remove a file outside the AI store format');
    } finally {
      closeSync(descriptor);
    }
    unlinkSync(target);
  }
  const fd = openSync(directory, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
