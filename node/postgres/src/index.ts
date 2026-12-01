import { createServer } from 'node:http';
import { app } from './app.ts';
import { config } from './configs/app.config.ts';
import { closeDatabase, connectToDatabase } from './db/drizzle.ts';

const server = createServer(app);

server.on('error', (error) => {
  console.error(`Failed to start server: ${error.message}`);
  process.exit(1);
});

const shutdown = (signal: NodeJS.Signals) => {
  console.log(`${signal} received, closing server`);

  server.close(async (error) => {
    if (error) {
      console.error(error);
      process.exitCode = 1;
    }

    await closeDatabase();
  });

  server.closeIdleConnections();

  setTimeout(() => server.closeAllConnections(), 10_000).unref();
};

const startServer = async () => {
  await connectToDatabase();

  server.listen(config.port, () => console.log(`Server is running on port: ${config.port}`));

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
};

void startServer();
