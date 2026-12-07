import type { FastifyPluginAsync } from 'fastify';
import fp from 'fastify-plugin';
import mongoose, { type Mongoose } from 'mongoose';

declare module 'fastify' {
  interface FastifyInstance {
    mongoose: Mongoose;
    isDatabaseUp: () => Promise<boolean>;
  }
}

export interface MongoosePluginOptions {
  url: string;
}

const SERVER_SELECTION_TIMEOUT_MS = 5000;

const mongoosePlugin: FastifyPluginAsync<MongoosePluginOptions> = async (app, { url }) => {
  // Rejects after ~5 s if MongoDB is unreachable: the app then fails to boot.
  const connection = await mongoose.connect(url, { serverSelectionTimeoutMS: SERVER_SELECTION_TIMEOUT_MS });

  app.log.info('Connected to database');

  app.decorate('mongoose', connection);

  app.decorate('isDatabaseUp', async () => connection.connection.readyState === connection.ConnectionStates.connected);

  // Runs on app.close(), after in-flight requests have finished.
  app.addHook('onClose', async () => {
    await mongoose.disconnect();
    app.log.info('Disconnected from database');
  });
};

export default fp(mongoosePlugin, { name: 'mongoose', fastify: '5.x' });
