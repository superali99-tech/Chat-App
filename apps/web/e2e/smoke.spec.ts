import { expect, test } from '@playwright/test';
import { failedResponses, go, signIn } from './helpers';

/** Must match ADMIN_PHONES of the E2E server (playwright.config.ts). */
const ADMIN_PHONE = '+99900777000001';

const SETTINGS = [
  'profile', 'account', 'privacy', 'security', 'ai', 'chats', 'notifications', 'storage', 'backups', 'devices',
  'accessibility', 'starred', 'broadcasts', 'contacts', 'family', 'inbox', 'help',
];
const ADMIN = ['', 'users', 'reports', 'channels', 'verifications', 'tickets', 'announcements', 'flags', 'security', 'audit'];
const BUSINESS = ['', 'orders', 'catalog', 'customers', 'messages', 'team', 'stats', 'verify', 'my-orders'];

test('every screen renders without errors', async ({ browser }) => {
  test.setTimeout(150_000);
  const u = await signIn(browser, 'Admin E2E', ADMIN_PHONE);
  const failed = failedResponses(u.page);

  const visit = async (path: string) => {
    await go(u.page, path);
    await expect(u.page).toHaveURL((url) => url.pathname === path);
    // lazy chunks and data loaded: no loading indicator left in the list and main panes
    await expect(u.page.locator('.list-pane .spinner, .main-pane .spinner')).toHaveCount(0, { timeout: 10_000 });
    await u.page.waitForTimeout(150);
    await expect(u.page.locator('.error-screen'), `error screen on ${path}`).toHaveCount(0);
  };

  for (const p of ['/chats', '/status', '/channels', '/communities', '/calls', '/ai', '/settings']) await visit(p);
  for (const s of SETTINGS) await visit(`/settings/${s}`);
  for (const a of ADMIN) await visit(`/admin${a ? `/${a}` : ''}`);
  await expect(u.page.getByRole('navigation', { name: /Admin/ }).or(u.page.locator('.admin-tabs'))).toBeVisible();

  // business area: onboarding first, then every tab with a profile
  await visit('/business');
  const setup = u.page.getByRole('button', { name: 'Business-Profil einrichten' });
  const bizNav = u.page.getByRole('navigation', { name: 'Business-Bereiche' });
  await expect(setup.or(bizNav)).toBeVisible();
  if (await setup.isVisible()) {
    await setup.click();
    await u.page.getByPlaceholder('z. B. Bäckerei Sonnenschein').fill('Admin Testladen');
    await u.page.getByRole('button', { name: 'Business-Profil erstellen' }).click();
  }
  await expect(bizNav).toBeVisible();
  for (const b of BUSINESS) await visit(`/business${b ? `/${b}` : ''}`);

  // dialogs of the main screens
  await visit('/chats');
  await u.page.getByRole('button', { name: 'Neuer Chat' }).click();
  await expect(u.page.locator('.modal')).toBeVisible();
  await u.page.keyboard.press('Escape');

  expect(failed).toEqual([]);
  expect(u.errors).toEqual([]);
  await u.close();
});
