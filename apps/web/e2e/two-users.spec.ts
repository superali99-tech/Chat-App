import { expect, test } from '@playwright/test';
import { openChatWith, send, signIn } from './helpers';

test('two users register, chat end-to-end encrypted and call each other', async ({ browser }) => {
  const alice = await signIn(browser, 'Alice E2E');
  const bob = await signIn(browser, 'Bob E2E');

  // Alice finds Bob by his phone number and writes to him
  await openChatWith(alice.page, bob.phone, bob.name);
  await send(alice.page, 'Hallo Bob, hier ist Alice 👋');
  await expect(alice.page.locator('.bubble', { hasText: 'Hallo Bob, hier ist Alice' })).toBeVisible();

  // Bob receives it in real time, opens the chat and reads it
  const chatRow = bob.page.locator('.list-item', { hasText: alice.name });
  await expect(chatRow).toBeVisible();
  await chatRow.click();
  await expect(bob.page.locator('.bubble', { hasText: 'Hallo Bob, hier ist Alice 👋' })).toBeVisible();

  // the read receipt arrives at Alice
  await expect(alice.page.locator('.bubble', { hasText: 'Hallo Bob, hier ist Alice' }).locator('[title="Gelesen"]')).toBeVisible();

  // Bob answers, Alice sees it
  await send(bob.page, 'Hi Alice! Alles verschlüsselt 🔒');
  await expect(alice.page.locator('.bubble', { hasText: 'Hi Alice! Alles verschlüsselt 🔒' })).toBeVisible();

  // a real WebRTC voice call (fake microphones, direct connection on localhost)
  await alice.page.locator('button[title="Sprachanruf"]').click();
  const incoming = bob.page.getByRole('alertdialog', { name: `Eingehender Anruf von ${alice.name}` });
  await expect(incoming).toBeVisible();
  await incoming.getByRole('button', { name: 'Annehmen', exact: true }).click();

  for (const u of [alice, bob]) {
    const tile = u.page.locator('.call-screen .tile[data-peer]');
    await expect(tile).toBeVisible();
    await expect(tile.locator('.conn')).toHaveCount(0, { timeout: 30_000 });
    // the remote audio track is live
    await expect
      .poll(() =>
        u.page.evaluate(() =>
          [...document.querySelectorAll('audio')].some((a) => ((a as HTMLAudioElement).srcObject as MediaStream | null)?.getAudioTracks().some((t) => t.readyState === 'live')),
        ),
      )
      .toBe(true);
  }

  await alice.page.getByRole('button', { name: 'Auflegen' }).first().click();
  await expect(bob.page.locator('.call-screen')).toHaveCount(0, { timeout: 20_000 });

  expect(alice.errors).toEqual([]);
  expect(bob.errors).toEqual([]);
  await alice.close();
  await bob.close();
});
