// Copies the web build (apps/web/dist) into www/ and writes the API address for the app.
//   VERDA_API_URL=https://chat.example.com/api node scripts/prepare-web.mjs
import { cpSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../../web/dist/', import.meta.url));
const dest = fileURLToPath(new URL('../www/', import.meta.url));

if (!existsSync(`${src}index.html`)) {
  console.error('Web build not found. Run first: pnpm --filter @verda/web build');
  process.exit(1);
}
rmSync(dest, { recursive: true, force: true });
// no source maps and no service worker in the app (it ships its files and gets push via FCM/APNs)
cpSync(src, dest, { recursive: true, filter: (f) => !f.endsWith('.map') && !f.endsWith('/sw.js') });
const apiUrl = (process.env.VERDA_API_URL || '').trim().replace(/\/+$/, '');
writeFileSync(`${dest}runtime-config.js`, `window.__VERDA_CONFIG__ = ${JSON.stringify({ apiUrl })};\n`);
if (!apiUrl) console.warn('⚠ VERDA_API_URL is not set: users have to enter the server address on the sign-in screen ("Server").');
console.log(`web app copied to ${dest}`);
