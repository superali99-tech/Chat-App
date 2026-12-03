import { buildApp } from './app.js';
import { config } from './config.js';
import { migrate } from './migrate.js';
import { createGateway } from './realtime/gateway.js';
import { startJobs } from './jobs.js';
import { pool } from './db.js';
import { redis } from './lib/redis.js';

async function main() {
  const app = await buildApp();
  if (process.env.AUTO_MIGRATE !== 'false') await migrate((m) => app.log.info(m));
  if (config.sms.provider === 'console') app.log.warn('SMS_PROVIDER=console: verification codes are only written to the server log (development mode).');
  createGateway(app.server, app.log);
  const stopJobs = startJobs(app.log);
  await app.listen({ port: config.port, host: config.host });
  app.log.info(`${config.appName} API listening on ${config.apiUrl} (docs: ${config.apiUrl}/docs)`);

  const shutdown = async (sig: string) => {
    app.log.info(`${sig} received, shutting down`);
    stopJobs();
    await app.close();
    await pool.end();
    redis.disconnect();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
