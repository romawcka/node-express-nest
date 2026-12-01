import { createRouter } from '../helpers/router.helper.ts';
import { sendJson } from '../helpers/send.helper.ts';

export const createHealthRouter = (isDatabaseConnected: () => Promise<boolean>) =>
  createRouter([
    {
      method: 'GET',
      path: '/health',
      handler: async (_req, res) =>
        sendJson(res, 200, { status: 'ok', db: (await isDatabaseConnected()) ? 'up' : 'down' }),
    },
  ]);
