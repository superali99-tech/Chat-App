import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests: a real API server (PostgreSQL + Redis) and the production web build.
 * Nothing is mocked — two independent browser profiles register, find each other,
 * exchange end-to-end encrypted messages and call each other over WebRTC.
 *
 *   pnpm --filter @verda/web build && pnpm --filter @verda/web e2e
 *
 * Environment: E2E_DATABASE_URL (default postgres://verda:verda@localhost:5432/verda_e2e),
 * E2E_REDIS_URL (default redis://localhost:6379/6).
 *
 * E2E_BASE_URL=http://localhost:8080 runs the same tests against an already running deployment
 * (e.g. infra/docker-compose.yml) instead of starting servers. Its API server must accept test numbers
 * and show test codes (NODE_ENV=development, SMS_PROVIDER=console) and list +99900777000001 in ADMIN_PHONES.
 */
const API_PORT = Number(process.env.E2E_API_PORT ?? 4000);
const WEB_PORT = 4173; // the web app talks to :4000 when served from :4173 (see src/lib/config.ts)
const external = process.env.E2E_BASE_URL?.replace(/\/+$/, '');

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: external ?? `http://localhost:${WEB_PORT}`,
    locale: 'de-DE',
    timezoneId: 'Europe/Berlin',
    trace: 'off',
    permissions: ['microphone', 'camera', 'notifications'],
    launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'] },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], locale: 'de-DE' } }],
  webServer: external ? undefined : [
    {
      command: 'pnpm exec tsx src/index.ts',
      cwd: '../server',
      url: `http://localhost:${API_PORT}/health`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: {
        NODE_ENV: 'development',
        PORT: String(API_PORT),
        HOST: '127.0.0.1',
        API_URL: `http://localhost:${API_PORT}`,
        PUBLIC_URL: `http://localhost:${WEB_PORT}`,
        CORS_ORIGINS: `http://localhost:${WEB_PORT}`,
        DATABASE_URL: process.env.E2E_DATABASE_URL ?? 'postgres://verda:verda@localhost:5432/verda_e2e',
        REDIS_URL: process.env.E2E_REDIS_URL ?? 'redis://localhost:6379/6',
        AUTO_MIGRATE: 'true',
        SMS_PROVIDER: 'console',
        SMS_DEV_EXPOSE_CODE: 'true',
        ADMIN_PHONES: '+99900777000001',
        STORAGE_DIR: './storage-e2e',
        STUN_URLS: 'stun:127.0.0.1:3478',
        LOG_LEVEL: 'warn',
        ANTHROPIC_API_KEY: '',
      },
    },
    {
      command: `pnpm exec vite preview --port ${WEB_PORT} --strictPort`,
      url: `http://localhost:${WEB_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
    },
  ],
});
