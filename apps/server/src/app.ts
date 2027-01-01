import Fastify, { FastifyError } from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { ZodError } from 'zod';
import { config } from './config.js';
import { HttpError } from './lib/http.js';
import { redis } from './lib/redis.js';
import { one, q } from './db.js';
import { maintenanceState, optionalAuth } from './lib/auth.js';
import authRoutes from './modules/auth.js';
import accountRoutes, { linkRoutes } from './modules/account.js';
import keyRoutes from './modules/keys.js';
import socialRoutes from './modules/social.js';
import chatRoutes from './modules/chats.js';
import mediaRoutes from './modules/media.js';
import pushRoutes, { fcmSetup, pushStatus, vapidKeys } from './modules/push.js';
import businessRoutes from './modules/business.js';
import callRoutes from './modules/calls.js';
import statusRoutes from './modules/status.js';
import channelRoutes from './modules/channels.js';
import communityRoutes from './modules/communities.js';
import aiRoutes, { aiAvailable } from './modules/ai.js';
import adminRoutes from './modules/admin.js';
import supportRoutes from './modules/support.js';
import utilRoutes from './modules/util.js';
import backupRoutes from './modules/backups.js';
import plusRoutes from './modules/plus.js';
import scheduledRoutes from './modules/scheduled.js';
import adventRoutes from './modules/advent.js';
import spacesRoutes from './modules/spaces.js';
import spaceMessageRoutes from './modules/spaceMessages.js';
import { latestAppRelease } from './lib/appRelease.js';
import { PIN_LIMIT, plusOffer, shop } from './lib/plus.js';
import { flagsFor } from './lib/features.js';

export async function buildApp() {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? (config.isProd ? 'info' : 'info'),
      redact: ['req.headers.authorization', 'req.headers["x-ai-key"]', 'req.body.code', 'req.body.pin', 'req.body.refreshToken'],
      ...(config.isProd ? {} : { transport: undefined }),
    },
    trustProxy: config.publicWeb ? (_address, hop) => hop < 2 : config.trustProxy,
    bodyLimit: 8 * 1024 * 1024,
  });

  await app.register(helmet, { contentSecurityPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } });
  await app.register(cors, {
    origin: (origin, cb) => cb(null, !origin || config.corsOrigins.includes(origin) || config.corsOrigins.includes('*')),
    credentials: true,
    // @fastify/cors only allows GET, HEAD and POST unless told otherwise; the API also uses PUT, PATCH and DELETE
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    maxAge: 600,
  });
  await app.register(rateLimit, { global: true, max: 1200, timeWindow: '1 minute', redis, nameSpace: 'rl-http:' });
  await app.register(multipart, { limits: { fileSize: config.storage.maxUploadBytes, files: 1 } });
  await app.register(swagger, {
    openapi: {
      info: { title: `${config.appName} API`, version: config.version, description: 'REST API. Realtime messaging uses Socket.IO (see docs/API.md).' },
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } },
      security: [{ bearer: [] }],
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  // tag every route by its first path segment for the API docs
  app.addHook('onRoute', (r) => {
    const tag = r.url.split('/')[1] || 'root';
    r.schema = { ...(r.schema ?? {}), tags: [tag], summary: r.config?.summary ?? (r.schema as any)?.summary };
  });

  app.setErrorHandler((err: FastifyError | HttpError | ZodError, req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.code, message: err.message, details: err.details });
    if (err instanceof ZodError) return reply.status(400).send({ error: 'validation_error', message: err.issues.map((i) => i.message).join('; ') });
    const fe = err as FastifyError;
    if (fe.statusCode && fe.statusCode < 500) return reply.status(fe.statusCode).send({ error: fe.code ?? 'error', message: fe.message });
    req.log.error(err);
    return reply.status(500).send({ error: 'internal', message: 'Interner Serverfehler' });
  });

  app.get('/health', async () => {
    await one('SELECT 1');
    await redis.ping();
    return { ok: true, version: config.version, ...(config.commit ? { commit: config.commit } : {}) };
  });

  /** Public client configuration: feature flags, maintenance, announcements, push keys. */
  app.get('/config', { preHandler: optionalAuth }, async (req) => {
    const flags = await flagsFor(req.auth?.sub);
    const announcements = await q(
      `SELECT id, kind, title, body, version, url, created_at AS "createdAt" FROM announcements WHERE active AND (expires_at IS NULL OR expires_at > now()) ORDER BY created_at DESC LIMIT 5`,
    );
    const latest = await one(`SELECT version, body, url FROM announcements WHERE kind='update' AND active ORDER BY created_at DESC LIMIT 1`);
    return {
      appName: config.appName,
      version: config.version,
      latestVersion: latest?.version ?? config.version,
      /** the newest Android app (from APP_UPDATE_MANIFEST_URL), for "Neue Version herunterladen" */
      appRelease: await latestAppRelease(),
      plus: {
        enabled: config.plus.enabled,
        // what a new subscription costs now (price), without the offer (regularPrice), and the offer itself
        price: plusOffer().price,
        regularPrice: plusOffer().regularPrice,
        promo: plusOffer().promo,
        // a whole year, paid at once
        year: plusOffer().year,
        pins: PIN_LIMIT.plus,
        trialDays: config.plus.trialDays,
        // whether it can be bought, and how: 'direct' (at once, without a card) or 'card' (Stripe)
        ...shop(),
      },
      publicUrl: config.publicUrl,
      maintenance: await maintenanceState(),
      features: flags,
      announcements,
      integrations: {
        sms: config.sms.provider,
        smsLogin: config.sms.enabled,
        passkeySignup: config.publicWeb,
        signupCodeInApp: config.sms.provider === 'console' && config.sms.showSignupCode,
        loginCodeInApp: config.sms.provider === 'console' && config.sms.showLoginCode,
        ai: aiAvailable(),
        aiWebSearch: aiAvailable() && config.ai.webSearch,
        // the assistant with an API key of one's own, for people without Plus
        aiOwnKey: config.ai.ownKeys,
        gifs: !!config.gif.giphyApiKey,
        turn: config.turn.turnUrls.length > 0,
        push: await pushStatus(),
        payments: shop().payments,
        email: !!config.mail.smtpUrl,
        storage: config.storage.driver,
      },
      vapidPublicKey: (await vapidKeys()).publicKey,
      /** the Firebase project of this server, for push in the Android app (public values, as in google-services.json) */
      fcmClient: (await fcmSetup()).client,
      limits: { maxUploadBytes: config.storage.maxUploadBytes, maxGroupMembers: 1024, maxCallParticipants: config.calls.maxParticipants },
      webauthnRpId: config.webauthn.rpId,
    };
  });

  await app.register(authRoutes);
  await app.register(linkRoutes);
  await app.register(accountRoutes);
  await app.register(keyRoutes);
  await app.register(socialRoutes);
  await app.register(chatRoutes);
  await app.register(mediaRoutes);
  await app.register(pushRoutes);
  await app.register(businessRoutes);
  await app.register(callRoutes);
  await app.register(statusRoutes);
  await app.register(channelRoutes);
  await app.register(communityRoutes);
  await app.register(aiRoutes);
  await app.register(adminRoutes);
  await app.register(supportRoutes);
  await app.register(utilRoutes);
  await app.register(backupRoutes);
  await app.register(plusRoutes);
  await app.register(scheduledRoutes);
  await app.register(adventRoutes);
  await app.register(spacesRoutes);
  await app.register(spaceMessageRoutes);

  return app;
}
