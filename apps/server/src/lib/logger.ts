import type { ServerConfig } from '../config.js';

// Defense in depth: call sites must still log only allowlisted metadata.
export function createLoggerOptions(level: ServerConfig['logLevel']) {
  return {
    level,
    redact: {
      paths: [
        'authorization',
        'cookie',
        'token',
        'pairingCode',
        'apiKey',
        'body',
        'headers',
        'payload',
        'data',
        'transcript',
        'answer',
        '*.authorization',
        '*.cookie',
        '*.token',
        '*.pairingCode',
        '*.apiKey',
        '*.body',
        '*.headers',
        '*.payload',
        '*.data',
        '*.transcript',
        '*.answer',
      ],
      remove: true,
    },
    // Avoid default serialization of URLs, headers, error messages and stacks.
    serializers: {
      req: () => ({}),
      res: () => ({}),
      err: () => ({ type: 'Error', message: 'Redacted', stack: '' }),
    },
  };
}
