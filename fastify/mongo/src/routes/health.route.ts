import type { FastifyPluginAsyncZod } from '@fastify/type-provider-zod';
import type { FastifyInstance } from 'fastify';
import { HealthResponseSchema } from '../schemas/health.schema.ts';

const healthRoute: FastifyPluginAsyncZod = async (app) => {
  const isDatabaseUp = app.getDecorator<FastifyInstance['isDatabaseUp']>('isDatabaseUp');

  app.get('/health', { schema: { response: { 200: HealthResponseSchema } } }, async () => ({
    status: 'ok' as const,
    db: (await isDatabaseUp()) ? ('up' as const) : ('down' as const),
  }));
};

export default healthRoute;
