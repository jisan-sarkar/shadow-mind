import { setTimeout as delay } from 'node:timers/promises';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { AppError } from '../src/lib/errors.js';
import { registerShutdown } from '../src/lib/shutdown.js';
import type { LanguageProvider } from '../src/providers/types.js';

// Synthetic test process, never loads .env or constructs a real provider.
const language: LanguageProvider = {
  async *stream(input, signal) {
    signal.throwIfAborted();
    if (input.text.includes('Synthetic clipboard fixture')) {
      yield '```js\nconst fixture = 1;\n```';
      return;
    }
    if (input.text.includes('Synthetic provider failure')) throw new AppError('RATE_LIMITED');
    yield 'Synthetic ';
    await delay(input.text.includes('Cancel this synthetic') ? 30_000 : 100, undefined, { signal });
    yield 'practice feedback.';
  },
};
const config = loadConfig({
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  WS_ALLOWED_ORIGINS: 'http://127.0.0.1:5173',
});
const app = buildApp(config, { language, speech: null, media: true, vision: false });
await app.listen({ host: '127.0.0.1', port: 3000 });
registerShutdown(app, 5000);
