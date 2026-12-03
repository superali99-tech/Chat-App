import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { config } from '../config.js';
import { one, q, tx } from '../db.js';
import { badRequest, forbidden, notFound, parse } from '../lib/http.js';
import { requireAuth } from '../lib/auth.js';
import { toUser } from '../realtime/io.js';
import { postSystemMessage } from './messages.js';
import { getOrCreateDirect } from './chats.js';
import { pushToUsers } from './push.js';
import { profilesFor } from '../lib/privacy.js';
import { featureDisabled, featureSwitchedOn, requireFeature } from '../lib/features.js';

const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

/** Is the business open right now according to its opening hours? */
export function isOpen(hours: any, now = new Date()): boolean {
  // no opening hours configured (a timezone alone does not count) → always open
  if (!hours || !Object.keys(hours).some((k) => k !== 'timezone')) return true;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', { timeZone: hours.timezone || 'Europe/Berlin', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
  } catch {
    return true; // unknown time zone in old data
  }
  const wd = parts.find((p) => p.type === 'weekday')!.value.slice(0, 3).toLowerCase();
  const hm = `${parts.find((p) => p.type === 'hour')!.value.replace('24', '00')}:${parts.find((p) => p.type === 'minute')!.value}`;
  const slots: [string, string][] = hours[wd] ?? [];
  return slots.some(([a, b]) => hm >= a && hm < b);
}

/**
 * Called after a content message was stored. If the recipient of a direct chat is a business,
 * send greeting/away messages. These are server-generated (plaintext, labelled as automatic
 * messages) and contain only text the business itself configured.
 */
export async function onCustomerMessage(chatId: string, senderId: string, chatType: string) {
  if (chatType !== 'direct') return;
  const peer = await one(`SELECT user_id FROM chat_members WHERE chat_id=$1 AND user_id<>$2 LIMIT 1`, [chatId, senderId]);
  if (!peer) return;
  // business replying to customer
  const sender = await one(`SELECT 1 FROM business_profiles WHERE user_id=$1`, [senderId]);
  if (sender) {
    // only replies to customers count (not the owner's private chats)
    const known = await one(`UPDATE business_customers SET last_contact_at=now() WHERE business_id=$1 AND customer_id=$2 RETURNING 1`, [senderId, peer.user_id]);
    if (known)
      await q(
        `INSERT INTO business_stats (business_id, messages_out) VALUES ($1,1) ON CONFLICT (business_id, day) DO UPDATE SET messages_out = business_stats.messages_out + 1`,
        [senderId],
      );
    return;
  }
  const biz = await one(`SELECT * FROM business_profiles WHERE user_id=$1`, [peer.user_id]);
  if (!biz) return;
  const customer = await one(
    `INSERT INTO business_customers (business_id, customer_id) VALUES ($1,$2)
     ON CONFLICT (business_id, customer_id) DO UPDATE SET last_contact_at = now()
     RETURNING greeted_at, away_sent_at, (xmax = 0) AS inserted`,
    [biz.user_id, senderId],
  );
  await q(
    `INSERT INTO business_stats (business_id, messages_in) VALUES ($1,1) ON CONFLICT (business_id, day) DO UPDATE SET messages_in = business_stats.messages_in + 1`,
    [biz.user_id],
  );
  const greetAgain = !customer.greeted_at || Date.now() - new Date(customer.greeted_at).getTime() > 14 * 86400_000;
  if (biz.greeting?.enabled && biz.greeting.text && greetAgain) {
    await postSystemMessage(chatId, biz.user_id, { type: 'business_auto', variant: 'greeting', text: biz.greeting.text }, 'business');
    await q(`UPDATE business_customers SET greeted_at=now() WHERE business_id=$1 AND customer_id=$2`, [biz.user_id, senderId]);
  }
  const away = biz.away;
  const awayNow = away?.enabled && away.text && (away.mode === 'always' || (away.mode === 'outside_hours' && !isOpen(biz.hours)));
  const recentlySent = customer.away_sent_at && Date.now() - new Date(customer.away_sent_at).getTime() < 6 * 3600_000;
  if (awayNow && !recentlySent) {
    await postSystemMessage(chatId, biz.user_id, { type: 'business_auto', variant: 'away', text: away.text }, 'business');
    await q(`UPDATE business_customers SET away_sent_at=now() WHERE business_id=$1 AND customer_id=$2`, [biz.user_id, senderId]);
  }
}

async function requireBusiness(userId: string, roles: string[] = ['owner', 'manager', 'agent']): Promise<string> {
  const own = await one(`SELECT user_id FROM business_profiles WHERE user_id=$1`, [userId]);
  if (own) return userId;
  const staff = await one(`SELECT business_id, role FROM business_staff WHERE user_id=$1 ORDER BY created_at LIMIT 1`, [userId]);
  if (staff && roles.includes(staff.role)) return staff.business_id;
  throw forbidden('not_business', 'Kein Business-Konto');
}

const validTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};
// slots are [open, close) in local time; "24:00" closes at midnight
const daySlots = z
  .array(z.tuple([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), z.string().regex(/^(([01]\d|2[0-3]):[0-5]\d|24:00)$/)]).refine(([a, b]) => a < b, 'closing time must be after opening time'))
  .max(4)
  .optional();
const hoursSchema = z.object({
  timezone: z.string().max(60).refine(validTimeZone, 'unknown time zone').optional(),
  mon: daySlots,
  tue: daySlots,
  wed: daySlots,
  thu: daySlots,
  fri: daySlots,
  sat: daySlots,
  sun: daySlots,
});

const productSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().max(2000).default(''),
  priceCents: z.number().int().min(0).max(100_000_000),
  currency: z.string().length(3).default('EUR'),
  images: z.array(z.string().url()).max(10).default([]),
  variants: z
    .array(z.object({ name: z.string().max(40), options: z.array(z.object({ label: z.string().max(40), priceDeltaCents: z.number().int().default(0) })).max(30) }))
    .max(5)
    .default([]),
  sku: z.string().max(60).optional(),
  url: z.string().url().optional(),
  available: z.boolean().default(true),
  hidden: z.boolean().default(false),
  position: z.number().int().default(0),
});

const productOut = (p: any) => ({
  id: p.id,
  businessId: p.business_id,
  name: p.name,
  description: p.description,
  priceCents: p.price_cents,
  currency: p.currency,
  images: p.images,
  variants: p.variants,
  sku: p.sku,
  url: p.url,
  available: p.available,
  hidden: p.hidden,
  position: p.position,
});

const profileOut = (b: any) =>
  b && {
    userId: b.user_id,
    name: b.name,
    category: b.category,
    description: b.description,
    address: b.address,
    latitude: b.latitude,
    longitude: b.longitude,
    hours: b.hours ?? {},
    website: b.website,
    email: b.email,
    verified: b.verified,
    greeting: b.greeting,
    away: b.away,
    quickReplies: b.quick_replies ?? [],
    createdAt: b.created_at,
    updatedAt: b.updated_at,
  };

const ORDER_STATUS_TEXT: Record<string, string> = {
  pending: 'Bestellung eingegangen',
  accepted: 'Bestellung angenommen',
  preparing: 'Bestellung wird vorbereitet',
  shipped: 'Bestellung versandt',
  completed: 'Bestellung abgeschlossen',
  cancelled: 'Bestellung storniert',
};

/** statistics count revenue without cancelled orders, booked on the day the order was placed */
async function adjustRevenue(businessId: string, placedAt: Date | string, deltaCents: number) {
  await q(`UPDATE business_stats SET revenue_cents = greatest(0, revenue_cents + $3) WHERE business_id=$1 AND day=$2::timestamptz::date`, [businessId, placedAt, deltaCents]);
}

/** live update for the order lists of the owner, the team and the customer */
async function notifyOrder(businessId: string, customerId: string | null, orderId: string) {
  const staff = await q(`SELECT user_id FROM business_staff WHERE business_id=$1`, [businessId]);
  toUser([businessId, ...staff.map((s) => s.user_id), ...(customerId ? [customerId] : [])], 'order:update', { orderId });
}

export default async function businessRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/business/me', async (req) => {
    const own = await one(`SELECT * FROM business_profiles WHERE user_id=$1`, [req.auth!.sub]);
    const staffOf = await q(
      `SELECT s.business_id AS "businessId", s.role, b.name FROM business_staff s JOIN business_profiles b ON b.user_id=s.business_id WHERE s.user_id=$1 ORDER BY s.created_at`,
      [req.auth!.sub],
    );
    return { profile: own ? profileOut(own) : null, staffOf };
  });

  app.put('/business/me', { config: { summary: 'Create/update business profile (enables business mode)' } }, async (req) => {
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(100),
        category: z.string().max(60).default(''),
        description: z.string().max(1000).default(''),
        address: z.string().max(300).default(''),
        latitude: z.number().min(-90).max(90).nullable().optional(),
        longitude: z.number().min(-180).max(180).nullable().optional(),
        hours: hoursSchema.default({}),
        website: z.string().url().max(300).nullable().optional(),
        email: z.string().email().max(200).nullable().optional(),
        greeting: z.object({ enabled: z.boolean(), text: z.string().max(1000) }).optional(),
        away: z.object({ enabled: z.boolean(), text: z.string().max(1000), mode: z.enum(['always', 'outside_hours']) }).optional(),
        quickReplies: z.array(z.object({ shortcut: z.string().regex(/^[a-z0-9_-]{1,25}$/i), text: z.string().max(2000) })).max(50).optional(),
      }),
      req.body,
    );
    const me = req.auth!.sub;
    if (!(await one(`SELECT 1 FROM business_profiles WHERE user_id=$1`, [me]))) await requireFeature('business', me);
    await tx(async (c) => {
      await c.query(
        `INSERT INTO business_profiles (user_id, name, category, description, address, latitude, longitude, hours, website, email, greeting, away, quick_replies)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,coalesce($11::jsonb,'{"enabled":false,"text":""}'::jsonb),coalesce($12::jsonb,'{"enabled":false,"text":"","mode":"outside_hours"}'::jsonb),coalesce($13::jsonb,'[]'::jsonb))
         ON CONFLICT (user_id) DO UPDATE SET name=EXCLUDED.name, category=EXCLUDED.category, description=EXCLUDED.description, address=EXCLUDED.address,
           latitude=EXCLUDED.latitude, longitude=EXCLUDED.longitude, hours=EXCLUDED.hours, website=EXCLUDED.website, email=EXCLUDED.email,
           greeting=coalesce($11::jsonb, business_profiles.greeting), away=coalesce($12::jsonb, business_profiles.away),
           quick_replies=coalesce($13::jsonb, business_profiles.quick_replies), updated_at=now()`,
        [
          me, body.name, body.category, body.description, body.address, body.latitude ?? null, body.longitude ?? null, body.hours,
          body.website ?? null, body.email ?? null, body.greeting ?? null, body.away ?? null,
          body.quickReplies ? JSON.stringify(body.quickReplies) : null,
        ],
      );
      await c.query(`UPDATE users SET is_business=true WHERE id=$1`, [me]);
    });
    toUser(me, 'me:update', { isBusiness: true });
    return profileOut(await one(`SELECT * FROM business_profiles WHERE user_id=$1`, [me]));
  });

  /** ends business mode: deletes the profile with catalog, orders, customer notes, labels, team and statistics */
  app.delete('/business/me', async (req) => {
    const me = req.auth!.sub;
    const open = await one(`SELECT count(*)::int AS n FROM orders WHERE business_id=$1 AND status IN ('pending','accepted','preparing','shipped')`, [me]);
    if (open?.n) throw badRequest('open_orders', `Es gibt noch ${open.n} offene Bestellung(en). Schließe oder storniere sie zuerst.`);
    const staff = await q(`SELECT user_id FROM business_staff WHERE business_id=$1`, [me]);
    await tx(async (c) => {
      await c.query(`DELETE FROM business_profiles WHERE user_id=$1`, [me]);
      await c.query(`UPDATE users SET is_business=false WHERE id=$1`, [me]);
      await c.query(
        `UPDATE verification_requests SET status='rejected', reviewer_note='Unternehmensprofil gelöscht', decided_at=now() WHERE target_type='business' AND target_id=$1 AND status='pending'`,
        [me],
      );
    });
    toUser(me, 'me:update', { isBusiness: false });
    if (staff.length) toUser(staff.map((s) => s.user_id), 'me:update', {});
    return { ok: true };
  });

  app.get('/business/:id/profile', async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const b = await one(
      `SELECT user_id AS "userId", name, category, description, address, latitude, longitude, hours, website, email, verified FROM business_profiles WHERE user_id=$1`,
      [id],
    );
    if (!b) throw notFound();
    return { ...b, openNow: isOpen(b.hours) };
  });

  /* ───── Catalog ───── */

  app.get('/business/:id/catalog', { config: { summary: 'Product catalog of a business' } }, async (req) => {
    const { id } = parse(z.object({ id: z.string().uuid() }), req.params);
    const isOwner = id === req.auth!.sub || !!(await one(`SELECT 1 FROM business_staff WHERE business_id=$1 AND user_id=$2`, [id, req.auth!.sub]));
    const rows = await q(`SELECT * FROM products WHERE business_id=$1 AND ($2 OR NOT hidden) ORDER BY position, created_at`, [id, isOwner]);
    if (!isOwner)
      await q(`INSERT INTO business_stats (business_id, catalog_views) VALUES ($1,1) ON CONFLICT (business_id, day) DO UPDATE SET catalog_views = business_stats.catalog_views + 1`, [id]);
    return rows.map(productOut);
  });

  app.post('/business/products', async (req) => {
    const biz = await requireBusiness(req.auth!.sub, ['owner', 'manager']);
    const p = parse(productSchema, req.body);
    const r = await one(
      `INSERT INTO products (business_id, name, description, price_cents, currency, images, variants, sku, url, available, hidden, position)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [biz, p.name, p.description, p.priceCents, p.currency.toUpperCase(), p.images, JSON.stringify(p.variants), p.sku ?? null, p.url ?? null, p.available, p.hidden, p.position],
    );
    return productOut(r);
  });

  app.put('/business/products/:pid', async (req) => {
    const biz = await requireBusiness(req.auth!.sub, ['owner', 'manager']);
    const { pid } = parse(z.object({ pid: z.string().uuid() }), req.params);
    const p = parse(productSchema, req.body);
    const r = await one(
      `UPDATE products SET name=$3, description=$4, price_cents=$5, currency=$6, images=$7, variants=$8, sku=$9, url=$10, available=$11, hidden=$12, position=$13, updated_at=now()
        WHERE id=$1 AND business_id=$2 RETURNING *`,
      [pid, biz, p.name, p.description, p.priceCents, p.currency.toUpperCase(), p.images, JSON.stringify(p.variants), p.sku ?? null, p.url ?? null, p.available, p.hidden, p.position],
    );
    if (!r) throw notFound();
    return productOut(r);
  });

  app.delete('/business/products/:pid', async (req) => {
    const biz = await requireBusiness(req.auth!.sub, ['owner', 'manager']);
    const { pid } = parse(z.object({ pid: z.string().uuid() }), req.params);
    await q(`DELETE FROM products WHERE id=$1 AND business_id=$2`, [pid, biz]);
    return { ok: true };
  });

  /* ───── Orders ───── */

  app.post('/business/:id/orders', { config: { summary: 'Place an order (cart checkout)' } }, async (req) => {
    const { id: businessId } = parse(z.object({ id: z.string().uuid() }), req.params);
    if (businessId === req.auth!.sub) throw badRequest('own_business', 'Du kannst nicht bei deinem eigenen Unternehmen bestellen.');
    if (!(await featureSwitchedOn('business'))) throw featureDisabled('business');
    const body = parse(
      z.object({
        items: z.array(z.object({ productId: z.string().uuid(), qty: z.number().int().min(1).max(999), variant: z.record(z.string(), z.string()).optional() })).min(1).max(100),
        note: z.string().max(1000).default(''),
      }),
      req.body,
    );
    const products = await q(`SELECT * FROM products WHERE business_id=$1 AND id = ANY($2::uuid[]) AND available AND NOT hidden`, [
      businessId,
      body.items.map((i) => i.productId),
    ]);
    const byId = new Map(products.map((p) => [p.id, p]));
    let total = 0;
    let currency = '';
    const items = body.items.map((i) => {
      const p = byId.get(i.productId);
      if (!p) throw badRequest('product_unavailable', 'Ein Produkt ist nicht mehr verfügbar');
      currency ||= p.currency;
      if (p.currency !== currency) throw badRequest('mixed_currency');
      let unit = p.price_cents;
      for (const [vName, label] of Object.entries(i.variant ?? {})) {
        const v = (p.variants as any[]).find((x) => x.name === vName);
        const opt = v?.options.find((o: any) => o.label === label);
        if (!opt) throw badRequest('variant_invalid', 'Diese Variante gibt es nicht mehr.');
        unit += opt.priceDeltaCents ?? 0;
      }
      const missing = (p.variants as any[]).find((v) => v.options?.length && !(i.variant ?? {})[v.name]);
      if (missing) throw badRequest('variant_required', `Bitte „${missing.name}“ für „${p.name}“ wählen.`);
      unit = Math.max(0, unit);
      total += unit * i.qty;
      if (total > 1_000_000_000) throw badRequest('total_too_large', 'Die Bestellung ist zu groß.');
      return { productId: p.id, name: p.name, variant: i.variant ?? null, qty: i.qty, unitPriceCents: unit };
    });
    const order = await one(
      `INSERT INTO orders (business_id, customer_id, items, total_cents, currency, note) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [businessId, req.auth!.sub, JSON.stringify(items), total, currency, body.note],
    );
    await q(
      `INSERT INTO business_stats (business_id, orders, revenue_cents) VALUES ($1,1,$2) ON CONFLICT (business_id, day) DO UPDATE SET orders = business_stats.orders + 1, revenue_cents = business_stats.revenue_cents + $2`,
      [businessId, total],
    );
    // ordering is contacting the business: the customer shows up in its customer list (notes, labels)
    await q(
      `INSERT INTO business_customers (business_id, customer_id) VALUES ($1,$2) ON CONFLICT (business_id, customer_id) DO UPDATE SET last_contact_at = now()`,
      [businessId, req.auth!.sub],
    );
    const chatId = await getOrCreateDirect(req.auth!.sub, businessId);
    await postSystemMessage(chatId, req.auth!.sub, { type: 'order', orderId: order.id, number: Number(order.number), status: 'pending', totalCents: total, currency, items }, 'business');
    await notifyOrder(businessId, req.auth!.sub, order.id);
    void pushToUsers([businessId], { type: 'order', title: 'Neue Bestellung', body: `Bestellung #${order.number}`, url: `/business/orders` });
    return { order: orderOut(order), chatId, payment: config.stripe.secretKey ? 'available' : 'not_configured' };
  });

  app.get('/business/orders', async (req) => {
    const biz = await requireBusiness(req.auth!.sub);
    const rows = await q(`SELECT * FROM orders WHERE business_id=$1 ORDER BY created_at DESC LIMIT 500`, [biz]);
    const profiles = await profilesFor(req.auth!.sub, rows.map((r) => r.customer_id).filter(Boolean));
    return rows.map((r) => ({ ...orderOut(r), customer: profiles.get(r.customer_id) ?? null }));
  });

  app.get('/orders', { config: { summary: 'My orders as a customer' } }, async (req) => {
    const rows = await q(
      `SELECT o.*, b.name AS business_name FROM orders o JOIN business_profiles b ON b.user_id=o.business_id WHERE o.customer_id=$1 ORDER BY o.created_at DESC`,
      [req.auth!.sub],
    );
    return rows.map((r) => ({ ...orderOut(r), businessName: r.business_name }));
  });

  /** one order, for its customer or the business (owner and team) */
  app.get('/orders/:oid', async (req) => {
    const me = req.auth!.sub;
    const { oid } = parse(z.object({ oid: z.string().uuid() }), req.params);
    const o = await one(
      `SELECT o.*, b.name AS business_name FROM orders o JOIN business_profiles b ON b.user_id=o.business_id
        WHERE o.id=$1 AND (o.customer_id=$2 OR o.business_id=$2 OR EXISTS (SELECT 1 FROM business_staff s WHERE s.business_id=o.business_id AND s.user_id=$2))`,
      [oid, me],
    );
    if (!o) throw notFound('order_not_found', 'Bestellung nicht gefunden');
    const isCustomer = o.customer_id === me;
    const customer = !isCustomer && o.customer_id ? (await profilesFor(me, [o.customer_id])).get(o.customer_id) ?? null : null;
    return { ...orderOut(o), businessName: o.business_name, customer, viewer: isCustomer ? 'customer' : 'business' };
  });

  /** customers may withdraw an order as long as the business has not accepted it */
  app.post('/orders/:oid/cancel', async (req) => {
    const me = req.auth!.sub;
    const { oid } = parse(z.object({ oid: z.string().uuid() }), req.params);
    const o = await one(`UPDATE orders SET status='cancelled', updated_at=now() WHERE id=$1 AND customer_id=$2 AND status='pending' RETURNING *`, [oid, me]);
    if (!o) {
      const exists = await one(`SELECT status FROM orders WHERE id=$1 AND customer_id=$2`, [oid, me]);
      if (!exists) throw notFound('order_not_found', 'Bestellung nicht gefunden');
      throw badRequest('not_cancellable', 'Das Unternehmen bearbeitet die Bestellung bereits. Bitte schreib ihm im Chat.');
    }
    await adjustRevenue(o.business_id, o.created_at, -o.total_cents);
    const chatId = await getOrCreateDirect(me, o.business_id);
    await postSystemMessage(chatId, me, { type: 'order_status', orderId: o.id, number: Number(o.number), status: 'cancelled', text: 'Bestellung vom Kunden storniert' }, 'business');
    await notifyOrder(o.business_id, me, o.id);
    void pushToUsers([o.business_id], { type: 'order', title: 'Bestellung storniert', body: `Bestellung #${o.number}`, url: '/business/orders' });
    return orderOut(o);
  });

  /** quick replies for the composer: the own business or the one the user works for */
  app.get('/business/quick-replies', async (req) => {
    const biz = await requireBusiness(req.auth!.sub);
    const b = await one(`SELECT name, quick_replies FROM business_profiles WHERE user_id=$1`, [biz]);
    return { businessName: b?.name ?? '', quickReplies: b?.quick_replies ?? [] };
  });

  app.patch('/business/orders/:oid', { config: { summary: 'Update order status (customer is notified)' } }, async (req) => {
    const biz = await requireBusiness(req.auth!.sub);
    const { oid } = parse(z.object({ oid: z.string().uuid() }), req.params);
    const { status, paymentStatus } = parse(
      z
        .object({
          status: z.enum(['pending', 'accepted', 'preparing', 'shipped', 'completed', 'cancelled']).optional(),
          paymentStatus: z.enum(['unpaid', 'paid', 'refunded']).optional(),
        })
        .refine((b) => b.status || b.paymentStatus, 'status or paymentStatus required'),
      req.body,
    );
    const before = await one(`SELECT status, total_cents, created_at FROM orders WHERE id=$1 AND business_id=$2`, [oid, biz]);
    if (!before) throw notFound();
    const cancelDelta = status && status !== before.status ? (status === 'cancelled' ? -1 : before.status === 'cancelled' ? 1 : 0) : 0;
    if (cancelDelta) await adjustRevenue(biz, before.created_at, cancelDelta * before.total_cents);
    const o = await one(`UPDATE orders SET status=coalesce($3,status), payment_status=coalesce($4,payment_status), updated_at=now() WHERE id=$1 AND business_id=$2 RETURNING *`, [
      oid,
      biz,
      status ?? null,
      paymentStatus ?? null,
    ]);
    await notifyOrder(biz, o.customer_id, o.id);
    if (status && status !== before.status && o.customer_id) {
      const chatId = await getOrCreateDirect(biz, o.customer_id);
      await postSystemMessage(chatId, biz, { type: 'order_status', orderId: o.id, number: Number(o.number), status, text: ORDER_STATUS_TEXT[status] }, 'business');
      void pushToUsers([o.customer_id], { type: 'order', title: ORDER_STATUS_TEXT[status], body: `Bestellung #${o.number}`, chatId });
    }
    return orderOut(o);
  });

  /* ───── Customers, labels, staff, stats ───── */

  app.get('/business/customers', async (req) => {
    const biz = await requireBusiness(req.auth!.sub);
    const rows = await q(
      `SELECT bc.customer_id, bc.note, bc.first_contact_at, bc.last_contact_at,
              coalesce((SELECT array_agg(label_id) FROM business_customer_labels l WHERE l.business_id=bc.business_id AND l.customer_id=bc.customer_id), '{}') AS labels,
              (SELECT count(*) FROM orders o WHERE o.business_id=bc.business_id AND o.customer_id=bc.customer_id)::int AS orders
         FROM business_customers bc WHERE bc.business_id=$1 ORDER BY bc.last_contact_at DESC`,
      [biz],
    );
    const profiles = await profilesFor(req.auth!.sub, rows.map((r) => r.customer_id));
    return rows.map((r) => ({
      userId: r.customer_id,
      note: r.note,
      firstContactAt: r.first_contact_at,
      lastContactAt: r.last_contact_at,
      labels: r.labels,
      orders: r.orders,
      profile: profiles.get(r.customer_id),
    }));
  });

  app.patch('/business/customers/:cid', async (req) => {
    const biz = await requireBusiness(req.auth!.sub);
    const { cid } = parse(z.object({ cid: z.string().uuid() }), req.params);
    const body = parse(z.object({ note: z.string().max(2000).optional(), labels: z.array(z.string().uuid()).max(20).optional() }), req.body);
    await q(
      `INSERT INTO business_customers (business_id, customer_id, note) VALUES ($1,$2,coalesce($3,'')) ON CONFLICT (business_id, customer_id) DO UPDATE SET note=coalesce($3, business_customers.note)`,
      [biz, cid, body.note ?? null],
    );
    if (body.labels) {
      await q(`DELETE FROM business_customer_labels WHERE business_id=$1 AND customer_id=$2`, [biz, cid]);
      for (const l of body.labels) await q(`INSERT INTO business_customer_labels VALUES ($1,$2,$3) ON CONFLICT DO NOTHING`, [biz, cid, l]);
    }
    return { ok: true };
  });

  app.get('/business/labels', async (req) => q(`SELECT id, name, color FROM business_labels WHERE business_id=$1 ORDER BY name`, [await requireBusiness(req.auth!.sub)]));
  app.post('/business/labels', async (req) => {
    const biz = await requireBusiness(req.auth!.sub, ['owner', 'manager']);
    const body = parse(z.object({ name: z.string().trim().min(1).max(30), color: z.string().regex(/^#[0-9a-f]{6}$/i).default('#25a36f') }), req.body);
    return one(`INSERT INTO business_labels (business_id, name, color) VALUES ($1,$2,$3) RETURNING id, name, color`, [biz, body.name, body.color]);
  });
  app.delete('/business/labels/:lid', async (req) => {
    const biz = await requireBusiness(req.auth!.sub, ['owner', 'manager']);
    const { lid } = parse(z.object({ lid: z.string().uuid() }), req.params);
    await q(`DELETE FROM business_labels WHERE id=$1 AND business_id=$2`, [lid, biz]);
    return { ok: true };
  });

  app.get('/business/staff', async (req) => {
    const biz = await requireBusiness(req.auth!.sub, ['owner', 'manager']);
    const rows = await q(`SELECT user_id, role, created_at FROM business_staff WHERE business_id=$1`, [biz]);
    const profiles = await profilesFor(req.auth!.sub, rows.map((r) => r.user_id));
    return rows.map((r) => ({ userId: r.user_id, role: r.role, createdAt: r.created_at, profile: profiles.get(r.user_id) }));
  });
  app.post('/business/staff', async (req) => {
    const me = req.auth!.sub;
    if (!(await one(`SELECT 1 FROM business_profiles WHERE user_id=$1`, [me]))) throw forbidden('owner_only', 'Nur die Inhaberin oder der Inhaber kann das Team verwalten.');
    const body = parse(z.object({ userId: z.string().uuid(), role: z.enum(['manager', 'agent']) }), req.body);
    if (body.userId === me) throw badRequest('self', 'Du bist bereits Inhaber dieses Unternehmens.');
    const target = await one(`SELECT status FROM users WHERE id=$1`, [body.userId]);
    if (!target || target.status === 'deleting') throw notFound('user_not_found');
    if (target.status === 'banned') throw badRequest('user_banned', 'Dieses Konto ist gesperrt.');
    if (await one(`SELECT 1 FROM blocks WHERE blocker_id=$1 AND blocked_id=$2`, [body.userId, me])) throw notFound('user_not_found');
    const { count } = (await one(`SELECT count(*)::int AS count FROM business_staff WHERE business_id=$1`, [me]))!;
    if (count >= 50 && !(await one(`SELECT 1 FROM business_staff WHERE business_id=$1 AND user_id=$2`, [me, body.userId])))
      throw badRequest('team_full', 'Ein Team kann höchstens 50 Mitglieder haben.');
    await q(`INSERT INTO business_staff (business_id, user_id, role) VALUES ($1,$2,$3) ON CONFLICT (business_id,user_id) DO UPDATE SET role=$3`, [me, body.userId, body.role]);
    toUser(body.userId, 'me:update', {});
    return { ok: true };
  });
  /** the owner removes a member; a member may remove themselves (leave the team) */
  app.delete('/business/staff/:uid', async (req) => {
    const me = req.auth!.sub;
    const { uid } = parse(z.object({ uid: z.string().uuid() }), req.params);
    const r = uid === me ? await q(`DELETE FROM business_staff WHERE user_id=$1 RETURNING business_id`, [me]) : await q(`DELETE FROM business_staff WHERE business_id=$1 AND user_id=$2 RETURNING business_id`, [me, uid]);
    if (!r.length) throw notFound('not_found');
    toUser(uid, 'me:update', {});
    return { ok: true };
  });

  app.get('/business/stats', { config: { summary: 'Business statistics (last 30 days)' } }, async (req) => {
    const biz = await requireBusiness(req.auth!.sub, ['owner', 'manager']);
    const days = await q(
      `SELECT day, messages_in AS "messagesIn", messages_out AS "messagesOut", catalog_views AS "catalogViews", orders, revenue_cents AS "revenueCents"
         FROM business_stats WHERE business_id=$1 AND day > current_date - 30 ORDER BY day`,
      [biz],
    );
    const totals = await one(
      `SELECT count(*)::int AS customers FROM business_customers WHERE business_id=$1`,
      [biz],
    );
    return { days, customers: totals?.customers ?? 0 };
  });

  app.get('/business/verification', { config: { summary: 'Latest verification request of my business' } }, async (req) => {
    const v = await one(
      `SELECT status, legal_name AS "legalName", reviewer_note AS "reviewerNote", created_at AS "createdAt", decided_at AS "decidedAt"
         FROM verification_requests WHERE target_type='business' AND target_id=$1 ORDER BY created_at DESC LIMIT 1`,
      [req.auth!.sub],
    );
    return v ?? null;
  });

  app.post('/business/verification', async (req) => {
    const body = parse(
      z.object({ legalName: z.string().min(2).max(200), website: z.string().url().optional(), contactEmail: z.string().email().optional(), evidence: z.string().max(4000).default('') }),
      req.body,
    );
    const biz = await one(`SELECT verified FROM business_profiles WHERE user_id=$1`, [req.auth!.sub]);
    if (!biz) throw forbidden('not_business');
    if (biz.verified) throw badRequest('already_verified', 'Dein Unternehmen ist bereits verifiziert.');
    if (await one(`SELECT 1 FROM verification_requests WHERE target_type='business' AND target_id=$1 AND status='pending'`, [req.auth!.sub]))
      throw badRequest('already_pending', 'Es gibt bereits einen offenen Antrag.');
    await q(
      `INSERT INTO verification_requests (target_type, target_id, submitted_by, legal_name, website, contact_email, evidence) VALUES ('business',$1,$1,$2,$3,$4,$5)`,
      [req.auth!.sub, body.legalName, body.website ?? null, body.contactEmail ?? null, body.evidence],
    );
    return { ok: true };
  });
}

function orderOut(o: any) {
  return {
    id: o.id,
    number: Number(o.number),
    businessId: o.business_id,
    customerId: o.customer_id,
    items: o.items,
    totalCents: o.total_cents,
    currency: o.currency,
    note: o.note,
    status: o.status,
    paymentStatus: o.payment_status,
    createdAt: o.created_at,
    updatedAt: o.updated_at,
  };
}

export { DAYS };
