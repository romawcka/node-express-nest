import cors from '@fastify/cors';
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from '@fastify/type-provider-zod';
import fastify, { type FastifyServerOptions } from 'fastify';
import drizzlePlugin from './plugins/drizzle.plugin.ts';
import errorHandlerPlugin from './plugins/error-handler.plugin.ts';
import taskRepositoryPlugin from './plugins/task-repository.plugin.ts';
import healthRoute from './routes/health.route.ts';
import taskRoute from './routes/task.route.ts';

interface AppOptions {
  postgresUrl: string;
  logger?: FastifyServerOptions['logger'];
}

export const buildApp = ({ postgresUrl, logger = false }: AppOptions) => {
  const app = fastify({
    logger,
    routerOptions: {
      ignoreTrailingSlash: true,
    },
  }).withTypeProvider<ZodTypeProvider>();

  // zod instead of Ajv: validates request parts and serializes responses.
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // Cross-cutting plugins (wrapped in fastify-plugin, so they apply to the whole app).
  app.register(cors, { methods: ['GET', 'HEAD', 'POST', 'PATCH', 'DELETE'] });
  app.register(errorHandlerPlugin);
  app.register(drizzlePlugin, { url: postgresUrl });
  app.register(taskRepositoryPlugin);

  // Routes (encapsulated plugins).
  app.register(healthRoute);
  app.register(taskRoute, { prefix: '/tasks' });

  return app;
};
