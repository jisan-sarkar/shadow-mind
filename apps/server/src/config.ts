import { z } from 'zod';

const env = z.object({
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
}).parse(process.env);

export const config = { host: env.HOST, port: env.PORT };
