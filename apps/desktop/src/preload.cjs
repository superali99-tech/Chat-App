'use strict';
/**
 * Preload (sandboxed, context isolated): the only bridge between the web app and the desktop shell.
 * The web app detects the desktop shell through `window.verdaDesktop` (apps/web/src/lib/config.ts, native.ts).
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('verdaDesktop', {
  platform: process.platform,
  /** unread count for the dock / taskbar badge and the tray tooltip */
  setBadge: (count) => ipcRenderer.send('verda:badge', Math.max(0, Math.floor(Number(count) || 0))),
  /** bring the window to the front (e.g. after a notification click) */
  focus: () => ipcRenderer.send('verda:focus'),
  /** app version and platform details */
  info: () => ipcRenderer.invoke('verda:info'),
});

// deep links (verda://…) and tray actions navigate inside the app
ipcRenderer.on('verda:navigate', (_event, path) => {
  if (typeof path === 'string' && path.startsWith('/')) window.dispatchEvent(new CustomEvent('verda:navigate', { detail: path }));
});
