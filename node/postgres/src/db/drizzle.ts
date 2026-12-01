import { drizzle } from 'drizzle-orm/node-postgres';
import { config } from '../configs/app.config.ts';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';

const TIMEOUT_ML = 5000;

const pool = new Pool({
  connectionString: config.db,
  connectionTimeoutMillis: TIMEOUT_ML,
});

pool.on('error', (error) => console.error('Unexpected error on idle database client', error));

export const db = drizzle({ client: pool, logger: true });

export const connectToDatabase = async () => {
  try {
    await db.execute(sql`select 1`);
    console.log('Connected to database');
    return true;
  } catch (error) {
    console.error('Failed to connect to database', error);
    process.exit(1);
  }
};

export const isDatabaseConnected = async () => {
  try {
    await db.execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
};

export const closeDatabase = () => pool.end();
