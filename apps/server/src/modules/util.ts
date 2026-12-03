/**
 * Helpers that need a server because browsers cannot do them directly (CORS):
 *  - link previews: fetched by the SENDER's request, with SSRF protection; the preview (incl. a small
 *    thumbnail) is embedded into the end-to-end encrypted message, so recipients never contact the site.
 *    URLs are sent in the POST body and are not logged.
 *  - GIF search via Giphy (server-side API key) and a media proxy, so the user's IP is not exposed to Giphy.
 */
import type { FastifyInstance } from 'fastify';
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q } from '../db.js';
import { badRequest, notFound, parse, tooMany, unavailable } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { rateLimited, redis } from '../lib/redis.js';
import { requireFeature } from '../lib/features.js';

/* ───────────── SSRF protection ───────────── */

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224
    );
  }
  const v6 = ip.toLowerCase();
  if (v6.startsWith('::ffff:')) return isPrivateIp(v6.slice(7));
  return v6 === '::' || v6 === '::1' || v6.startsWith('fc') || v6.startsWith('fd') || v6.startsWith('fe8') || v6.startsWith('fe9') || v6.startsWith('fea') || v6.startsWith('feb') || v6.startsWith('ff');
}

/** DNS lookup that refuses private/internal addresses — checked at connect time (no DNS-rebinding window). */
const safeLookup: net.LookupFunction = (hostname, options, cb) => {
  dns.lookup(hostname, { ...(options as dns.LookupOptions), all: true }, (err, addresses) => {
    if (err) return (cb as any)(err);
    const list = addresses as dns.LookupAddress[];
    const bad = list.find((a) => isPrivateIp(a.address));
    if (bad || !list.length) return (cb as any)(new Error('blocked_address'));
    if ((options as any)?.all) return (cb as any)(null, list);
    (cb as any)(null, list[0].address, list[0].family);
  });
};

async function safeFetch(rawUrl: string, opts: { maxBytes: number; accept: string; timeoutMs?: number }, redirects = 0): Promise<{ body: Buffer; type: string; url: string }> {
  const url = new URL(rawUrl);
  if (!['http:', 'https:'].includes(url.protocol)) throw badRequest('unsupported_url');
  if (url.port && !['80', '443', '8080', '8443'].includes(url.port)) throw badRequest('unsupported_port');
  if (net.isIP(url.hostname) && isPrivateIp(url.hostname)) throw badRequest('blocked_address');
  const mod = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.get(
      url,
      {
        lookup: safeLookup,
        timeout: opts.timeoutMs ?? 6000,
        headers: {
          'User-Agent': `Mozilla/5.0 (compatible; ${config.appName}LinkPreview/1.0)`,
          Accept: opts.accept,
          'Accept-Language': 'de,en;q=0.8',
          'Accept-Encoding': 'identity',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          if (redirects >= 4) return reject(badRequest('too_many_redirects'));
          return resolve(safeFetch(new URL(res.headers.location, url).toString(), opts, redirects + 1));
        }
        if (status >= 400) {
          res.resume();
          return reject(notFound('fetch_failed'));
        }
        const chunks: Buffer[] = [];
        let n = 0;
        res.on('data', (c: Buffer) => {
          n += c.length;
          if (n > opts.maxBytes) {
            chunks.push(c.subarray(0, Math.max(0, opts.maxBytes - (n - c.length))));
            res.destroy();
            resolve({ body: Buffer.concat(chunks), type: String(res.headers['content-type'] ?? ''), url: url.toString() });
            return;
          }
          chunks.push(c);
        });
        res.on('end', () => resolve({ body: Buffer.concat(chunks), type: String(res.headers['content-type'] ?? ''), url: url.toString() }));
        res.on('error', reject);
      },
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => reject(e.message === 'blocked_address' ? badRequest('blocked_address') : notFound('fetch_failed')));
  });
}

/* ───────────── HTML meta extraction ───────────── */

const decodeEntities = (s: string) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));

function meta(html: string, keys: string[]): string | undefined {
  for (const k of keys) {
    const re = new RegExp(`<meta[^>]+(?:property|name)=["']${k.replace('.', '\\.')}["'][^>]*>`, 'i');
    const tag = html.match(re)?.[0];
    const content = tag?.match(/content=["']([^"']*)["']/i)?.[1] ?? tag?.match(/content=([^\s>]+)/i)?.[1];
    if (content) return decodeEntities(content).trim();
  }
  return undefined;
}

async function thumbnail(imageUrl: string): Promise<string | null> {
  try {
    const img = await safeFetch(imageUrl, { maxBytes: 5 * 1024 * 1024, accept: 'image/*' });
    if (!/^image\//.test(img.type) || img.type.includes('svg')) return null;
    const out = await sharp(img.body).rotate().resize(400, 400, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 65 }).toBuffer();
    return `data:image/jpeg;base64,${out.toString('base64')}`;
  } catch {
    return null;
  }
}

/* ───────────── routes ───────────── */

export default async function utilRoutes(app: FastifyInstance) {
  // public (used directly as <img>/<video> source, no auth header possible)
  /** Media proxy restricted to Giphy's CDN (keeps the user's IP private). */
  app.get('/util/gifs/media', { config: { summary: 'Public GIF media proxy (Giphy CDN only)' } }, async (req, reply) => {
    const { u } = parse(z.object({ u: z.string().url() }), req.query);
    const url = new URL(u);
    if (url.protocol !== 'https:' || !/^media\d?\.giphy\.com$/.test(url.hostname)) throw badRequest('host_not_allowed');
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!r.ok || !r.body) throw notFound();
    reply.header('Content-Type', r.headers.get('content-type') ?? 'application/octet-stream');
    reply.header('Cache-Control', 'public, max-age=86400');
    reply.header('Cross-Origin-Resource-Policy', 'cross-origin');
    return reply.send(Buffer.from(await r.arrayBuffer()));
  });

  await app.register(async (authed) => {
    authed.addHook('preHandler', requireAuth);

    authed.post('/util/link-preview', { config: { summary: 'Fetch title/description/thumbnail of a link (SSRF-protected, not logged)' } }, async (req) => {
      const { url } = parse(z.object({ url: z.string().url().max(2000) }), req.body);
      await requireFeature('link_previews', req.auth!.sub);
      if (await rateLimited(`lp:${req.auth!.sub}`, 120, 3600)) throw tooMany();
      const host = new URL(url).hostname.toLowerCase();
      const blocked = await one(`SELECT reason FROM blocked_domains WHERE $1 = domain OR $1 LIKE '%.' || domain LIMIT 1`, [host]);
      if (blocked) return { url, blocked: true, reason: blocked.reason || 'Als gefährlich gemeldete Website' };
      const cacheKey = `lp:${createHash('sha256').update(url).digest('base64url')}`;
      const cached = await redis.get(cacheKey);
      if (cached) return JSON.parse(cached);
      let page;
      try {
        page = await safeFetch(url, { maxBytes: 600 * 1024, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' });
      } catch {
        return { url, title: host, description: null, image: null, siteName: host };
      }
      let result: Record<string, unknown>;
      if (/^image\//.test(page.type)) {
        result = { url, title: host, description: null, siteName: host, image: await thumbnail(page.url) };
      } else {
        const html = page.body.toString('utf8');
        const title = meta(html, ['og:title', 'twitter:title']) ?? decodeEntities(html.match(/<title[^>]*>([^<]{1,300})<\/title>/i)?.[1]?.trim() ?? host);
        const description = meta(html, ['og:description', 'twitter:description', 'description']) ?? null;
        const siteName = meta(html, ['og:site_name']) ?? host;
        const imageRel = meta(html, ['og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']);
        const image = imageRel ? await thumbnail(new URL(imageRel, page.url).toString()) : null;
        result = { url, title: title.slice(0, 300), description: description?.slice(0, 500) ?? null, siteName: siteName.slice(0, 100), image };
      }
      await redis.set(cacheKey, JSON.stringify(result), 'EX', 6 * 3600);
      return result;
    });

    /* ── GIFs (Giphy) ── */
    const giphy = async (path: string, params: Record<string, string>) => {
      if (!config.gif.giphyApiKey) throw unavailable('gifs_not_configured', 'GIF-Suche ist nicht eingerichtet (GIPHY_API_KEY fehlt).');
      const u = new URL(`https://api.giphy.com/v1/gifs/${path}`);
      u.searchParams.set('api_key', config.gif.giphyApiKey);
      u.searchParams.set('rating', 'pg-13');
      for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
      const r = await fetch(u, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw unavailable('gif_provider_error');
      const data = (await r.json()) as any;
      return (data.data as any[]).map((g) => ({
        id: g.id,
        title: g.title,
        width: Number(g.images?.fixed_width?.width ?? 200),
        height: Number(g.images?.fixed_width?.height ?? 200),
        preview: `${config.apiUrl}/util/gifs/media?u=${encodeURIComponent(g.images?.fixed_width?.webp ?? g.images?.fixed_width?.url)}`,
        mp4: `${config.apiUrl}/util/gifs/media?u=${encodeURIComponent(g.images?.original?.mp4 ?? g.images?.fixed_width?.mp4)}`,
      }));
    };

    authed.get('/util/gifs/trending', async (req) => {
      await requireFeature('gifs', req.auth!.sub);
      const { lang } = parse(z.object({ lang: z.string().max(5).default('de') }), req.query);
      return giphy('trending', { limit: '30', lang });
    });

    authed.get('/util/gifs/search', async (req) => {
      const { q: term, lang, offset } = parse(z.object({ q: z.string().trim().min(1).max(80), lang: z.string().max(5).default('de'), offset: z.coerce.number().int().min(0).max(500).default(0) }), req.query);
      await requireFeature('gifs', req.auth!.sub);
      if (await rateLimited(`gif:${req.auth!.sub}`, 120, 3600)) throw tooMany();
      return giphy('search', { q: term, limit: '30', offset: String(offset), lang });
    });
  });
}

// exported for tests
export const __test = { isPrivateIp };
