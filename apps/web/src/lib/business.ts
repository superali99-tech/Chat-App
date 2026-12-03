/* Verda Business: shared types and helpers (business dashboard, catalog, orders, quick replies). */
import { api } from './api';
import { on } from './bus';
import { useApp } from './store';
import type { PublicProfile } from './types';

export type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type Slot = [string, string];
export type Hours = Partial<Record<DayKey, Slot[]>> & { timezone?: string };

export interface QuickReply {
  shortcut: string;
  text: string;
}

export interface BusinessProfile {
  userId: string;
  name: string;
  category: string;
  description: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  hours: Hours;
  website: string | null;
  email: string | null;
  verified: boolean;
  greeting: { enabled: boolean; text: string };
  away: { enabled: boolean; text: string; mode: 'always' | 'outside_hours' };
  quickReplies: QuickReply[];
  payments: Payments;
  createdAt?: string;
}

/** How customers pay: handled by the business itself (payment link and/or instructions). */
export interface Payments {
  enabled: boolean;
  link: string | null;
  instructions: string;
}

export interface PublicBusiness {
  userId: string;
  name: string;
  category: string;
  description: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  hours: Hours;
  website: string | null;
  email: string | null;
  verified: boolean;
  openNow: boolean;
  payments: Payments;
}

export interface Variant {
  name: string;
  options: { label: string; priceDeltaCents: number }[];
}

export interface Product {
  id: string;
  businessId: string;
  name: string;
  description: string;
  priceCents: number;
  currency: string;
  images: string[];
  variants: Variant[];
  sku: string | null;
  url: string | null;
  available: boolean;
  hidden: boolean;
  position: number;
}

export interface OrderItem {
  productId: string;
  name: string;
  variant: Record<string, string> | null;
  qty: number;
  unitPriceCents: number;
}

export type OrderStatus = 'pending' | 'accepted' | 'preparing' | 'shipped' | 'completed' | 'cancelled';

export interface Order {
  id: string;
  number: number;
  businessId: string;
  customerId: string | null;
  items: OrderItem[];
  totalCents: number;
  currency: string;
  note: string;
  status: OrderStatus;
  paymentStatus: 'unpaid' | 'pending' | 'paid' | 'refunded';
  createdAt: string;
  updatedAt: string;
  customer?: PublicProfile | null;
  businessName?: string;
}

export interface BusinessMe {
  profile: BusinessProfile | null;
  staffOf: { businessId: string; role: 'manager' | 'agent'; name: string }[];
}

export const DAYS: [DayKey, string, string][] = [
  ['mon', 'Montag', 'Mo'],
  ['tue', 'Dienstag', 'Di'],
  ['wed', 'Mittwoch', 'Mi'],
  ['thu', 'Donnerstag', 'Do'],
  ['fri', 'Freitag', 'Fr'],
  ['sat', 'Samstag', 'Sa'],
  ['sun', 'Sonntag', 'So'],
];

export const CATEGORIES = [
  'Einzelhandel',
  'Restaurant & Café',
  'Lebensmittel',
  'Mode & Bekleidung',
  'Schönheit & Wellness',
  'Gesundheit & Medizin',
  'Handwerk & Dienstleistungen',
  'Bildung',
  'Reisen & Unterkunft',
  'Automobil',
  'Immobilien',
  'Finanzen & Versicherung',
  'Unterhaltung & Events',
  'Sport & Freizeit',
  'IT & Software',
  'Behörde & Öffentliche Einrichtung',
  'Gemeinnützige Organisation',
  'Sonstiges',
];

export const ORDER_STATUS: Record<OrderStatus, { label: string; tone: 'warn' | 'ok' | 'off' | 'bad' | 'info' }> = {
  pending: { label: 'Eingegangen', tone: 'warn' },
  accepted: { label: 'Angenommen', tone: 'info' },
  preparing: { label: 'In Vorbereitung', tone: 'info' },
  shipped: { label: 'Versandt', tone: 'info' },
  completed: { label: 'Abgeschlossen', tone: 'ok' },
  cancelled: { label: 'Storniert', tone: 'bad' },
};

export const PAYMENT_STATUS: Record<Order['paymentStatus'], string> = {
  unpaid: 'Nicht bezahlt',
  pending: 'Zahlung ausstehend',
  paid: 'Bezahlt',
  refunded: 'Erstattet',
};

export function money(cents: number, currency = 'EUR'): string {
  try {
    return new Intl.NumberFormat('de-DE', { style: 'currency', currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2).replace('.', ',')} ${currency}`;
  }
}

/** "12,50" / "12.5" / "12" → 1250 cents (null if invalid) */
export function parseMoney(input: string): number | null {
  const s = input.trim().replace(/\s|€/g, '');
  if (!s) return null;
  const norm = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
  if (!/^\d+(\.\d{1,2})?$/.test(norm)) return null;
  return Math.round(parseFloat(norm) * 100);
}

export function centsToInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

export function profileFromRow(r: any): BusinessProfile {
  return {
    userId: r.user_id ?? r.userId,
    name: r.name ?? '',
    category: r.category ?? '',
    description: r.description ?? '',
    address: r.address ?? '',
    latitude: r.latitude ?? null,
    longitude: r.longitude ?? null,
    hours: r.hours ?? {},
    website: r.website ?? null,
    email: r.email ?? null,
    verified: !!r.verified,
    greeting: r.greeting ?? { enabled: false, text: '' },
    away: r.away ?? { enabled: false, text: '', mode: 'outside_hours' },
    quickReplies: r.quick_replies ?? r.quickReplies ?? [],
    payments: { enabled: !!r.payments?.enabled, link: r.payments?.link ?? null, instructions: r.payments?.instructions ?? '' },
    createdAt: r.created_at ?? r.createdAt,
  };
}

export async function loadBusinessMe(): Promise<BusinessMe> {
  const r = await api<{ profile: any; staffOf: BusinessMe['staffOf'] }>('/business/me');
  return { profile: r.profile ? profileFromRow(r.profile) : null, staffOf: r.staffOf ?? [] };
}

/** Body for PUT /business/me (the endpoint replaces the profile fields, greeting/away/quick replies are optional). */
export function profileBody(p: BusinessProfile) {
  return {
    name: p.name.trim(),
    category: p.category,
    description: p.description,
    address: p.address,
    latitude: p.latitude,
    longitude: p.longitude,
    hours: p.hours,
    website: p.website?.trim() || null,
    email: p.email?.trim() || null,
    greeting: p.greeting,
    away: p.away,
    quickReplies: p.quickReplies,
    payments: { enabled: p.payments.enabled, link: p.payments.link?.trim() || null, instructions: p.payments.instructions },
  };
}

export async function saveBusinessProfile(p: BusinessProfile): Promise<BusinessProfile> {
  const row = await api('/business/me', { method: 'PUT', body: profileBody(p) });
  const next = profileFromRow(row);
  qrCache = { at: Date.now(), list: next.quickReplies };
  const me = useApp.getState().me;
  if (me && !me.isBusiness) useApp.getState().set({ me: { ...me, isBusiness: true } });
  return next;
}

/** Short human readable opening hours ("Mo–Fr 09:00–18:00 · Sa 10:00–14:00"). */
export function hoursSummary(hours: Hours | null | undefined): string {
  if (!hours || !DAYS.some(([k]) => hours[k]?.length)) return 'Keine Öffnungszeiten angegeben';
  const groups: { from: string; to: string; slots: string }[] = [];
  for (const [k, , short] of DAYS) {
    const slots = (hours[k] ?? []).map(([a, b]) => `${a}–${b}`).join(', ') || 'geschlossen';
    const last = groups[groups.length - 1];
    if (last && last.slots === slots) last.to = short;
    else groups.push({ from: short, to: short, slots });
  }
  return groups
    .filter((g) => g.slots !== 'geschlossen')
    .map((g) => `${g.from === g.to ? g.from : `${g.from}–${g.to}`} ${g.slots}`)
    .join(' · ');
}

export function orderItemsCount(items: OrderItem[] | undefined): number {
  return (items ?? []).reduce((a, i) => a + (i.qty || 0), 0);
}

export function variantText(v: Record<string, string> | null | undefined): string {
  return v ? Object.entries(v).map(([k, x]) => `${k}: ${x}`).join(', ') : '';
}

/** Text for chat list previews / notifications of business system messages. */
export function businessSystemText(sys: any): string {
  if (!sys) return '';
  if (sys.type === 'order') {
    const n = orderItemsCount(sys.items);
    return `🛒 Bestellung #${sys.number} · ${n} ${n === 1 ? 'Artikel' : 'Artikel'} · ${money(sys.totalCents ?? 0, sys.currency || 'EUR')}`;
  }
  if (sys.type === 'order_status') return `📦 ${sys.text ?? ORDER_STATUS[sys.status as OrderStatus]?.label ?? 'Bestellstatus'} · Bestellung #${sys.number}`;
  return String(sys.text ?? '');
}

/* ───────────── quick replies (business accounts, "/" in the composer) ───────────── */

let qrCache: { at: number; list: QuickReply[] } | null = null;
let qrLoading: Promise<QuickReply[]> | null = null;

export async function quickReplies(): Promise<QuickReply[]> {
  const me = useApp.getState().me;
  if (!me?.isBusiness) return [];
  if (qrCache && Date.now() - qrCache.at < 5 * 60_000) return qrCache.list;
  if (!qrLoading)
    qrLoading = loadBusinessMe()
      .then((r) => {
        qrCache = { at: Date.now(), list: r.profile?.quickReplies ?? [] };
        return qrCache.list;
      })
      .catch(() => qrCache?.list ?? [])
      .finally(() => (qrLoading = null));
  return qrLoading;
}

export function cachedQuickReplies(): QuickReply[] {
  return qrCache?.list ?? [];
}

on('ws:me:update', () => (qrCache = null));
