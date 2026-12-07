import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { MongooseTaskRepository } from '../repositories/mongoose-task.repository.ts';
import type { TaskRepository } from '../repositories/task.repository.ts';

declare module 'fastify' {
  interface FastifyInstance {
    taskRepository: TaskRepository;
  }
}

const taskRepositoryPlugin: FastifyPluginAsync = async (app) => {
  app.decorate('taskRepository', new MongooseTaskRepository());
};

export default fp(taskRepositoryPlugin, { name: 'task-repository', fastify: '5.x', dependencies: ['mongoose'] });
