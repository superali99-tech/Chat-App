/**
 * Android/iOS app (Capacitor): integration with the system UI.
 * Loaded on demand inside the apps only (see isNativeApp), so the web build does not carry it.
 */
import { SystemBars, SystemBarsStyle } from '@capacitor/core';
import { App } from '@capacitor/app';

/** Layers that close on Escape: dialogs, menus, media and status viewers. */
const DISMISSABLE = '.overlay, .menu, .viewer, .story[role="dialog"]';

export function initNativeApp() {
  // Back button: close what is open, else go back, else move the app to the background like other messengers do
  void App.addListener('backButton', ({ canGoBack }) => {
    if (document.querySelector(DISMISSABLE)) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    else if (canGoBack) history.back();
    else void App.minimizeApp();
  });
}

/** Status and navigation bar icons follow the app's theme rather than the system's. */
export function setSystemBarStyle(dark: boolean) {
  void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
}
