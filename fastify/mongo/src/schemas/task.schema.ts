import { TaskSchema } from '@rest/contract';
import * as z from 'zod';

export const TaskParamsSchema = z.object({ id: z.string() });

export const TaskResponseSchema = z.object({ task: TaskSchema });

export const TaskListResponseSchema = z.object({ tasks: z.array(TaskSchema) });
