import test from 'node:test';
import assert from 'node:assert/strict';
import { patchAndroidManifest, patchInfoPlist, ANDROID_PERMISSIONS, IOS_USAGE, appVersion, patchGradleVersion, patchXcodeVersion } from '../scripts/configure-native.mjs';

const manifest = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <application
        android:allowBackup="true"
        android:label="@string/app_name">

        <activity
            android:configChanges="orientation|keyboardHidden|keyboard|screenSize|locale|smallestScreenSize|screenLayout|uiMode|navigation"
            android:name=".MainActivity"
            android:label="@string/title_activity_main"
            android:launchMode="singleTask"
            android:exported="true">

            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>

        </activity>
    </application>

    <!-- Permissions -->

    <uses-permission android:name="android.permission.INTERNET" />
</manifest>
`;

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleDisplayName</key>
	<string>Verda</string>
	<key>UISupportedInterfaceOrientations</key>
	<array>
		<string>UIInterfaceOrientationPortrait</string>
	</array>
</dict>
</plist>
`;

test('android: permissions and deep links are added once', () => {
  const out = patchAndroidManifest(manifest);
  for (const p of ANDROID_PERMISSIONS) assert.equal(out.split(`android:name="${p}"`).length - 1, 1, p);
  assert.match(out, /<data android:scheme="verda" \/>[\s\S]*<\/intent-filter>\s*<\/activity>/);
  assert.ok(out.trim().endsWith('</manifest>'));
  assert.equal(patchAndroidManifest(out), out, 'idempotent');
});

test('ios: usage descriptions, background modes and url scheme are added once', () => {
  const out = patchInfoPlist(plist);
  for (const k of Object.keys(IOS_USAGE)) assert.equal(out.split(`<key>${k}</key>`).length - 1, 1, k);
  assert.match(out, /<key>UIBackgroundModes<\/key>\s*<array>\s*<string>audio<\/string>\s*<string>remote-notification<\/string>/);
  assert.match(out, /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>verda<\/string>/);
  assert.ok(out.trim().endsWith('</plist>'));
  assert.equal(patchInfoPlist(out), out, 'idempotent');
});

test('ios: existing background modes are extended', () => {
  const withModes = plist.replace('</dict>', '\t<key>UIBackgroundModes</key>\n\t<array>\n\t\t<string>fetch</string>\n\t</array>\n</dict>');
  const out = patchInfoPlist(withModes);
  assert.match(out, /<string>fetch<\/string>\s*<string>audio<\/string>\s*<string>remote-notification<\/string>/);
});

test('version and build number for the stores', () => {
  assert.deepEqual(appVersion({ VERDA_VERSION: 'v2.4.1', VERDA_BUILD_NUMBER: '57' }), { version: '2.4.1', build: 57 });
  assert.match(appVersion({}).version, /^\d+\.\d+\.\d+$/);
  assert.equal(appVersion({}).build, 1);
  assert.throws(() => appVersion({ VERDA_VERSION: '2.4' }), /invalid version/);
  assert.throws(() => appVersion({ VERDA_BUILD_NUMBER: '0' }), /invalid build number/);
  assert.throws(() => appVersion({ VERDA_BUILD_NUMBER: '1.5' }), /invalid build number/);

  const gradle = 'defaultConfig {\n        versionCode 1\n        versionName "1.0"\n    }';
  assert.equal(patchGradleVersion(gradle, { version: '2.4.1', build: 57 }), 'defaultConfig {\n        versionCode 57\n        versionName "2.4.1"\n    }');
  assert.throws(() => patchGradleVersion('android {}', { version: '1.0.0', build: 1 }), /versionCode/);

  const pbx = 'CURRENT_PROJECT_VERSION = 1;\nMARKETING_VERSION = 1.0;\nCURRENT_PROJECT_VERSION = 1;\nMARKETING_VERSION = 1.0;';
  const out = patchXcodeVersion(pbx, { version: '2.4.1', build: 57 });
  assert.equal(out.match(/MARKETING_VERSION = 2\.4\.1;/g).length, 2);
  assert.equal(out.match(/CURRENT_PROJECT_VERSION = 57;/g).length, 2);
  assert.throws(() => patchXcodeVersion('', { version: '1.0.0', build: 1 }), /MARKETING_VERSION/);
});
