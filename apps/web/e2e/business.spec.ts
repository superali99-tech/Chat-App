import { expect, test } from '@playwright/test';
import { failedResponses, go, openChatWith, signIn } from './helpers';

test('a business sets up a shop, a customer orders in the chat and gets status updates', async ({ browser }) => {
  const bob = await signIn(browser, 'Bob Business');
  const bobFailed = failedResponses(bob.page);

  // Bob turns on business mode with a payment link
  await go(bob.page, '/business');
  await bob.page.getByRole('button', { name: 'Business-Profil einrichten' }).click();
  await bob.page.getByPlaceholder('z. B. Bäckerei Sonnenschein').fill('Bobs Café');
  await bob.page.getByRole('switch', { name: 'Zahlungsinformationen anzeigen' }).click();
  await bob.page.getByPlaceholder('https://…').fill('https://pay.example.com/bobs-cafe');
  await bob.page.getByRole('button', { name: 'Business-Profil erstellen' }).click();
  await expect(bob.page.getByRole('navigation', { name: 'Business-Bereiche' })).toBeVisible();

  // … and adds a product to the catalog
  await bob.page.getByRole('navigation', { name: 'Business-Bereiche' }).getByRole('link', { name: 'Katalog' }).click();
  await bob.page.getByRole('button', { name: 'Produkt', exact: true }).click();
  const modal = bob.page.locator('.modal');
  await modal.locator('.field', { hasText: 'Name *' }).locator('input').fill('Cappuccino');
  await modal.getByPlaceholder('0,00').fill('3,20');
  await modal.getByRole('button', { name: 'Speichern' }).click();
  await expect(bob.page.locator('.biz-row', { hasText: 'Cappuccino' })).toBeVisible();

  // Alice opens the chat with the business and orders from the catalog
  const alice = await signIn(browser, 'Alice Kundin');
  const aliceFailed = failedResponses(alice.page);
  await openChatWith(alice.page, bob.phone, 'Bob');
  await alice.page.getByRole('button', { name: 'Katalog' }).click();
  await alice.page.locator('.product-card', { hasText: 'Cappuccino' }).click();
  await alice.page.getByRole('button', { name: 'Mehr' }).click();
  await alice.page.getByRole('button', { name: 'In den Warenkorb' }).click();
  await alice.page.getByRole('button', { name: 'Warenkorb (2)' }).click();
  await alice.page.getByPlaceholder('z. B. Abholung morgen 17 Uhr, Lieferadresse …').fill('Abholung um 15 Uhr');
  await alice.page.getByRole('button', { name: /Verbindlich bestellen · 6,40/ }).click();
  await expect(alice.page.getByText(/Bestellung #\d+ gesendet/)).toBeVisible();
  await expect(alice.page.locator('.modal').getByText('Jetzt bezahlen')).toBeVisible();
  await alice.page.keyboard.press('Escape');
  await expect(alice.page.locator('.order-card')).toBeVisible();

  // Bob sees the order, accepts it and confirms the payment
  await go(bob.page, '/business/orders');
  const order = bob.page.locator('.order-admin', { hasText: 'Cappuccino' });
  await expect(order).toBeVisible();
  await expect(order).toContainText('Abholung um 15 Uhr');
  await order.getByLabel('Bestellstatus').selectOption('accepted');
  await expect(alice.page.locator('.bubble', { hasText: 'Bestellung angenommen' })).toBeVisible();
  await order.getByLabel('Zahlungsstatus').selectOption('paid');
  await expect(alice.page.locator('.bubble', { hasText: 'Zahlung erhalten – vielen Dank!' })).toBeVisible();

  // the customer's purchase history
  await go(alice.page, '/business/my-orders');
  await expect(alice.page.locator('.biz-row', { hasText: 'Bobs Café' })).toBeVisible();

  expect(bobFailed).toEqual([]);
  expect(aliceFailed).toEqual([]);
  expect(bob.errors).toEqual([]);
  expect(alice.errors).toEqual([]);
  await alice.close();
  await bob.close();
});
