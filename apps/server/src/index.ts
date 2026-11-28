import { buildApp } from './app.js';
import { config } from './config.js';

const app = buildApp();

try {
  await app.listen(config);
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
}
