'use strict';
/**
 * Pure helpers of the desktop shell (no Electron imports, unit tested in test/serve.test.cjs):
 * serving the bundled web app from app://verda, the runtime configuration and deep links.
 */
const path = require('node:path');
const fs = require('node:fs');

const APP_SCHEME = 'app';
const APP_HOST = 'verda';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
};

function mimeFor(file) {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

/**
 * Maps a request path to a file inside `root`. Unknown paths without a file extension are client-side
 * routes and get index.html; anything outside `root` (path traversal) is refused with null.
 */
function resolveAppFile(root, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname || '/');
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const base = path.resolve(root);
  const target = path.resolve(base, `.${path.posix.normalize(`/${decoded}`)}`);
  if (target !== base && !target.startsWith(base + path.sep)) return null;
  try {
    if (fs.statSync(target).isFile()) return target;
  } catch {
    /* not a file */
  }
  if (path.extname(decoded)) return null;
  const index = path.join(base, 'index.html');
  return fs.existsSync(index) ? index : null;
}

/** Content of /runtime-config.js (read by the web app before it starts, see apps/web/src/lib/config.ts). */
function runtimeConfigScript(cfg) {
  const apiUrl = typeof cfg?.apiUrl === 'string' ? cfg.apiUrl.trim().replace(/\/+$/, '') : '';
  return `window.__VERDA_CONFIG__ = ${JSON.stringify({ apiUrl })};\n`;
}

/**
 * Content-Security-Policy of the bundled app (the rules of infra/nginx/security-headers.conf) plus the
 * configured API server, which may also be a plain http address during development.
 * script-src 'self': no inline or foreign scripts that could read the end-to-end keys.
 */
function contentSecurityPolicy(cfg) {
  const api = [];
  try {
    const u = new URL(cfg?.apiUrl);
    if (u.protocol === 'http:' || u.protocol === 'https:') api.push(u.origin, `${u.protocol === 'https:' ? 'wss' : 'ws'}://${u.host}`);
  } catch {
    /* no API server configured */
  }
  const src = (...list) => list.filter(Boolean).join(' ');
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    `img-src ${src("'self'", 'data:', 'blob:', 'https:', api[0])}`,
    `media-src ${src("'self'", 'data:', 'blob:', 'https:', api[0])}`,
    `connect-src ${src("'self'", 'https:', 'wss:', 'blob:', 'data:', ...api)}`,
    "font-src 'self' data:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

/** Merges config sources: bundled defaults < user config file < environment. */
function mergeConfig(...sources) {
  const out = {};
  for (const s of sources) if (s && typeof s === 'object') for (const [k, v] of Object.entries(s)) if (v !== undefined && v !== null && v !== '') out[k] = v;
  return out;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** verda://join/abc or https://host/join/abc → "/join/abc" (only paths the app knows). */
function appPathFromUrl(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const raw = u.protocol === 'verda:' ? `/${u.host}${u.pathname}` : u.pathname;
  const p = raw.replace(/\/+$/, '') || '/';
  if (!/^\/(join|community|c|u|call|chats|channels|communities|settings)(\/|$)/.test(p)) return null;
  if (!/^[\w\-/.~%]+$/.test(p)) return null;
  return p + (u.search || '');
}

/** Is this URL served by the app itself (bundled build or the development server)? */
function isAppUrl(url, devUrl) {
  if (typeof url !== 'string' || !url) return false;
  try {
    const u = new URL(url);
    if (`${u.protocol}//${u.host}` === APP_ORIGIN) return true;
    if (devUrl) return u.origin === new URL(devUrl).origin;
  } catch {
    /* invalid */
  }
  return false;
}

/** Links that may be handed to the operating system (browser, mail, phone). */
function isExternalUrl(url) {
  return /^(https?:|mailto:|tel:)/i.test(String(url || ''));
}

module.exports = { APP_SCHEME, APP_HOST, APP_ORIGIN, mimeFor, resolveAppFile, runtimeConfigScript, contentSecurityPolicy, mergeConfig, readJson, appPathFromUrl, isAppUrl, isExternalUrl };
