import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { DrizzleTaskRepository } from '../repositories/drizzle-task.repository.ts';
import type { TaskRepository } from '../repositories/task.repository.ts';

declare module 'fastify' {
  interface FastifyInstance {
    taskRepository: TaskRepository;
  }
}

const taskRepositoryPlugin: FastifyPluginAsync = async (app) => {
  const db = app.getDecorator<FastifyInstance['db']>('db');

  app.decorate('taskRepository', new DrizzleTaskRepository(db));
};

export default fp(taskRepositoryPlugin, { name: 'task-repository', fastify: '5.x', dependencies: ['drizzle'] });
