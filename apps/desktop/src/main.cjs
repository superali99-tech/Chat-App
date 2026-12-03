'use strict';
/**
 * Verda Desktop (Windows, macOS, Linux).
 *
 * Runs the same web app as the browser/PWA, served from the bundled build under app://verda
 * (a secure, standard origin: service worker, IndexedDB and WebRTC work as in a browser).
 * The renderer is sandboxed and context isolated; the preload script exposes a minimal API.
 *
 * Configuration (API server):
 *   1. environment variable VERDA_API_URL (e.g. https://chat.example.com/api)
 *   2. <userData>/config.json  { "apiUrl": "https://chat.example.com/api" }
 *   3. web/desktop-config.json written at build time (scripts/prepare-web.mjs)
 * Users can also pick a server on the sign-in screen ("Server").
 * Development: `electron . --dev-url=http://localhost:5173` (or VERDA_DEV_URL) loads the Vite dev server instead.
 */
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  clipboard,
  desktopCapturer,
  dialog,
  ipcMain,
  nativeImage,
  protocol,
  session,
  shell,
} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const {
  APP_SCHEME,
  APP_HOST,
  APP_ORIGIN,
  mimeFor,
  resolveAppFile,
  runtimeConfigScript,
  contentSecurityPolicy,
  mergeConfig,
  readJson,
  appPathFromUrl,
  isAppUrl,
  isExternalUrl,
} = require('./serve.cjs');

// only unpackaged development runs may load another address (never an installed app, e.g. via crafted arguments)
const DEV_URL = app.isPackaged ? '' : process.argv.find((a) => a.startsWith('--dev-url='))?.slice('--dev-url='.length) || process.env.VERDA_DEV_URL || '';
const WEB_DIR = path.join(__dirname, '..', 'web');
const ASSETS = path.join(__dirname, 'assets');
const isMac = process.platform === 'darwin';
const isWin = process.platform === 'win32';

/** @type {BrowserWindow | null} */
let win = null;
/** @type {Tray | null} */
let tray = null;
let quitting = false;
let loaded = false;
let badge = 0;
const pendingLinks = [];

protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, allowServiceWorkers: true, codeCache: true },
  },
]);

if (isWin) app.setAppUserModelId('app.verda.desktop');

// one instance only: a second start (e.g. a clicked verda:// link on Windows/Linux) is handed to the first
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    showWindow();
    const link = argv.find((a) => a.startsWith('verda://'));
    if (link) openLink(link);
  });
}

// deep links verda://join/…, verda://call/…
if (process.defaultApp && process.argv.length >= 2) app.setAsDefaultProtocolClient('verda', process.execPath, [path.resolve(process.argv[1])]);
else app.setAsDefaultProtocolClient('verda');
app.on('open-url', (e, url) => {
  e.preventDefault();
  openLink(url);
});

function loadConfig() {
  const env = { apiUrl: process.env.VERDA_API_URL };
  return mergeConfig(readJson(path.join(WEB_DIR, 'desktop-config.json')), readJson(path.join(app.getPath('userData'), 'config.json')), env);
}

function registerAppProtocol() {
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    if (url.host !== APP_HOST) return new Response('Not found', { status: 404 });
    const cfg = loadConfig();
    const secure = { 'content-security-policy': contentSecurityPolicy(cfg), 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
    if (url.pathname === '/runtime-config.js') {
      return new Response(runtimeConfigScript(cfg), { headers: { ...secure, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' } });
    }
    const file = resolveAppFile(WEB_DIR, url.pathname);
    if (!file) return new Response('Not found', { status: 404 });
    try {
      const body = await fs.promises.readFile(file);
      const headers = { ...secure, 'content-type': mimeFor(file) };
      if (path.basename(file) === 'index.html' || path.basename(file) === 'sw.js') headers['cache-control'] = 'no-cache';
      return new Response(body, { headers });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

/* ───────────── window ───────────── */

const stateFile = () => path.join(app.getPath('userData'), 'window-state.json');

function loadWindowState() {
  const s = readJson(stateFile());
  return s && Number.isFinite(s.width) && Number.isFinite(s.height) ? s : { width: 1200, height: 800 };
}

let saveTimer = null;
function saveWindowState() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    const b = win.getNormalBounds();
    fs.promises.writeFile(stateFile(), JSON.stringify({ ...b, maximized: win.isMaximized() })).catch(() => {});
  }, 400);
}

function createWindow() {
  const state = loadWindowState();
  win = new BrowserWindow({
    width: state.width,
    height: state.height,
    x: state.x,
    y: state.y,
    minWidth: 380,
    minHeight: 520,
    show: false,
    title: 'Verda',
    backgroundColor: '#0b1411',
    autoHideMenuBar: true,
    icon: path.join(ASSETS, 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: true,
      // keep the connection and incoming calls alive while the window is hidden in the tray
      backgroundThrottling: false,
    },
  });
  if (state.maximized) win.maximize();

  win.once('ready-to-show', () => {
    if (!process.argv.includes('--hidden')) win.show();
  });
  win.on('resize', saveWindowState);
  win.on('move', saveWindowState);
  win.on('focus', () => win?.flashFrame(false));
  win.on('close', (e) => {
    // closing the window keeps Verda running in the tray (macOS: in the dock) so messages and calls arrive
    if (!quitting && (isMac || tray)) {
      e.preventDefault();
      win.hide();
    }
  });
  win.on('closed', () => {
    win = null;
    loaded = false;
  });

  const wc = win.webContents;
  wc.setWindowOpenHandler(({ url }) => {
    if (isExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.on('will-navigate', (e, url) => {
    if (isAppUrl(url, DEV_URL)) return;
    e.preventDefault();
    if (isExternalUrl(url)) void shell.openExternal(url);
  });
  wc.on('did-finish-load', () => {
    loaded = true;
    while (pendingLinks.length) wc.send('verda:navigate', pendingLinks.shift());
  });
  wc.on('context-menu', (_e, params) => buildContextMenu(params).popup({ window: win }));

  void win.loadURL(DEV_URL || `${APP_ORIGIN}/`);
}

function showWindow() {
  if (!win) createWindow();
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function navigate(appPath) {
  if (win && loaded) win.webContents.send('verda:navigate', appPath);
  else pendingLinks.push(appPath);
}

function openLink(url) {
  const appPath = appPathFromUrl(url);
  showWindow();
  if (appPath) navigate(appPath);
}

/* ───────────── menus, tray, badge ───────────── */

function buildContextMenu(params) {
  const items = [];
  for (const s of (params.dictionarySuggestions || []).slice(0, 5)) items.push({ label: s, click: () => win?.webContents.replaceMisspelling(s) });
  if (params.misspelledWord) {
    items.push({ label: 'Zum Wörterbuch hinzufügen', click: () => win?.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) });
    items.push({ type: 'separator' });
  }
  if (params.isEditable) {
    items.push(
      { role: 'undo', label: 'Rückgängig' },
      { role: 'redo', label: 'Wiederholen' },
      { type: 'separator' },
      { role: 'cut', label: 'Ausschneiden' },
      { role: 'copy', label: 'Kopieren' },
      { role: 'paste', label: 'Einfügen' },
      { role: 'selectAll', label: 'Alles auswählen' },
    );
  } else if (params.selectionText) {
    items.push({ role: 'copy', label: 'Kopieren' });
  }
  if (params.linkURL && isExternalUrl(params.linkURL)) {
    if (items.length) items.push({ type: 'separator' });
    items.push({ label: 'Link im Browser öffnen', click: () => void shell.openExternal(params.linkURL) });
    items.push({ label: 'Link kopieren', click: () => clipboard.writeText(params.linkURL) });
  }
  if (!items.length) items.push({ label: 'Neu laden', click: () => win?.webContents.reload() });
  return Menu.buildFromTemplate(items);
}

function buildAppMenu() {
  const template = [
    ...(isMac ? [{ role: 'appMenu', label: 'Verda' }] : []),
    {
      label: 'Datei',
      submenu: [
        { label: 'Fenster anzeigen', accelerator: 'CmdOrCtrl+Shift+V', click: () => showWindow() },
        { type: 'separator' },
        isMac ? { role: 'close', label: 'Fenster schließen' } : { label: 'Beenden', accelerator: 'Ctrl+Q', click: () => quit() },
      ],
    },
    { role: 'editMenu', label: 'Bearbeiten' },
    {
      label: 'Ansicht',
      submenu: [
        { role: 'reload', label: 'Neu laden' },
        ...(app.isPackaged ? [] : [{ role: 'toggleDevTools', label: 'Entwicklertools' }]),
        { type: 'separator' },
        { role: 'resetZoom', label: 'Originalgröße' },
        { role: 'zoomIn', label: 'Vergrößern' },
        { role: 'zoomOut', label: 'Verkleinern' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Vollbild' },
      ],
    },
    { role: 'windowMenu', label: 'Fenster' },
    {
      role: 'help',
      label: 'Hilfe',
      submenu: [{ label: 'Hilfe und Feedback', click: () => (showWindow(), navigate('/settings/help')) }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function trayImage() {
  if (isMac) {
    const img = nativeImage.createFromPath(path.join(ASSETS, 'trayTemplate.png'));
    img.setTemplateImage(true);
    return img;
  }
  return nativeImage.createFromPath(path.join(ASSETS, 'tray.png'));
}

function buildTrayMenu() {
  const items = [
    { label: 'Verda öffnen', click: () => showWindow() },
    { label: 'Chats', click: () => (showWindow(), navigate('/chats')) },
    { label: 'Anrufe', click: () => (showWindow(), navigate('/calls')) },
    { type: 'separator' },
  ];
  if (!process.platform.startsWith('linux')) {
    items.push({
      label: 'Beim Anmelden starten',
      type: 'checkbox',
      checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--hidden'], openAsHidden: true }),
    });
    items.push({ type: 'separator' });
  }
  items.push({ label: 'Verda beenden', click: () => quit() });
  return Menu.buildFromTemplate(items);
}

function createTray() {
  try {
    tray = new Tray(trayImage());
  } catch {
    tray = null; // some Linux desktops have no tray: closing the window then quits
    return;
  }
  tray.setToolTip('Verda');
  tray.setContextMenu(buildTrayMenu());
  tray.on('click', () => (win?.isVisible() && win.isFocused() ? win.hide() : showWindow()));
}

function setBadge(count) {
  const prev = badge;
  badge = count;
  if (isMac || process.platform === 'linux') app.setBadgeCount(count);
  if (isWin && win) win.setOverlayIcon(count ? nativeImage.createFromPath(path.join(ASSETS, 'badge.png')) : null, count ? `${count} ungelesen` : '');
  tray?.setToolTip(count ? `Verda – ${count} ungelesen` : 'Verda');
  if (count > prev && win && !win.isFocused()) win.flashFrame(true);
}

function quit() {
  quitting = true;
  app.quit();
}

/* ───────────── permissions & screen sharing ───────────── */

const ALLOWED_PERMISSIONS = new Set(['media', 'notifications', 'clipboard-sanitized-write', 'clipboard-read', 'fullscreen', 'display-capture', 'speaker-selection']);

function setupSession() {
  const s = session.defaultSession;
  s.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(ALLOWED_PERMISSIONS.has(permission) && isAppUrl(details?.requestingUrl || wc.getURL(), DEV_URL));
  });
  s.setPermissionCheckHandler((_wc, permission, origin) => ALLOWED_PERMISSIONS.has(permission) && isAppUrl(origin, DEV_URL));
  s.setSpellCheckerLanguages(['de-DE', 'en-US'].filter((l) => s.availableSpellCheckerLanguages.includes(l)));

  // getDisplayMedia(): let the user choose a screen or window (macOS 15+: system picker)
  s.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
        const screens = sources.filter((x) => x.id.startsWith('screen:'));
        const windows = sources.filter((x) => x.id.startsWith('window:') && x.name && !/^Verda$/.test(x.name)).slice(0, 8);
        const choices = [...screens.map((x, i) => ({ src: x, label: screens.length > 1 ? `Bildschirm ${i + 1}` : 'Gesamter Bildschirm' })), ...windows.map((x) => ({ src: x, label: x.name.slice(0, 60) }))];
        if (!choices.length) return callback({});
        const { response } = await dialog.showMessageBox(win, {
          type: 'question',
          title: 'Bildschirm teilen',
          message: 'Was möchtest du teilen?',
          buttons: [...choices.map((c) => c.label), 'Abbrechen'],
          cancelId: choices.length,
          noLink: true,
        });
        if (response >= choices.length) return callback({});
        callback({ video: choices[response].src, ...(isWin ? { audio: 'loopback' } : {}) });
      } catch {
        callback({});
      }
    },
    { useSystemPicker: true },
  );
}

/* ───────────── IPC ───────────── */

function fromApp(event) {
  return isAppUrl(event.senderFrame?.url, DEV_URL);
}

ipcMain.on('verda:badge', (e, n) => fromApp(e) && setBadge(Number(n) || 0));
ipcMain.on('verda:focus', (e) => fromApp(e) && showWindow());
ipcMain.handle('verda:info', (e) => (fromApp(e) ? { version: app.getVersion(), platform: process.platform, arch: process.arch, electron: process.versions.electron } : null));

/* ───────────── lifecycle ───────────── */

app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (ev) => ev.preventDefault());
});

app.whenReady().then(() => {
  registerAppProtocol();
  setupSession();
  buildAppMenu();
  createWindow();
  createTray();
  const link = process.argv.find((a) => a.startsWith('verda://'));
  if (link) openLink(link);
  app.on('activate', () => showWindow());
});

app.on('before-quit', () => {
  quitting = true;
});

app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});
