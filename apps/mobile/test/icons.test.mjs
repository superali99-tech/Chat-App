import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { androidAssets, encodeRgbPng, iosAssets, loadLogos, markOnly, patchStyles, pngInfo, squareLogo } from '../scripts/icons.mjs';

const logos = loadLogos();

/** a placeholder PNG of the given size, as Capacitor's templates contain them */
function placeholder(w, h) {
  return encodeRgbPng(w, h, Buffer.alloc(w * h * 4, 255));
}

function put(file, data) {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, data);
}

const STYLES = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="android:background">@drawable/splash</item>
    </style>
</resources>`;

test('encodeRgbPng writes a valid PNG without alpha channel', () => {
  const rgba = Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 15, 143, 95, 255]);
  const png = encodeRgbPng(2, 2, rgba);
  assert.deepEqual(pngInfo(png), { width: 2, height: 2, colorType: 2 });
  // decode it again through the SVG renderer and compare the pixels
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="2" height="2"><image href="data:image/png;base64,${png.toString('base64')}" width="2" height="2" image-rendering="optimizeSpeed"/></svg>`;
  const back = new Resvg(svg).render().pixels;
  assert.deepEqual([...back], [...rgba]);
});

test('logo variants: the mark without tile and a square tile for iOS', () => {
  assert.doesNotMatch(markOnly(logos.logo), /<rect/);
  assert.match(markOnly(logos.logo), /<path/);
  assert.doesNotMatch(squareLogo(logos.logo), /rx=/);
  assert.match(squareLogo(logos.logo), /<rect/);
});

test('patchStyles sets the Android 12 splash background once', () => {
  const once = patchStyles(STYLES);
  assert.match(once, /windowSplashScreenBackground">@color\/verda_brand</);
  assert.equal(patchStyles(once), once);
  assert.throws(() => patchStyles('<resources></resources>'), /NoActionBarLaunch/);
});

test('androidAssets replaces launcher icons and splash images in their template sizes', () => {
  const res = mkdtempSync(join(tmpdir(), 'verda-res-'));
  try {
    put(join(res, 'mipmap-mdpi/ic_launcher.png'), placeholder(48, 48));
    put(join(res, 'mipmap-mdpi/ic_launcher_round.png'), placeholder(48, 48));
    put(join(res, 'mipmap-mdpi/ic_launcher_foreground.png'), placeholder(108, 108));
    put(join(res, 'mipmap-xxxhdpi/ic_launcher.png'), placeholder(192, 192));
    put(join(res, 'mipmap-xxxhdpi/ic_launcher_round.png'), placeholder(192, 192));
    put(join(res, 'mipmap-xxxhdpi/ic_launcher_foreground.png'), placeholder(432, 432));
    put(join(res, 'mipmap-anydpi-v26/ic_launcher.xml'), '<adaptive-icon/>');
    put(join(res, 'mipmap-anydpi-v26/ic_launcher_round.xml'), '<adaptive-icon/>');
    put(join(res, 'drawable/splash.png'), placeholder(480, 320));
    put(join(res, 'drawable-port-mdpi/splash.png'), placeholder(320, 480));
    put(join(res, 'values/styles.xml'), STYLES);

    const written = androidAssets(res, logos);
    assert.ok(written.length >= 14, `files written: ${written.length}`);
    for (const [file, w, h, type] of [
      ['mipmap-mdpi/ic_launcher.png', 48, 48, 6],
      ['mipmap-mdpi/ic_launcher_round.png', 48, 48, 6],
      ['mipmap-mdpi/ic_launcher_foreground.png', 108, 108, 6],
      ['mipmap-mdpi/ic_launcher_monochrome.png', 108, 108, 6],
      ['mipmap-xxxhdpi/ic_launcher_foreground.png', 432, 432, 6],
      ['mipmap-xxxhdpi/ic_launcher_monochrome.png', 432, 432, 6],
      ['drawable/splash.png', 480, 320, 2],
      ['drawable-port-mdpi/splash.png', 320, 480, 2],
    ]) {
      assert.deepEqual(pngInfo(readFileSync(join(res, file))), { width: w, height: h, colorType: type }, file);
    }
    const adaptive = readFileSync(join(res, 'mipmap-anydpi-v26/ic_launcher.xml'), 'utf8');
    assert.match(adaptive, /@drawable\/verda_icon_background/);
    assert.match(adaptive, /<monochrome android:drawable="@mipmap\/ic_launcher_monochrome"\/>/);
    assert.match(readFileSync(join(res, 'drawable/verda_icon_background.xml'), 'utf8'), /<gradient/);
    assert.match(readFileSync(join(res, 'values/verda_colors.xml'), 'utf8'), /verda_brand">#0F8F5F</);
    assert.match(readFileSync(join(res, 'values/styles.xml'), 'utf8'), /windowSplashScreenBackground/);
    // a second run changes nothing
    assert.deepEqual(androidAssets(res, logos), []);
  } finally {
    rmSync(res, { recursive: true, force: true });
  }
});

test('iosAssets writes an opaque 1024 px app icon and the launch images', () => {
  const assets = mkdtempSync(join(tmpdir(), 'verda-xcassets-'));
  try {
    put(join(assets, 'AppIcon.appiconset/AppIcon-512@2x.png'), placeholder(1024, 1024));
    put(join(assets, 'Splash.imageset/splash-2732x2732.png'), placeholder(64, 64)); // small stand-in keeps the test fast
    put(join(assets, 'Splash.imageset/splash-2732x2732-1.png'), placeholder(64, 64));
    const written = iosAssets(assets, logos);
    assert.equal(written.length, 3);
    // the App Store rejects icons with an alpha channel
    assert.deepEqual(pngInfo(readFileSync(join(assets, 'AppIcon.appiconset/AppIcon-512@2x.png'))), { width: 1024, height: 1024, colorType: 2 });
    assert.deepEqual(pngInfo(readFileSync(join(assets, 'Splash.imageset/splash-2732x2732.png'))), { width: 64, height: 64, colorType: 2 });
    assert.deepEqual(iosAssets(assets, logos), []);
  } finally {
    rmSync(assets, { recursive: true, force: true });
  }
});

test('missing native project gives a clear error', () => {
  assert.throws(() => androidAssets(join(tmpdir(), 'verda-does-not-exist'), logos), /pnpm add:android/);
  assert.throws(() => iosAssets(join(tmpdir(), 'verda-does-not-exist'), logos), /pnpm add:ios/);
});
