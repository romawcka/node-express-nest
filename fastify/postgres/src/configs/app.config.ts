import type { FastifyServerOptions } from 'fastify';
import * as z from 'zod';

const DATABASE_URL_DEFAULT = 'postgresql://postgres:postgres@localhost:5432/rest_fastify';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  HOST: z.string().min(1).default('localhost'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3403),
  DATABASE_URL: z.string().min(1).default(DATABASE_URL_DEFAULT),
});

const parsed = EnvSchema.safeParse(process.env);

if (!parsed.success) {
  console.error(`Invalid environment variables:\n${z.prettifyError(parsed.error)}`);
  process.exit(1);
}

const env = parsed.data;

type LoggerOptions = FastifyServerOptions['logger'];

// pino-pretty is a devDependency: human-readable logs locally, JSON lines in production.
const loggerByEnv: Record<typeof env.NODE_ENV, LoggerOptions> = {
  development: {
    level: env.LOG_LEVEL,
    transport: {
      target: 'pino-pretty',
      options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
    },
  },
  production: { level: env.LOG_LEVEL },
  test: false,
};

export const config = {
  host: env.HOST,
  port: env.PORT,
  postgresUrl: env.DATABASE_URL,
  logger: loggerByEnv[env.NODE_ENV],
} as const;
