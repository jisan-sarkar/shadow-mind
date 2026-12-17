import { isAbsolute } from 'node:path';
import { purgeSecretFiles } from './secret-store.js';

const filename = process.env.AI_SETTINGS_PATH;
if (
  !filename ||
  !isAbsolute(filename) ||
  process.argv.length !== 3 ||
  process.argv[2] !== '--confirm'
) {
  console.error('Stop the backend, set AI_SETTINGS_PATH, and run purge-ai-credentials --confirm.');
  process.exitCode = 1;
} else {
  try {
    purgeSecretFiles(filename);
    console.log('Saved AI credentials and settings were removed.');
  } catch {
    console.error('Credential cleanup failed. Check the configured store and its permissions.');
    process.exitCode = 1;
  }
}
