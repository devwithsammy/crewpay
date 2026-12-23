import mongoose from 'mongoose';
import { env } from '../config/env';

const store = globalThis as typeof globalThis & { __crewpayDb?: Promise<typeof mongoose> };

/** One shared connection per process. A failed attempt is forgotten, so the next request tries again. */
export async function connectDb(uri = env().MONGODB_URI) {
  store.__crewpayDb ??= (async () => {
    const connection = await mongoose.connect(uri, { serverSelectionTimeoutMS: 8000, autoIndex: false });
    // The unique indexes are what stop duplicate payments, so requests wait for them to exist.
    const models = await import('./models');
    await Promise.all(models.ALL_MODELS.map((model) => model.createIndexes()));
    return connection;
  })();
  try {
    return await store.__crewpayDb;
  } catch (error) {
    store.__crewpayDb = undefined;
    throw error;
  }
}
