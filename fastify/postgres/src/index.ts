import { buildApp } from './app.ts';
import { config } from './configs/app.config.ts';

const SHUTDOWN_TIMEOUT_MS = 10_000;

const app = buildApp({ postgresUrl: config.postgresUrl, logger: config.logger });

const shutdown = async (signal: NodeJS.Signals) => {
  app.log.info(`${signal} received, closing server`);

  // Last resort if something hangs: in-flight requests or onClose hooks.
  setTimeout(() => {
    app.log.error('Graceful shutdown timed out, forcing exit');
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();

  try {
    await app.close();
  } catch (error) {
    app.log.error(error, 'Error during shutdown');
    process.exitCode = 1;
  }
};

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.error(error, 'Failed to start server');
  process.exit(1);
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
