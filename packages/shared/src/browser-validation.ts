import { z } from 'zod';

// Run before creating schemas so Zod never probes eval in a browser or extension.
z.config({ jitless: true });
