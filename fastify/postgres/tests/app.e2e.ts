import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { buildApp } from '../src/app.ts';
import { taskTable } from '../src/models/task.model.ts';

// Needs Postgres (pnpm db:up) and a separate, migrated database: never point this at rest_fastify,
// every test empties the tasks table.
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/rest_fastify_test';

const MISSING_ID = '019a0000-0000-7000-8000-000000000000';
const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('app (e2e with Postgres)', () => {
  const app = buildApp({ postgresUrl: DATABASE_URL });

  before(() => app.ready());

  beforeEach(async () => {
    await app.db.delete(taskTable);
  });

  after(() => app.close());

  it('GET /health reports the database', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { status: 'ok', db: 'up' });
  });

  it('GET /health/ works too (ignoreTrailingSlash)', async () => {
    const res = await app.inject({ method: 'GET', url: '/health/' });

    assert.equal(res.statusCode, 200);
  });

  it('isDatabaseUp really queries the database', async () => {
    assert.equal(await app.isDatabaseUp(), true);
  });

  it('create → get → patch → delete with a uuid v7 from the database', async () => {
    const created = await app.inject({ method: 'POST', url: '/tasks', payload: { title: '  From e2e ' } });
    assert.equal(created.statusCode, 201);

    const { id } = created.json().task;
    assert.match(id, UUID_V7);
    assert.deepEqual(created.json(), { task: { id, title: 'From e2e', isCompleted: false } });

    const fetched = await app.inject({ method: 'GET', url: `/tasks/${id}` });
    assert.equal(fetched.statusCode, 200);
    assert.deepEqual(fetched.json(), { task: { id, title: 'From e2e', isCompleted: false } });

    const patched = await app.inject({ method: 'PATCH', url: `/tasks/${id}`, payload: { isCompleted: true } });
    assert.equal(patched.statusCode, 200);
    assert.deepEqual(patched.json(), { task: { id, title: 'From e2e', isCompleted: true } });

    const deleted = await app.inject({ method: 'DELETE', url: `/tasks/${id}` });
    assert.equal(deleted.statusCode, 204);
    assert.equal(deleted.body, '');

    const again = await app.inject({ method: 'GET', url: `/tasks/${id}` });
    assert.equal(again.statusCode, 404);
    assert.deepEqual(again.json(), { message: `Task ${id} not found` });
  });

  it('GET /tasks lists the newest first', async () => {
    const first = (await app.inject({ method: 'POST', url: '/tasks', payload: { title: 'First' } })).json().task;
    const second = (await app.inject({ method: 'POST', url: '/tasks', payload: { title: 'Second' } })).json().task;

    const res = await app.inject({ method: 'GET', url: '/tasks' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { tasks: [second, first] });
  });

  for (const method of ['GET', 'PATCH', 'DELETE'] as const) {
    const payload = method === 'PATCH' ? { isCompleted: true } : undefined;

    it(`${method} /tasks/:id with a malformed id: 404, not 500`, async () => {
      const res = await app.inject({ method, url: '/tasks/1', ...(payload && { payload }) });

      assert.equal(res.statusCode, 404);
      assert.deepEqual(res.json(), { message: 'Task 1 not found' });
    });

    it(`${method} /tasks/:id for a missing uuid: 404`, async () => {
      const res = await app.inject({ method, url: `/tasks/${MISSING_ID}`, ...(payload && { payload }) });

      assert.equal(res.statusCode, 404);
      assert.deepEqual(res.json(), { message: `Task ${MISSING_ID} not found` });
    });
  }

  it('unknown route: 404 { message }', async () => {
    const res = await app.inject({ method: 'GET', url: '/unknown' });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { message: 'Not found' });
  });
});

describe('drizzle plugin lifecycle', () => {
  it('app.close() ends the pool, after which isDatabaseUp is false', async () => {
    const app = buildApp({ postgresUrl: DATABASE_URL });
    await app.ready();

    const pool = app.db.$client;
    assert.equal(pool.ended, false);

    await app.close();

    assert.equal(pool.ended, true);
    assert.equal(pool.totalCount, 0);
    assert.equal(await app.isDatabaseUp(), false);
  });
});
