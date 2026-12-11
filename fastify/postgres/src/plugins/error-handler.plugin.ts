import { hasZodFastifySchemaValidationErrors } from '@fastify/type-provider-zod';
import type { FastifyError, FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';

const INTERNAL_ERROR_MESSAGE = 'Something went wrong!';

const errorHandlerPlugin: FastifyPluginAsync = async (app) => {
  app.setErrorHandler<FastifyError>((error, request, reply) => {
    // The request did not match a zod schema (body, params, querystring or headers).
    if (hasZodFastifySchemaValidationErrors(error)) {
      const message = error.validation.map((issue) => issue.message).join('; ');

      return reply.code(400).send({ message });
    }

    const statusCode = error.statusCode ?? 500;

    // Our own bug, a database failure or a response that does not match its schema:
    // log the details, hide them from the client.
    if (statusCode >= 500) {
      request.log.error({ err: error }, 'unhandled error');

      return reply.code(500).send({ message: INTERNAL_ERROR_MESSAGE });
    }

    // Deliberate 4xx: TaskNotFoundError, invalid JSON, 413, 415, ...
    return reply.code(statusCode).send({ message: error.message });
  });

  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ message: 'Not found' }));
};

export default fp(errorHandlerPlugin, { name: 'error-handler', fastify: '5.x' });
