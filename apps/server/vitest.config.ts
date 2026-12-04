import { defineConfig } from 'vitest/config';

// Integration tests run against real PostgreSQL + Redis (see docker-compose / CI services).
export default defineConfig({
  test: {
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://verda:verda@localhost:5432/verda_test',
      REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/5',
      SMS_PROVIDER: 'console',
      SMS_DEV_EXPOSE_CODE: 'true',
      ADMIN_PHONES: '+99900100000001',
      STORAGE_DIR: './storage-test',
      LOG_LEVEL: 'warn',
      ANTHROPIC_API_KEY: '',
      GIPHY_API_KEY: '',
      APP_UPDATE_MANIFEST_URL: '',
    },
  },
});
