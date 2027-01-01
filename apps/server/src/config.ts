import { randomBytes } from 'node:crypto';

const env = process.env;
const bool = (v: string | undefined, d = false) => (v === undefined ? d : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()));
const num = (v: string | undefined, d: number) => (v === undefined || v === '' ? d : Number(v));
const list = (v: string | undefined) => (v ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
/** an amount in cents as the app shows it: 249 → "2,49 €", 8000 → "80 €" */
export const euro = (cents: number) => `${Math.floor(cents / 100)}${cents % 100 ? ',' + String(cents % 100).padStart(2, '0') : ''} €`;
const plusPriceCents = num(env.PLUS_PRICE_CENTS, 2099);
const plusYearCents = num(env.PLUS_YEAR_PRICE_CENTS, 6999);
const businessFeeCents = num(env.BUSINESS_FEE_CENTS, 8000);

const isProd = env.NODE_ENV === 'production';
const publicWeb = bool(env.VERDA_PUBLIC_WEB);
const publicUrl = (env.PUBLIC_URL ?? env.RENDER_EXTERNAL_URL ?? 'http://localhost:5173').replace(/\/$/, '');
const publicOrigin = new URL(publicUrl);

/**
 * Origins the apps load their pages from: Capacitor on Android (https://localhost) and iOS, the desktop app.
 * They are the same on every installation, so every server must allow them. The API authenticates with
 * bearer tokens, not cookies, so a page on these origins gains nothing it couldn't do anyway.
 */
const APP_ORIGINS = ['https://localhost', 'capacitor://localhost', 'app://verda'];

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
  publicWeb,
  /** deployed git commit where the host provides it (Render) */
  commit: (env.RENDER_GIT_COMMIT ?? '').slice(0, 7),
  port: num(env.PORT, 4000),
  host: env.HOST ?? '0.0.0.0',
  /** public URL of the web client (links in invites, call links, QR codes) */
  publicUrl,
  /** public URL of this API (used for media URLs); on Render it defaults to the service's own URL */
  apiUrl: (env.API_URL ?? env.RENDER_EXTERNAL_URL ?? `http://localhost:${num(env.PORT, 4000)}`).replace(/\/$/, ''),
  /** web client origins; the apps' fixed origins (APP_ORIGINS) are allowed in addition */
  corsOrigins: [...new Set([...(list(env.CORS_ORIGINS).length ? list(env.CORS_ORIGINS) : ['http://localhost:5173', 'http://localhost:4173', 'http://localhost']), ...APP_ORIGINS, publicOrigin.origin])],
  trustProxy: bool(env.TRUST_PROXY, false),

  databaseUrl: env.DATABASE_URL ?? 'postgres://verda:verda@localhost:5432/verda',
  redisUrl: env.REDIS_URL ?? 'redis://localhost:6379',

  jwtSecret: secret('JWT_SECRET'),
  otpPepper: secret('OTP_PEPPER'),
  accessTokenTtlSec: num(env.ACCESS_TOKEN_TTL_SEC, 15 * 60),
  refreshTokenTtlDays: num(env.REFRESH_TOKEN_TTL_DAYS, 90),

  sms: {
    /** 'twilio' | 'console'. 'console' logs codes to the server log (development only!) */
    provider: (env.SMS_PROVIDER ?? 'console') as 'twilio' | 'console',
    enabled: !publicWeb || env.SMS_PROVIDER === 'twilio',
    twilioAccountSid: env.TWILIO_ACCOUNT_SID ?? '',
    twilioAuthToken: env.TWILIO_AUTH_TOKEN ?? '',
    twilioFrom: env.TWILIO_FROM ?? '',
    twilioMessagingServiceSid: env.TWILIO_MESSAGING_SERVICE_SID ?? '',
    /** expose the code in the API response — only allowed outside production */
    exposeDevCode: !publicWeb && !isProd && bool(env.SMS_DEV_EXPOSE_CODE, true),
    /** Private servers without SMS ('console'): a number that has no account yet gets its code in the app. */
    showSignupCode: !publicWeb && bool(env.SMS_SHOW_SIGNUP_CODE, false),
    /**
     * Private servers without SMS: logins to existing accounts get their code in the app too (on with
     * SMS_SHOW_SIGNUP_CODE unless set). Then anyone who knows a number and the server can sign in to that account;
     * only a two-step PIN still protects it. For trying Verda out: set SMS_SHOW_LOGIN_CODE=false, or set up SMS,
     * before others use the server.
     */
    showLoginCode: !publicWeb && bool(env.SMS_SHOW_LOGIN_CODE, bool(env.SMS_SHOW_SIGNUP_CODE, false)),
  },

  mail: {
    smtpUrl: env.SMTP_URL ?? '',
    from: env.MAIL_FROM ?? 'Verda <no-reply@localhost>',
  },

  webauthn: {
    rpId: env.WEBAUTHN_RP_ID ?? publicOrigin.hostname,
    rpName: env.WEBAUTHN_RP_NAME ?? 'Verda',
    origins: list(env.WEBAUTHN_ORIGINS).length ? list(env.WEBAUTHN_ORIGINS) :
      publicWeb ? [publicOrigin.origin] : ['http://localhost:5173', 'http://localhost:4173', publicOrigin.origin],
  },

  storage: {
    /** 'db' keeps media in PostgreSQL: for hosts without a persistent disk, such as free cloud plans */
    driver: (env.STORAGE_DRIVER ?? 'local') as 'local' | 's3' | 'db',
    localDir: env.STORAGE_DIR ?? './storage',
    s3Endpoint: env.S3_ENDPOINT ?? '',
    s3Region: env.S3_REGION ?? 'us-east-1',
    s3Bucket: env.S3_BUCKET ?? 'verda',
    s3AccessKey: env.S3_ACCESS_KEY ?? '',
    s3SecretKey: env.S3_SECRET_KEY ?? '',
    s3ForcePathStyle: bool(env.S3_FORCE_PATH_STYLE, true),
    /** with 'db' every file passes through memory once, so the default is smaller there */
    maxUploadBytes: num(env.MEDIA_MAX_BYTES, (env.STORAGE_DRIVER === 'db' ? 25 : 256) * 1024 * 1024),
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
    /**
     * Firebase service account JSON (stringified) for FCM HTTP v1. Without it, an admin can upload the service account
     * in the admin console (Administration → Push & Anrufe); it is kept in the database then.
     */
    fcmServiceAccount: env.FCM_SERVICE_ACCOUNT_JSON ?? '',
    /** the Android app's google-services.json (public: it ships in every app); the app starts Firebase with it */
    fcmAndroidConfig: env.FCM_ANDROID_CONFIG_JSON ?? '',
    /** package name of the Android app, to find it in google-services.json */
    androidPackage: env.ANDROID_PACKAGE ?? 'app.verda.messenger',
    apnsKeyP8: env.APNS_KEY_P8 ?? '',
    apnsKeyId: env.APNS_KEY_ID ?? '',
    apnsTeamId: env.APNS_TEAM_ID ?? '',
    apnsBundleId: env.APNS_BUNDLE_ID ?? 'app.verda.messenger',
    apnsProduction: bool(env.APNS_PRODUCTION, false),
  },

  ai: {
    apiKeyConfigured: !!(env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN),
    model: env.AI_MODEL ?? 'claude-opus-5-5',
    /** requests a day with the server's key: for Verda Plus members (for everyone when Plus is turned off) */
    dailyRequestLimit: num(env.AI_DAILY_LIMIT, 200),
    /** the same for accounts without Plus; 0: they use their own API key, or get Plus */
    freeDailyLimit: num(env.AI_FREE_DAILY_LIMIT, 0),
    /** people may use the assistant with an API key of their own (it stays on their device) */
    ownKeys: bool(env.AI_OWN_KEYS, true),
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

  payments: {
    /**
     * Paying by card (Stripe). Off: what people buy in the app (Verda Plus, the business account) is theirs at once and
     * nothing is charged, also when a Stripe key is set. On: it needs STRIPE_SECRET_KEY.
     */
    card: bool(env.CARD_PAYMENTS, false),
  },

  stripe: {
    secretKey: env.STRIPE_SECRET_KEY ?? '',
    webhookSecret: env.STRIPE_WEBHOOK_SECRET ?? '',
    /** Stripe's API; the tests point it at a stand-in */
    apiUrl: env.STRIPE_API_URL || 'https://api.stripe.com',
  },

  /** Verda Plus subscription */
  plus: {
    enabled: bool(env.PLUS_ENABLED, true),
    /** free trial for accounts that never had one; 0 turns the trial off */
    trialDays: num(env.PLUS_TRIAL_DAYS, 30),
    /** the monthly price in cents (EUR) */
    priceCents: plusPriceCents,
    /** the price as shown in the app; by default made from the amount */
    priceLabel: env.PLUS_PRICE_LABEL || euro(plusPriceCents),
    /** optional: a recurring monthly price set up in Stripe (price_…), used instead of the amounts here */
    stripePriceId: env.STRIPE_PLUS_PRICE_ID ?? '',
    /** the price of a whole year in cents, paid at once; 0: no yearly plan */
    yearCents: plusYearCents,
    /** optional: a recurring yearly price set up in Stripe, used instead of `yearCents` */
    stripeYearPriceId: env.STRIPE_PLUS_YEAR_PRICE_ID ?? '',
    /**
     * A limited offer: while it runs, new subscriptions cost `cents` a month instead of the
     * regular price, and keep that price for as long as they run. PLUS_PROMO_UNTIL empty (or in the past): no offer.
     */
    promo: {
      cents: num(env.PLUS_PROMO_CENTS, 699),
      label: env.PLUS_PROMO_LABEL || 'Angebot',
      /** the end of the offer (ISO 8601) */
      until: env.PLUS_PROMO_UNTIL ?? '',
    },
  },

  /** Verda Business accounts: a one-time setup fee (how it is paid: `payments.card`; an admin can also confirm it) */
  business: {
    /** false makes business accounts free again (they are active at once) */
    feeEnabled: bool(env.BUSINESS_FEE_ENABLED, true),
    /** the amount charged, in cents (EUR) */
    feeCents: businessFeeCents,
    /** the amount as shown in the app */
    feeLabel: env.BUSINESS_FEE_LABEL || euro(businessFeeCents),
  },

  /**
   * where the Android app learns about new versions: URL of a release.json (format in lib/appRelease.ts). By default
   * the one attached to the newest GitHub release of this app; set APP_UPDATE_MANIFEST_URL empty to turn it off.
   */
  appUpdate: {
    manifestUrl: env.APP_UPDATE_MANIFEST_URL ?? 'https://github.com/superali99-tech/Chat-App/releases/latest/download/release.json',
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
