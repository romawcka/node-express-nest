import { sql } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import { Pool } from 'pg';

const CONNECTION_TIMEOUT_MS = 5000;

declare module 'fastify' {
  interface FastifyInstance {
    db: NodePgDatabase & { $client: Pool };
    isDatabaseUp: () => Promise<boolean>;
  }
}

export interface DrizzlePluginOptions {
  url: string;
}

const drizzlePlugin: FastifyPluginAsync<DrizzlePluginOptions> = async (app, { url }) => {
  const pool = new Pool({ connectionString: url, connectionTimeoutMillis: CONNECTION_TIMEOUT_MS });

  pool.on('error', (error) => app.log.error(error, 'Unexpected error on idle database client'));

  const db = drizzle({ client: pool });

  await db.execute(sql`select 1`);

  app.log.info('Connected to database');

  app.decorate('db', db);

  // drizzle queries are lazy: without await the query never runs and a promise is always truthy.
  app.decorate('isDatabaseUp', async () => {
    try {
      await db.execute(sql`select 1`);
      return true;
    } catch {
      return false;
    }
  });

  // Runs on app.close(), after in-flight requests have finished.
  app.addHook('onClose', async () => {
    await pool.end();
    app.log.info('Disconnected from database');
  });
};

export default fp(drizzlePlugin, { name: 'drizzle', fastify: '5.x' });
