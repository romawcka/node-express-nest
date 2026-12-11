import createError from '@fastify/error';

// new TaskNotFoundError(id) → message "Task <id> not found", statusCode 404, code "TASK_NOT_FOUND".
export const TaskNotFoundError = createError<[string]>('TASK_NOT_FOUND', 'Task %s not found', 404);
