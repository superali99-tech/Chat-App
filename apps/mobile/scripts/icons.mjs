// Renders the Verda logo (apps/web/public/logo.svg and logo-mono.svg) into the generated native projects:
//   Android: launcher icons (legacy, round, adaptive with themed/monochrome layer) and splash images
//   iOS: app icon (1024 px, opaque as the App Store requires) and launch image
// Sizes are read from the files Capacitor generated, so newer templates keep working. Idempotent.
//   node scripts/icons.mjs [android|ios]
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { Resvg } from '@resvg/resvg-js';

export const BRAND = '#0f8f5f';
const GRADIENT = ['#34d99b', '#0a7a52']; // the colours of the logo tile (top left → bottom right)

const PUBLIC_DIR = fileURLToPath(new URL('../../web/public/', import.meta.url));

export function loadLogos(dir = PUBLIC_DIR) {
  return { logo: readFileSync(join(dir, 'logo.svg'), 'utf8'), mono: readFileSync(join(dir, 'logo-mono.svg'), 'utf8') };
}

function parts(svg) {
  const open = svg.match(/<svg\b[^>]*>/);
  if (!open) throw new Error('not an SVG document');
  return {
    viewBox: open[0].match(/viewBox="([^"]+)"/)?.[1] ?? '0 0 512 512',
    inner: svg.slice(open.index + open[0].length, svg.lastIndexOf('</svg>')),
  };
}

function tileOf(logo) {
  const tile = parts(logo).inner.match(/<rect\b[^>]*\/>/);
  if (!tile) throw new Error('logo.svg: background <rect> of the logo tile not found');
  return tile[0];
}

/** The logo without its tile: the white speech bubble with the leaf. */
export function markOnly(logo) {
  const { viewBox, inner } = parts(logo);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${inner.replace(tileOf(logo), '')}</svg>`;
}

/** The logo as a full square without rounded corners (iOS rounds the corners itself). */
export function squareLogo(logo) {
  const tile = tileOf(logo);
  return logo.replace(tile, tile.replace(/\srx="[^"]*"/, ''));
}

const place = (svg, x, y, size) => {
  const { viewBox, inner } = parts(svg);
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="${viewBox}">${inner}</svg>`;
};

const canvas = (w, h, body, background) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${background ? `<rect width="${w}" height="${h}" fill="${background}"/>` : ''}${body}</svg>`;

const centered = (svg, w, h, size) => place(svg, (w - size) / 2, (h - size) / 2, size);

function render(svg) {
  const img = new Resvg(svg, { fitTo: { mode: 'original' }, font: { loadSystemFonts: false } }).render();
  return img;
}

/** PNG with alpha channel (icons on transparent background). */
export const renderPng = (svg) => render(svg).asPng();

/** PNG without alpha channel (App Store icon, splash images): the image must be fully covered by a background. */
export function renderOpaquePng(svg) {
  const img = render(svg);
  return encodeRgbPng(img.width, img.height, img.pixels);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

/** 8-bit RGB PNG from RGBA pixels (the alpha channel is dropped). */
export function encodeRgbPng(width, height, rgba) {
  const stride = width * 3 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4;
      const d = y * stride + 1 + x * 3;
      raw[d] = rgba[s];
      raw[d + 1] = rgba[s + 1];
      raw[d + 2] = rgba[s + 2];
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Width, height and colour type of a PNG file. */
export function pngInfo(buf) {
  if (buf.length < 26 || buf.readUInt32BE(0) !== 0x89504e47) throw new Error('not a PNG file');
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), colorType: buf[25] };
}

// ---------------------------------------------------------------- Android

// share of the 108 dp adaptive-icon canvas taken by the 512 px logo box: keeps the mark inside the 66 dp safe zone
// and in the same proportion to the visible icon as on the logo tile
const ADAPTIVE_LOGO_SCALE = 0.68;

const ADAPTIVE_ICON_XML = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/verda_icon_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>
</adaptive-icon>
`;

const ICON_BACKGROUND_XML = `<?xml version="1.0" encoding="utf-8"?>
<shape xmlns:android="http://schemas.android.com/apk/res/android" android:shape="rectangle">
    <gradient android:type="linear" android:angle="315" android:startColor="${GRADIENT[0].toUpperCase()}" android:endColor="${GRADIENT[1].toUpperCase()}"/>
</shape>
`;

const COLORS_XML = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="verda_brand">${BRAND.toUpperCase()}</color>
</resources>
`;

/** Android 12+ shows the launcher icon on this colour while the app starts. */
export function patchStyles(xml) {
  if (xml.includes('windowSplashScreenBackground')) return xml;
  const m = xml.match(/<style name="AppTheme\.NoActionBarLaunch"[^>]*>/);
  if (!m) throw new Error('styles.xml: style AppTheme.NoActionBarLaunch not found');
  return xml.replace(m[0], `${m[0]}\n        <item name="windowSplashScreenBackground">@color/verda_brand</item>`);
}

function writeIfChanged(file, data) {
  const buf = typeof data === 'string' ? Buffer.from(data) : data;
  if (existsSync(file) && readFileSync(file).equals(buf)) return false;
  writeFileSync(file, buf);
  return true;
}

/** Replaces Capacitor's launcher icons and splash images in android/app/src/main/res. Returns the written files. */
export function androidAssets(resDir, { logo, mono } = loadLogos()) {
  if (!existsSync(resDir)) throw new Error(`${resDir} not found: run "pnpm add:android" first`);
  const mark = markOnly(logo);
  const written = [];
  const put = (file, data) => writeIfChanged(file, data) && written.push(file);
  const cache = new Map();
  const once = (key, fn) => (cache.has(key) ? cache.get(key) : cache.set(key, fn()).get(key));

  for (const dir of readdirSync(resDir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
    const path = join(resDir, dir);
    if (dir.startsWith('mipmap-') && existsSync(join(path, 'ic_launcher.png'))) {
      const { width: s } = pngInfo(readFileSync(join(path, 'ic_launcher.png')));
      const fg = existsSync(join(path, 'ic_launcher_foreground.png')) ? pngInfo(readFileSync(join(path, 'ic_launcher_foreground.png'))).width : Math.round(s * 2.25);
      const logoBox = Math.round(fg * ADAPTIVE_LOGO_SCALE);
      // legacy icons (launchers without adaptive icons)
      put(join(path, 'ic_launcher.png'), once(`l${s}`, () => renderPng(canvas(s, s, place(logo, s * 0.04, s * 0.04, s * 0.92)))));
      put(join(path, 'ic_launcher_round.png'), once(`r${s}`, () => renderPng(canvas(s, s,
        `<defs><clipPath id="round"><circle cx="${s / 2}" cy="${s / 2}" r="${s * 0.46}"/></clipPath></defs><g clip-path="url(#round)">${place(logo, s * 0.04, s * 0.04, s * 0.92)}</g>`))));
      // adaptive icon layers (108 dp canvas): the background is the gradient drawable
      put(join(path, 'ic_launcher_foreground.png'), once(`f${fg}`, () => renderPng(canvas(fg, fg, centered(mark, fg, fg, logoBox)))));
      put(join(path, 'ic_launcher_monochrome.png'), once(`m${fg}`, () => renderPng(canvas(fg, fg, centered(mono, fg, fg, logoBox)))));
    }
    if (dir.startsWith('drawable') && existsSync(join(path, 'splash.png'))) {
      const { width: w, height: h } = pngInfo(readFileSync(join(path, 'splash.png')));
      const size = Math.round(Math.min(w, h) * 0.3);
      put(join(path, 'splash.png'), once(`s${w}x${h}`, () => renderOpaquePng(canvas(w, h, centered(mark, w, h, size), BRAND))));
    }
  }
  const anydpi = join(resDir, 'mipmap-anydpi-v26');
  if (existsSync(anydpi)) {
    for (const f of ['ic_launcher.xml', 'ic_launcher_round.xml']) put(join(anydpi, f), ADAPTIVE_ICON_XML);
  }
  if (existsSync(join(resDir, 'drawable'))) put(join(resDir, 'drawable', 'verda_icon_background.xml'), ICON_BACKGROUND_XML);
  if (existsSync(join(resDir, 'values'))) {
    put(join(resDir, 'values', 'verda_colors.xml'), COLORS_XML);
    const styles = join(resDir, 'values', 'styles.xml');
    if (existsSync(styles)) put(styles, patchStyles(readFileSync(styles, 'utf8')));
  }
  return written;
}

// ---------------------------------------------------------------- iOS

/** Replaces Capacitor's app icon and launch image in ios/App/App/Assets.xcassets. Returns the written files. */
export function iosAssets(assetsDir, { logo } = loadLogos()) {
  if (!existsSync(assetsDir)) throw new Error(`${assetsDir} not found: run "pnpm add:ios" first`);
  const written = [];
  const put = (file, data) => writeIfChanged(file, data) && written.push(file);
  const iconDir = join(assetsDir, 'AppIcon.appiconset');
  if (existsSync(iconDir)) {
    for (const f of readdirSync(iconDir).filter((n) => n.endsWith('.png'))) {
      const { width: s } = pngInfo(readFileSync(join(iconDir, f)));
      put(join(iconDir, f), renderOpaquePng(canvas(s, s, place(squareLogo(logo), 0, 0, s), GRADIENT[1])));
    }
  }
  const splashDir = join(assetsDir, 'Splash.imageset');
  if (existsSync(splashDir)) {
    const mark = markOnly(logo);
    const cache = new Map();
    for (const f of readdirSync(splashDir).filter((n) => n.endsWith('.png'))) {
      const { width: w, height: h } = pngInfo(readFileSync(join(splashDir, f)));
      // the launch screen fills the display (aspect fill): the mark stays small and centred so no screen crops it
      const key = `${w}x${h}`;
      if (!cache.has(key)) cache.set(key, renderOpaquePng(canvas(w, h, centered(mark, w, h, Math.round(Math.min(w, h) * 0.19)), BRAND)));
      put(join(splashDir, f), cache.get(key));
    }
  }
  return written;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const which = process.argv[2];
  const run = (name, fn, dir) => {
    if (!existsSync(dir)) {
      if (which) {
        console.error(`${name}: ${dir} not found: run "pnpm add:${name}" first`);
        process.exitCode = 1;
      }
      return;
    }
    console.log(`${name}: ${fn(dir).length} icon/splash files updated`);
  };
  if (!which || which === 'android') run('android', androidAssets, join(root, 'android/app/src/main/res'));
  if (!which || which === 'ios') run('ios', iosAssets, join(root, 'ios/App/App/Assets.xcassets'));
}
