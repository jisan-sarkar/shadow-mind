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
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { AppError } from '../lib/errors.js';

const format = Buffer.from('Shadow Mind knowledge 1\n');
const maxBytes = 16 * 1024 * 1024;
const maxLibraries = 64;

export class KnowledgeStorage {
  readonly #root: string;

  constructor(
    directory: string,
    private readonly maxFiles = maxLibraries,
  ) {
    this.#root = resolve(directory);
  }

  #directory(create: boolean) {
    if (create) mkdirSync(this.#root, { recursive: true, mode: 0o700 });
    const info = lstatSync(this.#root);
    if (
      !info.isDirectory() ||
      info.uid !== process.getuid?.() ||
      (info.mode & 0o077) !== 0 ||
      realpathSync(this.#root) !== this.#root
    )
      throw new Error('Knowledge storage requires a private directory owned by the server user');
    return this.#root;
  }

  load(owner: string, key: Buffer): unknown {
    let fd: number;
    try {
      fd = openSync(
        join(this.#directory(false), owner),
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    }
    try {
      const info = fstatSync(fd);
      if (
        !info.isFile() ||
        info.uid !== process.getuid?.() ||
        (info.mode & 0o077) !== 0 ||
        info.size > maxBytes
      )
        throw new Error('Invalid knowledge storage file');
      const data = readFileSync(fd);
      const offset = format.length;
      if (data.length < offset + 28 || !data.subarray(0, offset).equals(format))
        throw new Error('Unsupported knowledge storage version');
      const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(offset, offset + 12));
      cipher.setAAD(format);
      cipher.setAuthTag(data.subarray(offset + 12, offset + 28));
      const plain = Buffer.concat([cipher.update(data.subarray(offset + 28)), cipher.final()]);
      try {
        return JSON.parse(plain.toString('utf8'));
      } finally {
        plain.fill(0);
      }
    } finally {
      closeSync(fd);
    }
  }

  remove(owner: string) {
    if (!existsSync(this.#root)) return;
    const directory = this.#directory(false);
    rmSync(join(directory, owner), { force: true });
    this.#syncDirectory(directory);
  }

  #syncDirectory(directory: string) {
    const fd = openSync(directory, 'r');
    try {
      fsyncSync(fd);
    } catch {
      // The directory entry is already updated.
    } finally {
      closeSync(fd);
    }
  }

  save(owner: string, key: Buffer, data: unknown) {
    const directory = this.#directory(true);
    const path = join(directory, owner);
    if (
      !existsSync(path) &&
      readdirSync(directory).filter((entry) => /^[a-f0-9]{64}$/.test(entry)).length >= this.maxFiles
    )
      throw new AppError('PAYLOAD_TOO_LARGE');
    const temporary = join(directory, `.${owner}-${randomBytes(12).toString('hex')}`);
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(format);
    const payload = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
    const sealed = Buffer.concat([format, iv, cipher.getAuthTag(), payload]);
    if (sealed.length > maxBytes) throw new Error('Knowledge capacity exceeded');
    const fd = openSync(temporary, 'wx', 0o600);
    try {
      try {
        writeFileSync(fd, sealed);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(temporary, path);
      this.#syncDirectory(directory);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
}
