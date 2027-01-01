#!/usr/bin/env node
/**
 * Android app (Capacitor) around the Verda web client.
 *
 *   pnpm --filter @verda/mobile android:sync    build the web client and bring it into android/
 *   pnpm --filter @verda/mobile android:apk     … and build dist/verda-<version>-debug.apk (repo root: pnpm android:apk)
 *   pnpm --filter @verda/mobile android:apk -- --release
 *        signed release build: needs VERDA_KEYSTORE, VERDA_KEYSTORE_PASSWORD, VERDA_KEY_ALIAS, VERDA_KEY_PASSWORD
 *
 * Needs JDK 21 and the Android SDK (ANDROID_HOME). android/ is generated and not committed: everything Verda
 * changes in it (permissions, icons, splash screen, version) is applied here, so it can be recreated any time.
 * Verda's own native code (MainActivity, the home-screen widget, pushes and the incoming call screen) lives in
 * native/ and is copied in.
 * VERDA_API_URL builds in a default server; without it the app asks for the server address on first start.
 * --skip-web reuses the existing web build.
 * The launch screen has the night sky of the web client's start animation (fireworks), so it flows into it.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const mobile = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(mobile, '../..');
const web = join(root, 'apps/web');
const android = join(mobile, 'android');
const main = join(android, 'app/src/main');
const res = join(main, 'res');
const windows = process.platform === 'win32';

const [command = 'sync', ...flags] = process.argv.slice(2);
if (!['sync', 'apk'].includes(command)) fail(`unknown command "${command}" (sync | apk)`);
const release = flags.includes('--release');
const version = JSON.parse(readFileSync(join(web, 'package.json'), 'utf8')).version;
/** The New Year 2027 icon (art/newyear-*.svg) for builds until 31 January 2027; VERDA_ICON=newyear or =normal decides by hand. */
const newYearIcon = process.env.VERDA_ICON ? process.env.VERDA_ICON === 'newyear' : new Date() < new Date(2027, 1, 1);
/** background of the start animation in index.html: the launch screen and the web view start in it */
const NIGHT = '#070d1c';

function fail(message) {
  console.error(`✖ ${message}`);
  process.exit(1);
}

function run(cmd, args, cwd, env = {}) {
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: windows, env: { ...process.env, ...env } });
  if (r.status !== 0) fail(`${cmd} ${args.join(' ')} failed`);
}

/** Rewrites a generated file; a missing anchor means the Capacitor template changed and the step needs a look. */
function edit(file, change) {
  const before = readFileSync(file, 'utf8');
  const after = change(before, (text) => {
    if (!before.includes(text)) fail(`${file}: "${text}" not found – has the Capacitor template changed?`);
    return text;
  });
  if (after !== before) writeFileSync(file, after);
}

function writeResource(path, content) {
  mkdirSync(dirname(join(res, path)), { recursive: true });
  writeFileSync(join(res, path), content);
}

/* ───────────── web build → android/ ───────────── */

if (!flags.includes('--skip-web')) run('pnpm', ['--filter', '@verda/web', 'build'], root);
if (!existsSync(android)) run('npx', ['cap', 'add', 'android'], mobile);
run('npx', ['cap', 'sync', 'android'], mobile);

// The web build's runtime-config.js is meant for deployments next to the API; the app gets its own.
writeFileSync(
  join(main, 'assets/public/runtime-config.js'),
  `window.__VERDA_CONFIG__ = window.__VERDA_CONFIG__ || { apiUrl: ${JSON.stringify(process.env.VERDA_API_URL ?? '')} };\n`,
);

// the web view is the launch screen's colour until the page has drawn, so it flows into the start animation
const capConfig = join(main, 'assets/capacitor.config.json');
writeFileSync(capConfig, `${JSON.stringify({ ...JSON.parse(readFileSync(capConfig, 'utf8')), backgroundColor: NIGHT }, null, '\t')}\n`);

/* ───────────── Verda's own native code: MainActivity and the home-screen widget ───────────── */

cpSync(join(mobile, 'native/java'), join(main, 'java'), { recursive: true });
cpSync(join(mobile, 'native/res'), res, { recursive: true });

/* ───────────── manifest ───────────── */

const PERMISSIONS = `    <!-- Verda: calls, voice and video messages, photos, location sharing, vibration -->
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
    <uses-permission android:name="android.permission.VIBRATE" />
    <uses-feature android:name="android.hardware.camera" android:required="false" />
    <uses-feature android:name="android.hardware.microphone" android:required="false" />
    <uses-feature android:name="android.hardware.location" android:required="false" />
    <uses-feature android:name="android.hardware.location.gps" android:required="false" />
`;

// the home-screen widget with the latest chats and calls (native/java/app/verda/messenger)
const WIDGET = `        <receiver android:name=".VerdaWidgetProvider" android:exported="false" android:label="@string/widget_name">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data android:name="android.appwidget.provider" android:resource="@xml/verda_widget" />
        </receiver>
        <service android:name=".VerdaWidgetService" android:exported="false" android:permission="android.permission.BIND_REMOTEVIEWS" />
`;

// the address book, to show which contacts use Verda (asked for in the app; notifications come with their plugin)
const CONTACTS_PERMISSION = `    <uses-permission android:name="android.permission.READ_CONTACTS" />
`;

// Pushes while the app is closed (Firebase, started from the server's settings: no google-services.json) and the
// incoming call screen over the lock screen (native/java/app/verda/messenger/VerdaPush.java)
const PUSH_PERMISSIONS = `    <uses-permission android:name="android.permission.USE_FULL_SCREEN_INTENT" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />
`;
const PUSH = `        <service android:name=".VerdaMessagingService" android:exported="false">
            <intent-filter>
                <action android:name="com.google.firebase.MESSAGING_EVENT" />
            </intent-filter>
        </service>
        <activity
            android:name=".IncomingCallActivity"
            android:exported="false"
            android:theme="@style/VerdaCallTheme"
            android:launchMode="singleTask"
            android:taskAffinity="app.verda.messenger.call"
            android:excludeFromRecents="true"
            android:showWhenLocked="true"
            android:turnScreenOn="true"
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|smallestScreenSize|screenLayout|uiMode|density" />
        <receiver android:name=".CallActionReceiver" android:exported="false" />
        <meta-data android:name="com.google.firebase.messaging.default_notification_icon" android:resource="@drawable/ic_stat_verda" />
        <meta-data android:name="com.google.firebase.messaging.default_notification_color" android:resource="@color/verda_brand" />
        <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id" android:value="messages" />
`;

edit(join(main, 'AndroidManifest.xml'), (s, anchor) => {
  if (!s.includes('android.permission.CAMERA')) s = s.replace(anchor('</manifest>'), `${PERMISSIONS}</manifest>`);
  if (!s.includes('android.permission.READ_CONTACTS')) s = s.replace(anchor('</manifest>'), `${CONTACTS_PERMISSION}</manifest>`);
  if (!s.includes('VerdaWidgetProvider')) s = s.replace(anchor('    </application>'), `${WIDGET}    </application>`);
  if (!s.includes('USE_FULL_SCREEN_INTENT')) s = s.replace(anchor('</manifest>'), `${PUSH_PERMISSIONS}</manifest>`);
  if (!s.includes('VerdaMessagingService')) s = s.replace(anchor('    </application>'), `${PUSH}    </application>`);
  if (!s.includes('.VerdaApplication')) s = s.replace(anchor('<application\n'), '<application\n        android:name=".VerdaApplication"\n');
  if (!s.includes('android:allowBackup="false"')) {
    // The private keys stay out of Android's cloud backup (Verda has its own encrypted backup). Servers in the
    // local network usually run without a certificate, so plain http is allowed: the user chooses the server.
    s = s.replace(anchor('android:allowBackup="true"'), 'android:allowBackup="false"\n        android:usesCleartextTraffic="true"');
  }
  if (!s.includes('windowSoftInputMode')) {
    s = s.replace(anchor('android:launchMode="singleTask"'), 'android:launchMode="singleTask"\n            android:windowSoftInputMode="adjustResize"');
  }
  return s;
});

/* ───────────── version, packaging ───────────── */

const [major = 0, minor = 0, patch = 0] = version.split('.').map((n) => parseInt(n, 10) || 0);
edit(join(android, 'app/build.gradle'), (s, anchor) => {
  s = s.replace(/versionCode \d+/, `versionCode ${major * 10000 + minor * 100 + patch}`).replace(/versionName "[^"]*"/, `versionName "${version}"`);
  // source maps of the web build don't need to ship in the app
  if (!s.includes('!*.map')) s = s.replace(anchor(":!*~'"), ":!*~:!*.map'");
  // Firebase Cloud Messaging: pushes while the app is closed (VerdaMessagingService)
  if (!s.includes('firebase-messaging')) {
    s = s.replace(
      anchor("    implementation project(':capacitor-android')\n"),
      `    implementation project(':capacitor-android')
    implementation platform('com.google.firebase:firebase-bom:35.2.0')
    implementation 'com.google.firebase:firebase-messaging'
`,
    );
  }
  // release signing from the environment (apk --release); unsigned without it
  if (!s.includes('signingConfigs.verda')) {
    s = s.replace(
      anchor('    buildTypes {\n        release {\n'),
      `    signingConfigs {
        verda {
            storeFile System.getenv('VERDA_KEYSTORE') ? file(System.getenv('VERDA_KEYSTORE')) : null
            storePassword System.getenv('VERDA_KEYSTORE_PASSWORD')
            keyAlias System.getenv('VERDA_KEY_ALIAS')
            keyPassword System.getenv('VERDA_KEY_PASSWORD')
        }
    }
    buildTypes {
        release {
            if (System.getenv('VERDA_KEYSTORE')) signingConfig signingConfigs.verda
`,
    );
  }
  return s;
});

/* ───────────── icons and splash screen (from the web client's logo) ───────────── */

const DENSITIES = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
const logo = readFileSync(join(web, 'public/logo.svg'), 'utf8');
const defs = logo.match(/<defs>[\s\S]*<\/defs>/)?.[0] ?? fail('public/logo.svg: gradient <defs> not found');
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${body}</svg>`;
const roundLogo = logo.replace(/<rect [^>]*\/>/, '<circle cx="256" cy="256" r="256" fill="url(#vg)"/>');
// white speech bubble with the leaf cut out: foreground of the adaptive icon and the monochrome (themed) icon
const mono = readFileSync(join(web, 'public/logo-mono.svg'), 'utf8').replace('fill="#000"', 'fill="#fff"');
const gradient = svg(`${defs}<rect width="512" height="512" fill="url(#vg)"/>`);
// layers of the adaptive icon, and both as one picture for Android 7 (square with round corners, and round)
const art = (name) => readFileSync(join(mobile, `art/newyear-${name}.svg`), 'utf8');
const background = newYearIcon ? art('background') : gradient;
const foreground = newYearIcon ? art('foreground') : mono;
const inner = (source) => source.replace(/^<svg[^>]*>|<\/svg>\s*$/g, '');
const merged = (radius) => svg(`<clipPath id="shape"><rect width="512" height="512" rx="${radius}"/></clipPath><g clip-path="url(#shape)">${inner(background)}${inner(foreground)}</g>`);
const square = newYearIcon ? merged(124) : logo;
const round = newYearIcon ? merged(256) : roundLogo;

const render = (source, size) => sharp(Buffer.from(source), { density: 300 }).resize(size, size).png().toBuffer();
/** `inner` px of artwork centered on a transparent `size` px canvas */
const padded = async (source, size, inner) =>
  sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: await render(source, inner), gravity: 'center' }])
    .png()
    .toBuffer();

for (const [density, f] of Object.entries(DENSITIES)) {
  const mipmap = (name) => join(res, `mipmap-${density}`, name);
  mkdirSync(dirname(mipmap('x')), { recursive: true });
  writeFileSync(mipmap('ic_launcher.png'), await render(square, Math.round(48 * f)));
  writeFileSync(mipmap('ic_launcher_round.png'), await render(round, Math.round(48 * f)));
  writeFileSync(mipmap('ic_launcher_background.png'), await render(background, Math.round(108 * f)));
  // launchers show 72dp of the 108dp layers: the glyph keeps the proportion it has in the logo
  writeFileSync(mipmap('ic_launcher_foreground.png'), await padded(foreground, Math.round(108 * f), Math.round(72 * f)));
  writeFileSync(mipmap('ic_launcher_monochrome.png'), await padded(mono, Math.round(108 * f), Math.round(72 * f)));
  mkdirSync(join(res, `drawable-${density}`), { recursive: true });
  writeFileSync(join(res, `drawable-${density}`, 'splash_logo.png'), await render(logo, Math.round(96 * f)));
}

// small icon of notifications (white silhouette; Android tints it): the speech bubble of the logo
const glyphPath = readFileSync(join(web, 'public/logo-mono.svg'), 'utf8').match(/ d="([^"]+)"/)?.[1] ?? fail('public/logo-mono.svg: path not found');
writeResource(
  'drawable/ic_stat_verda.xml',
  `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="512" android:viewportHeight="512">
    <path android:fillColor="#FFFFFFFF" android:pathData="${glyphPath}" />
</vector>
`,
);

// logo in the widget's header: the speech bubble on a brand-coloured circle
writeResource(
  'drawable/widget_logo.xml',
  `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="28dp" android:height="28dp" android:viewportWidth="512" android:viewportHeight="512">
    <path android:fillColor="#FF0F8F5F" android:pathData="M256,0A256,256 0,1 1,256 512A256,256 0,1 1,256 0Z" />
    <group android:scaleX="0.62" android:scaleY="0.62" android:translateX="97.28" android:translateY="97.28">
        <path android:fillColor="#FFFFFFFF" android:pathData="${glyphPath}" />
    </group>
</vector>
`,
);

const ADAPTIVE_ICON = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@mipmap/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>
</adaptive-icon>
`;
writeResource('mipmap-anydpi-v26/ic_launcher.xml', ADAPTIVE_ICON);
writeResource('mipmap-anydpi-v26/ic_launcher_round.xml', ADAPTIVE_ICON);

// colors of the web client (global.css): background light/dark, brand; the launch screen's (the start animation's)
const colors = (entries) => `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n${entries.map(([name, value]) => `    <color name="${name}">${value}</color>\n`).join('')}</resources>\n`;
writeResource('values/verda.xml', colors([['verda_brand', '#0f8f5f'], ['verda_background', '#f4f6f5'], ['verda_splash', NIGHT]]));
writeResource('values-night/verda.xml', colors([['verda_background', '#0a0f10'], ['verda_splash', NIGHT]]));

// Splash screen before Android 12: logo on the launch screen's colour, in place of the template's Capacitor images
for (const dir of readdirSync(res).filter((d) => d.startsWith('drawable'))) {
  if (existsSync(join(res, dir, 'splash.png'))) rmSync(join(res, dir, 'splash.png'));
  if (dir !== 'drawable' && readdirSync(join(res, dir)).length === 0) rmSync(join(res, dir), { recursive: true });
}
writeResource(
  'drawable/splash.xml',
  `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@color/verda_splash" />
    <item android:width="96dp" android:height="96dp" android:gravity="center" android:drawable="@drawable/splash_logo" />
</layer-list>
`,
);

// Android 12+ draws the splash screen itself: icon on the brand color, background as in the start animation
edit(join(res, 'values/styles.xml'), (s, anchor) => {
  anchor('<style name="AppTheme.NoActionBarLaunch"');
  return s.replace(
    /<style name="AppTheme\.NoActionBarLaunch"[\s\S]*?<\/style>/,
    `<style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="android:background">@drawable/splash</item>
        <item name="windowSplashScreenBackground">@color/verda_splash</item>
        <item name="windowSplashScreenAnimatedIcon">@mipmap/ic_launcher_foreground</item>
        <item name="windowSplashScreenIconBackgroundColor">@color/${newYearIcon ? 'verda_splash' : 'verda_brand'}</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
    </style>`,
  );
});

console.log(`✔ android/ ready (Verda ${version}${newYearIcon ? ', New Year icon' : ''}${process.env.VERDA_API_URL ? `, server ${process.env.VERDA_API_URL}` : ', server chosen on first start'})`);

/* ───────────── APK ───────────── */

if (command === 'apk') {
  if (!process.env.ANDROID_HOME && !process.env.ANDROID_SDK_ROOT && !existsSync(join(android, 'local.properties'))) {
    fail('Android SDK not found: set ANDROID_HOME');
  }
  const env = {};
  if (release) {
    const missing = ['VERDA_KEYSTORE', 'VERDA_KEYSTORE_PASSWORD', 'VERDA_KEY_ALIAS', 'VERDA_KEY_PASSWORD'].filter((k) => !process.env[k]);
    if (missing.length) fail(`--release needs ${missing.join(', ')}`);
    // build.gradle reads the signing settings from the environment (keeps the passwords out of the process list).
    // A relative keystore path counts from where the command was typed (pnpm runs the script in apps/mobile).
    env.VERDA_KEYSTORE = resolve(process.env.INIT_CWD ?? process.cwd(), process.env.VERDA_KEYSTORE);
  }
  run(windows ? 'gradlew.bat' : './gradlew', [release ? 'assembleRelease' : 'assembleDebug', '--console=plain'], android, env);
  const built = join(android, 'app/build/outputs/apk', release ? 'release/app-release.apk' : 'debug/app-debug.apk');
  const target = join(mobile, 'dist', `verda-${version}${release ? '' : '-debug'}.apk`);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(built, target);
  console.log(`✔ ${target}`);
}
