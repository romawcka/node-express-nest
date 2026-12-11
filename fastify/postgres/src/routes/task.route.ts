import type { FastifyPluginAsyncZod } from '@fastify/type-provider-zod';
import { CreateTaskSchema, UpdateTaskSchema } from '@rest/contract';
import type { FastifyInstance } from 'fastify';
import { TaskNotFoundError } from '../errors/task.error.ts';
import { TaskListResponseSchema, TaskParamsSchema, TaskResponseSchema } from '../schemas/task.schema.ts';

const taskRoute: FastifyPluginAsyncZod = async (app) => {
  // Throws FST_ERR_DEC_UNDECLARED at boot if the repository plugin was not registered.
  const tasks = app.getDecorator<FastifyInstance['taskRepository']>('taskRepository');

  app.get('/', { schema: { response: { 200: TaskListResponseSchema } } }, async () => ({
    tasks: await tasks.findAll(),
  }));

  app.get(
    '/:id',
    {
      schema: {
        params: TaskParamsSchema,
        response: { 200: TaskResponseSchema },
      },
    },
    async (request) => {
      const { id } = request.params;

      const task = await tasks.findById(id);

      if (!task) throw new TaskNotFoundError(id);

      return { task };
    },
  );

  app.post(
    '/',
    { schema: { body: CreateTaskSchema, response: { 201: TaskResponseSchema } } },
    async (request, reply) => {
      const task = await tasks.create(request.body);

      return reply.code(201).send({ task });
    },
  );

  app.patch(
    '/:id',
    {
      schema: { params: TaskParamsSchema, body: UpdateTaskSchema, response: { 200: TaskResponseSchema } },
    },
    async (request) => {
      const { id } = request.params;
      const task = await tasks.update(id, request.body);

      if (!task) throw new TaskNotFoundError(id);

      return { task };
    },
  );

  app.delete('/:id', { schema: { params: TaskParamsSchema } }, async (request, reply) => {
    const { id } = request.params;

    if (!(await tasks.delete(id))) throw new TaskNotFoundError(id);

    return reply.code(204).send();
  });
};

export default taskRoute;
