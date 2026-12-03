// Generates PNG app icons from public/logo.svg (run: pnpm --filter @verda/web icons)
import sharp from 'sharp';
import { readFile, mkdir } from 'node:fs/promises';

const svg = await readFile(new URL('../public/logo.svg', import.meta.url));
const out = new URL('../public/icons/', import.meta.url);
await mkdir(out, { recursive: true });
for (const size of [32, 72, 96, 128, 144, 152, 180, 192, 256, 384, 512, 1024]) {
  await sharp(svg, { density: 300 }).resize(size, size).png().toFile(new URL(`icon-${size}.png`, out).pathname);
}
// maskable: logo on full-bleed background with safe-zone padding
const pad = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#0f8f5f"/></svg>`);
const inner = await sharp(svg, { density: 300 }).resize(380, 380).png().toBuffer();
await sharp(pad).resize(512, 512).composite([{ input: inner, gravity: 'center' }]).png().toFile(new URL('maskable-512.png', out).pathname);
// monochrome badge for Android notifications
await sharp(await readFile(new URL('../public/logo-mono.svg', import.meta.url)), { density: 300 }).resize(96, 96).png().toFile(new URL('badge-96.png', out).pathname);
console.log('icons written');
