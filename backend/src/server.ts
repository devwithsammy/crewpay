import { createApp } from './app';
import { env } from './config/env';
import { connectDb } from './db/connection';

// Reads the settings now, so a missing one stops the server at once instead of failing on the first request.
const { PORT } = env();
const server = createApp().listen(PORT, (error) => {
  if (error) throw error;
  console.log(`CrewPay API on http://localhost:${PORT}/api/v1`);
  console.log(`API documentation on http://localhost:${PORT}/docs`);
});

// Requests retry the connection themselves. This only reports a problem early.
connectDb().then(() => console.log('MongoDB connected'), (error) => console.error(`MongoDB is not reachable: ${error instanceof Error ? error.message : error}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { server.close(() => process.exit(0)); server.closeIdleConnections(); });
