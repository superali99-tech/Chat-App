import { randomBytes } from 'node:crypto';

const env = process.env;
const bool = (v: string | undefined, d = false) => (v === undefined ? d : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()));
const num = (v: string | undefined, d: number) => (v === undefined || v === '' ? d : Number(v));
const list = (v: string | undefined) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);

const isProd = env.NODE_ENV === 'production';

/**
 * TRUST_PROXY: false | true (trust every hop – only if nothing can reach the server directly) | comma separated
 * proxy addresses/CIDRs or presets (loopback, linklocal, uniquelocal). Decides which client IP the rate limits see:
 * a too broad value lets clients pick their own IP with X-Forwarded-For. (Fastify ignores plain hop counts.)
 */
export function parseTrustProxy(v: string | undefined): boolean | string[] {
  const s = (v ?? '').trim().toLowerCase();
  if (!s || ['0', 'false', 'no', 'off'].includes(s)) return false;
  if (['1', 'true', 'yes', 'on'].includes(s)) return true;
  return list(s);
}

function secret(name: string): string {
  const v = env[name];
  if (v && v.length >= 32) return v;
  if (isProd) throw new Error(`${name} must be set to a random value of at least 32 characters in production`);
  // dev fallback: stable per process start (tokens become invalid after restart)
  return v || randomBytes(32).toString('hex');
}

export const config = {
  isProd,
  env: env.NODE_ENV ?? 'development',
  appName: env.APP_NAME ?? 'Verda',
  version: env.APP_VERSION ?? '1.0.0',
  port: num(env.PORT, 4000),
  host: env.HOST ?? '0.0.0.0',
  /** public URL of the web client (links in invites, call links, QR codes) */
  publicUrl: (env.PUBLIC_URL ?? 'http://localhost:5173').replace(/\/$/, ''),
  /** public URL of this API (used for media URLs) */
  apiUrl: (env.API_URL ?? `http://localhost:${num(env.PORT, 4000)}`).replace(/\/$/, ''),
  corsOrigins: list(env.CORS_ORIGINS).length ? list(env.CORS_ORIGINS) : ['http://localhost:5173', 'http://localhost:4173', 'capacitor://localhost', 'https://localhost', 'http://localhost', 'app://verda'],
  trustProxy: parseTrustProxy(env.TRUST_PROXY),

  databaseUrl: env.DATABASE_URL ?? 'postgres://verda:verda@localhost:5432/verda',
  redisUrl: env.REDIS_URL ?? 'redis://localhost:6379',

  jwtSecret: secret('JWT_SECRET'),
  otpPepper: secret('OTP_PEPPER'),
  accessTokenTtlSec: num(env.ACCESS_TOKEN_TTL_SEC, 15 * 60),
  refreshTokenTtlDays: num(env.REFRESH_TOKEN_TTL_DAYS, 90),

  sms: {
    /** 'twilio' | 'console'. 'console' logs codes to the server log (development only!) */
    provider: (env.SMS_PROVIDER ?? 'console') as 'twilio' | 'console',
    twilioAccountSid: env.TWILIO_ACCOUNT_SID ?? '',
    twilioAuthToken: env.TWILIO_AUTH_TOKEN ?? '',
    twilioFrom: env.TWILIO_FROM ?? '',
    twilioMessagingServiceSid: env.TWILIO_MESSAGING_SERVICE_SID ?? '',
    /** expose the code in the API response — only allowed outside production */
    exposeDevCode: !isProd && bool(env.SMS_DEV_EXPOSE_CODE, true),
  },

  mail: {
    smtpUrl: env.SMTP_URL ?? '',
    from: env.MAIL_FROM ?? 'Verda <no-reply@localhost>',
  },

  webauthn: {
    rpId: env.WEBAUTHN_RP_ID ?? 'localhost',
    rpName: env.WEBAUTHN_RP_NAME ?? 'Verda',
    origins: list(env.WEBAUTHN_ORIGINS).length ? list(env.WEBAUTHN_ORIGINS) : ['http://localhost:5173', 'http://localhost:4173'],
  },

  storage: {
    driver: (env.STORAGE_DRIVER ?? 'local') as 'local' | 's3',
    localDir: env.STORAGE_DIR ?? './storage',
    s3Endpoint: env.S3_ENDPOINT ?? '',
    s3Region: env.S3_REGION ?? 'us-east-1',
    s3Bucket: env.S3_BUCKET ?? 'verda',
    s3AccessKey: env.S3_ACCESS_KEY ?? '',
    s3SecretKey: env.S3_SECRET_KEY ?? '',
    s3ForcePathStyle: bool(env.S3_FORCE_PATH_STYLE, true),
    maxUploadBytes: num(env.MEDIA_MAX_BYTES, 256 * 1024 * 1024),
    e2eeRetentionDays: num(env.MEDIA_RETENTION_DAYS, 30),
  },

  turn: {
    stunUrls: list(env.STUN_URLS).length ? list(env.STUN_URLS) : ['stun:stun.l.google.com:19302'],
    turnUrls: list(env.TURN_URLS),
    /** coturn "static-auth-secret" (use-auth-secret / REST API credentials) */
    turnSecret: env.TURN_SECRET ?? '',
    ttlSec: num(env.TURN_TTL_SEC, 6 * 3600),
  },
  calls: {
    maxParticipants: num(env.CALL_MAX_PARTICIPANTS, 32),
    ringTimeoutSec: num(env.CALL_RING_TIMEOUT_SEC, 45),
  },

  push: {
    vapidPublicKey: env.VAPID_PUBLIC_KEY ?? '',
    vapidPrivateKey: env.VAPID_PRIVATE_KEY ?? '',
    vapidSubject: env.VAPID_SUBJECT ?? 'mailto:admin@localhost',
    /** Firebase service account JSON (stringified) for FCM HTTP v1 */
    fcmServiceAccount: env.FCM_SERVICE_ACCOUNT_JSON ?? '',
    apnsKeyP8: env.APNS_KEY_P8 ?? '',
    apnsKeyId: env.APNS_KEY_ID ?? '',
    apnsTeamId: env.APNS_TEAM_ID ?? '',
    apnsBundleId: env.APNS_BUNDLE_ID ?? 'app.verda.messenger',
    apnsProduction: bool(env.APNS_PRODUCTION, false),
  },

  ai: {
    apiKeyConfigured: !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN),
    model: env.AI_MODEL ?? 'claude-opus-5-5',
    dailyRequestLimit: num(env.AI_DAILY_LIMIT, 200),
    webSearch: bool(env.AI_WEB_SEARCH, true),
    /** low | medium | high | xhigh | max – 'low' keeps chat answers fast and cheap */
    effort: (env.AI_EFFORT ?? 'low') as 'low' | 'medium' | 'high' | 'xhigh' | 'max',
    /** server-side refusal fallbacks (Claude API beta). Set AI_FALLBACKS=off for models/platforms without support. */
    fallbacks: (env.AI_FALLBACKS ?? 'default') !== 'off',
    /** minimum age for the AI assistant without guardian approval (GDPR Art. 8: 16 in Germany) */
    minAge: num(env.AI_MIN_AGE, 16),
  },

  gif: {
    giphyApiKey: env.GIPHY_API_KEY ?? '',
  },

  stripe: {
    secretKey: env.STRIPE_SECRET_KEY ?? '',
    webhookSecret: env.STRIPE_WEBHOOK_SECRET ?? '',
  },

  admin: {
    /** phone numbers that are promoted to superadmin on registration/login */
    bootstrapPhones: list(env.ADMIN_PHONES),
  },

  limits: {
    messagesPerMinute: num(env.LIMIT_MESSAGES_PER_MIN, 120),
    newAccountDirectChatsPerDay: num(env.LIMIT_NEW_ACCOUNT_CHATS_PER_DAY, 30),
    reportsToAutoRestrict: num(env.AUTO_RESTRICT_REPORTS, 5),
  },
};

export type Config = typeof config;
