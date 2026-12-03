import { expect, type Browser, type Page } from '@playwright/test';

/** Test numbers +99900… are accepted by development servers only (see apps/server/src/lib/phone.ts). */
export const testNumber = () => `+99900${String(Date.now()).slice(-6)}${Math.floor(Math.random() * 90 + 10)}`;

export interface TestUser {
  page: Page;
  phone: string;
  name: string;
  /** uncaught exceptions and console errors of this page */
  errors: string[];
  close: () => Promise<void>;
}

/** Registers (or signs in) with a test number through the real UI: phone → SMS code → profile. */
export async function signIn(browser: Browser, name: string, phone = testNumber()): Promise<TestUser> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const text = m.text();
    // failed requests are checked separately (see failedResponses), the browser logs them as errors too
    if (/^Failed to load resource/.test(text)) return;
    errors.push(`console: ${text}`);
  });
  await page.goto('/');
  await page.locator('#phone').fill(phone);
  await page.getByRole('button', { name: 'Code senden' }).click();
  // SMS_PROVIDER=console: the development server returns the code and the app shows it as a test code
  const code = (await page.locator('.notice b').textContent())!.trim();
  expect(code).toMatch(/^\d{6}$/);
  await page.getByLabel('Ziffer 1').click();
  await page.keyboard.type(code, { delay: 30 });
  const profile = page.getByRole('heading', { name: 'Profil' });
  const newChat = page.getByRole('button', { name: 'Neuer Chat' });
  await expect(profile.or(newChat)).toBeVisible();
  if (await profile.isVisible()) {
    await page.locator('.auth-card .field input').first().fill(name);
    await page.getByRole('button', { name: 'Weiter' }).click();
  }
  await expect(newChat).toBeVisible();
  return { page, phone, name, errors, close: () => context.close() };
}

/** Client-side navigation (like clicking a link inside the app). */
export async function go(page: Page, path: string) {
  await page.evaluate((p) => window.dispatchEvent(new CustomEvent('verda:navigate', { detail: p })), path);
}

export async function openChatWith(page: Page, phone: string, name: string) {
  await page.getByRole('button', { name: 'Neuer Chat' }).click();
  await page.getByPlaceholder('Name, Nummer oder @Benutzername').fill(phone);
  await page.locator('.modal .list-item', { hasText: name }).click();
  await expect(page.getByPlaceholder('Nachricht')).toBeVisible();
}

export async function send(page: Page, text: string) {
  await page.getByPlaceholder('Nachricht').fill(text);
  await page.getByRole('button', { name: 'Senden' }).click();
}

/** Server errors (5xx except 503 "not configured") seen by a page. */
export function failedResponses(page: Page): string[] {
  const list: string[] = [];
  page.on('response', (r) => {
    if (r.status() >= 500 && r.status() !== 503) list.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });
  return list;
}
