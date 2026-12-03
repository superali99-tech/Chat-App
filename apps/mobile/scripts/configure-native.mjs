// Adds what Verda needs to the generated native projects (run after `cap add` / `cap sync`, idempotent):
//   Android: permissions (camera, microphone, notifications, location, Bluetooth headsets) and verda:// links
//   iOS: usage descriptions, background modes (calls, push) and verda:// links
//   node scripts/configure-native.mjs [android|ios]
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ANDROID_PERMISSIONS = [
  'android.permission.INTERNET',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.VIBRATE',
  'android.permission.WAKE_LOCK',
  'android.permission.BLUETOOTH_CONNECT',
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
];

const ANDROID_FEATURES = ['android.hardware.camera', 'android.hardware.microphone', 'android.hardware.location.gps'];

const DEEP_LINK_FILTER = `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="verda" />
            </intent-filter>
`;

export function patchAndroidManifest(xml) {
  let out = xml;
  const missing = [
    ...ANDROID_PERMISSIONS.filter((p) => !out.includes(`android:name="${p}"`)).map((p) => `    <uses-permission android:name="${p}" />`),
    ...ANDROID_FEATURES.filter((f) => !out.includes(`android:name="${f}"`)).map((f) => `    <uses-feature android:name="${f}" android:required="false" />`),
  ];
  if (missing.length) out = out.replace(/\n?<\/manifest>\s*$/, `\n${missing.join('\n')}\n</manifest>\n`);
  if (!out.includes('android:scheme="verda"')) {
    const main = out.search(/<activity[^>]*android:name="\.MainActivity"/);
    if (main < 0) throw new Error('MainActivity not found in AndroidManifest.xml');
    const end = out.indexOf('</activity>', main);
    out = `${out.slice(0, end).replace(/\s*$/, '')}\n${DEEP_LINK_FILTER}\n        ${out.slice(end)}`;
  }
  return out;
}

export const IOS_USAGE = {
  NSCameraUsageDescription: 'Verda benötigt die Kamera für Videoanrufe, Fotos und Videonachrichten.',
  NSMicrophoneUsageDescription: 'Verda benötigt das Mikrofon für Anrufe und Sprachnachrichten.',
  NSPhotoLibraryUsageDescription: 'Verda benötigt Zugriff auf deine Fotos, um Bilder und Videos zu senden.',
  NSPhotoLibraryAddUsageDescription: 'Verda speichert Bilder und Videos in deiner Mediathek, wenn du das möchtest.',
  NSLocationWhenInUseUsageDescription: 'Verda verwendet deinen Standort nur, wenn du ihn in einem Chat teilst.',
};

const IOS_BACKGROUND_MODES = ['audio', 'remote-notification'];

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Inserts before the closing tag of the root <dict>. */
function insertIntoRootDict(xml, fragment) {
  const i = xml.lastIndexOf('</dict>');
  if (i < 0) throw new Error('Info.plist: root <dict> not found');
  return `${xml.slice(0, i)}${fragment}${xml.slice(i)}`;
}

export function patchInfoPlist(xml) {
  let out = xml;
  for (const [key, text] of Object.entries(IOS_USAGE)) {
    if (!out.includes(`<key>${key}</key>`)) out = insertIntoRootDict(out, `\t<key>${key}</key>\n\t<string>${esc(text)}</string>\n`);
  }
  if (!out.includes('<key>UIBackgroundModes</key>')) {
    out = insertIntoRootDict(out, `\t<key>UIBackgroundModes</key>\n\t<array>\n${IOS_BACKGROUND_MODES.map((m) => `\t\t<string>${m}</string>\n`).join('')}\t</array>\n`);
  } else {
    const m = out.match(/<key>UIBackgroundModes<\/key>\s*<array>([\s\S]*?)<\/array>/);
    if (m) {
      const add = IOS_BACKGROUND_MODES.filter((x) => !m[1].includes(`<string>${x}</string>`));
      if (add.length) out = out.replace(m[0], m[0].replace('</array>', `${add.map((x) => `\t\t<string>${x}</string>\n`).join('')}\t</array>`));
    }
  }
  if (!/<string>verda<\/string>/.test(out)) {
    const entry = `\t\t<dict>\n\t\t\t<key>CFBundleURLName</key>\n\t\t\t<string>app.verda.messenger</string>\n\t\t\t<key>CFBundleURLSchemes</key>\n\t\t\t<array>\n\t\t\t\t<string>verda</string>\n\t\t\t</array>\n\t\t</dict>\n`;
    const m = out.match(/<key>CFBundleURLTypes<\/key>\s*<array>/);
    out = m ? out.replace(m[0], `${m[0]}\n${entry}`) : insertIntoRootDict(out, `\t<key>CFBundleURLTypes</key>\n\t<array>\n${entry}\t</array>\n`);
  }
  return out;
}

function patchFile(file, fn) {
  if (!existsSync(file)) return false;
  const before = readFileSync(file, 'utf8');
  const after = fn(before);
  if (after !== before) writeFileSync(file, after);
  console.log(`${after !== before ? 'updated' : 'unchanged'}: ${file}`);
  return true;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const which = process.argv[2];
  if (!which || which === 'android') {
    if (!patchFile(`${root}android/app/src/main/AndroidManifest.xml`, patchAndroidManifest) && which) console.error('android/ not found: run "pnpm add:android" first');
  }
  if (!which || which === 'ios') {
    if (!patchFile(`${root}ios/App/App/Info.plist`, patchInfoPlist) && which) console.error('ios/ not found: run "pnpm add:ios" first');
  }
}
