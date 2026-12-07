import { serializerCompiler, validatorCompiler } from '@fastify/type-provider-zod';
import type { CreateTaskDto, TaskDto, UpdateTaskDto } from '@rest/contract';
import Fastify from 'fastify';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, it } from 'node:test';
import errorHandlerPlugin from '../src/plugins/error-handler.plugin.ts';
import type { TaskRepository } from '../src/repositories/task.repository.ts';
import taskRoute from '../src/routes/task.route.ts';

// In-memory fake: the routes depend on the TaskRepository interface, not on MongoDB.
class InMemoryTaskRepository implements TaskRepository {
  #tasks = new Map<string, TaskDto>();

  async findAll() {
    return [...this.#tasks.values()];
  }

  async findById(id: string) {
    return this.#tasks.get(id);
  }

  async create(data: CreateTaskDto) {
    const task = { id: randomUUID(), ...data };
    this.#tasks.set(task.id, task);

    return task;
  }

  async update(id: string, data: UpdateTaskDto) {
    const task = this.#tasks.get(id);
    if (!task) return undefined;
    const updated: TaskDto = {
      id,
      isCompleted: data.isCompleted ?? task.isCompleted,
      title: data.title ?? task.title,
    };
    this.#tasks.set(id, updated);

    return updated;
  }

  async delete(id: string) {
    return this.#tasks.delete(id);
  }
}

// Only what the routes need: no CORS, no MongoDB, no listen().
const buildTestApp = (tasks: TaskRepository) => {
  const app = Fastify();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.decorate('taskRepository', tasks);
  app.register(errorHandlerPlugin);
  app.register(taskRoute, { prefix: '/tasks' });

  return app;
};

describe('task routes', () => {
  let app: ReturnType<typeof buildTestApp>;

  beforeEach(() => {
    app = buildTestApp(new InMemoryTaskRepository());
  });

  afterEach(() => app.close());

  it('POST /tasks creates a task: 201, trimmed title, default isCompleted', async () => {
    const res = await app.inject({ method: 'POST', url: '/tasks', payload: { title: '  Buy milk ' } });

    assert.equal(res.statusCode, 201);

    const { task } = res.json();
    assert.equal(typeof task.id, 'string');
    assert.deepEqual(task, { id: task.id, title: 'Buy milk', isCompleted: false });
  });

  it('POST /tasks with an invalid body: 400 with zod messages', async () => {
    const res = await app.inject({ method: 'POST', url: '/tasks', payload: { title: '', isCompleted: 'yes' } });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { message: 'title must be a non-empty string; isCompleted must be a boolean' });
  });

  it('POST /tasks with application/xml: 415', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/tasks',
      headers: { 'content-type': 'application/xml' },
      payload: '<task />',
    });

    assert.equal(res.statusCode, 415);
    assert.deepEqual(res.json(), { message: 'Unsupported Media Type' });
  });

  it('POST /tasks with text/plain: 400 (body parsed as a string)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/tasks',
      headers: { 'content-type': 'text/plain' },
      payload: '{"title":"Task"}',
    });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { message: 'body must be a JSON object' });
  });

  it('POST /tasks with malformed JSON: 400', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/tasks',
      headers: { 'content-type': 'application/json' },
      payload: '{"title":',
    });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { message: "Body is not valid JSON but content-type is set to 'application/json'" });
  });

  it('GET /tasks returns all tasks', async () => {
    const first = (await app.inject({ method: 'POST', url: '/tasks', payload: { title: 'First' } })).json().task;
    const second = (await app.inject({ method: 'POST', url: '/tasks', payload: { title: 'Second' } })).json().task;

    const res = await app.inject({ method: 'GET', url: '/tasks' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { tasks: [first, second] });
  });

  it('PATCH /tasks/:id with an empty object: 400', async () => {
    const res = await app.inject({ method: 'PATCH', url: '/tasks/any', payload: {} });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { message: 'at least one field is required' });
  });

  it('PATCH /tasks/:id with an empty title: 400', async () => {
    const res = await app.inject({ method: 'PATCH', url: '/tasks/any', payload: { title: '' } });

    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.json(), { message: 'title must be a non-empty string' });
  });

  it('GET /tasks/:id for an unknown id: 404 { message }', async () => {
    const res = await app.inject({ method: 'GET', url: '/tasks/nope' });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { message: 'Task nope not found' });
  });

  it('PATCH /tasks/:id for an unknown id: 404 { message }', async () => {
    const res = await app.inject({ method: 'PATCH', url: '/tasks/nope', payload: { isCompleted: true } });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { message: 'Task nope not found' });
  });

  it('DELETE /tasks/:id for an unknown id: 404 { message }', async () => {
    const res = await app.inject({ method: 'DELETE', url: '/tasks/nope' });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { message: 'Task nope not found' });
  });

  it('unknown route: 404 { message }', async () => {
    const res = await app.inject({ method: 'GET', url: '/unknown' });

    assert.equal(res.statusCode, 404);
    assert.deepEqual(res.json(), { message: 'Not found' });
  });

  it('create → get → patch → delete', async () => {
    const created = await app.inject({ method: 'POST', url: '/tasks', payload: { title: 'Task' } });
    assert.equal(created.statusCode, 201);

    const { id } = created.json().task;

    const fetched = await app.inject({ method: 'GET', url: `/tasks/${id}` });
    assert.equal(fetched.statusCode, 200);
    assert.deepEqual(fetched.json(), { task: { id, title: 'Task', isCompleted: false } });

    const patched = await app.inject({ method: 'PATCH', url: `/tasks/${id}`, payload: { isCompleted: true } });
    assert.equal(patched.statusCode, 200);
    assert.deepEqual(patched.json(), { task: { id, title: 'Task', isCompleted: true } });

    const deleted = await app.inject({ method: 'DELETE', url: `/tasks/${id}` });
    assert.equal(deleted.statusCode, 204);
    assert.equal(deleted.body, '');

    const again = await app.inject({ method: 'DELETE', url: `/tasks/${id}` });
    assert.equal(again.statusCode, 404);
  });
});

describe('task routes with a custom repository', () => {
  it('a repository failure becomes a 500 without details', async (t) => {
    const broken = new InMemoryTaskRepository();
    broken.findAll = async () => {
      throw new Error('connection reset');
    };
    const app = buildTestApp(broken);
    t.after(() => app.close());

    const res = await app.inject({ method: 'GET', url: '/tasks' });

    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.json(), { message: 'Something went wrong!' });
  });

  it('response schema strips fields that are not in TaskSchema', async (t) => {
    const leaky = new InMemoryTaskRepository();
    leaky.findAll = async () => [{ id: '1', title: 'x', isCompleted: false, secret: 'hidden' } as TaskDto];
    const app = buildTestApp(leaky);
    t.after(() => app.close());

    const res = await app.inject({ method: 'GET', url: '/tasks' });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json(), { tasks: [{ id: '1', title: 'x', isCompleted: false }] });
  });
});
