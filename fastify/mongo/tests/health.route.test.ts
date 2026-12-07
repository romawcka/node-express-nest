import { serializerCompiler, validatorCompiler } from '@fastify/type-provider-zod';
import Fastify from 'fastify';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import healthRoute from '../src/routes/health.route.ts';

// The route only needs the isDatabaseUp decorator: a stub replaces the mongoose plugin.
const buildTestApp = (isDatabaseUp: boolean) => {
  const app = Fastify();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorate('isDatabaseUp', async () => isDatabaseUp);
  app.register(healthRoute);

  return app;
};

describe('health route', () => {
  it('GET /health with the database up: 200 { status: ok, db: up }', async (t) => {
    const app = buildTestApp(true);
    t.after(() => app.close());

    const res = await app.inject({ method: 'GET', url: '/health' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { status: 'ok', db: 'up' });
  });

  it('GET /health with the database down: 200 { status: ok, db: down }', async (t) => {
    const app = buildTestApp(false);
    t.after(() => app.close());

    const res = await app.inject({ method: 'GET', url: '/health' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { status: 'ok', db: 'down' });
  });
});
