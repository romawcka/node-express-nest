import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

// The config is read once, at import time: set the env first, then import.
// node --test runs every file in its own process, so this does not leak into other tests.
describe('app config', () => {
  it('DATABASE_URL from the environment becomes config.postgresUrl', async () => {
    process.env.NODE_ENV = 'test';
    process.env.PORT = '4403';
    process.env.DATABASE_URL = 'postgresql://user:pass@db.example:5432/some_db';

    const { config } = await import('../src/configs/app.config.ts');

    assert.equal(config.postgresUrl, 'postgresql://user:pass@db.example:5432/some_db');
    assert.equal(config.port, 4403);
    assert.equal(config.logger, false);
  });
});
