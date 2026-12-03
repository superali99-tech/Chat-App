// Copies the web build (apps/web/dist) into the desktop app and writes the build-time configuration.
//   VERDA_API_URL=https://chat.example.com/api node scripts/prepare-web.mjs
import { cpSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../../web/dist/', import.meta.url));
const dest = fileURLToPath(new URL('../web/', import.meta.url));

if (!existsSync(`${src}index.html`)) {
  console.error('Web build not found. Run first: pnpm --filter @verda/web build');
  process.exit(1);
}
rmSync(dest, { recursive: true, force: true });
// source maps are not shipped with the desktop app
cpSync(src, dest, { recursive: true, filter: (f) => !f.endsWith('.map') });
const apiUrl = (process.env.VERDA_API_URL || '').trim();
writeFileSync(`${dest}desktop-config.json`, JSON.stringify({ apiUrl }, null, 2));
console.log(`web app copied to ${dest}${apiUrl ? ` (API: ${apiUrl})` : ' (no VERDA_API_URL: users choose the server on the sign-in screen)'}`);
