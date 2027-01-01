import type { PublicProfile } from '../../lib/types';

export type Slot = [string, string];
export type DayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export type Hours = { timezone?: string } & Partial<Record<DayKey, Slot[]>>;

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
  quickReplies: { shortcut: string; text: string }[];
  /** a new account waits for the setup fee; an admin can suspend it */
  status: 'pending_payment' | 'active' | 'suspended';
  billing: Billing | null;
  activatedAt: string | null;
  activationSource: 'order' | 'stripe' | 'admin' | 'free' | 'legacy' | null;
}

/** company details for invoices: legal name and form, address, tax number or VAT ID */
export interface Billing {
  legalName: string;
  legalForm: string;
  representative: string;
  street: string;
  zip: string;
  city: string;
  country: string;
  taxNumber: string;
  vatId: string;
  smallBusiness: boolean;
  registerNumber: string;
  billingEmail: string;
}

/** the one-time setup fee of a business account */
export interface BusinessFee {
  required: boolean;
  cents: number;
  label: string;
  /** it can be bought in the app now */
  payments: boolean;
  /** how: at once without a card, or by card on Stripe's page (servers from 1.8.3 on) */
  checkout?: 'direct' | 'card';
  /** (app only) the server predates the setup with tax details and the fee: it needs its update first */
  outdated?: boolean;
}

/** what customers see (GET /business/:id/profile) */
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

export type OrderStatus = 'pending' | 'accepted' | 'preparing' | 'shipped' | 'completed' | 'cancelled';

export interface OrderItem {
  productId: string;
  name: string;
  variant: Record<string, string> | null;
  qty: number;
  unitPriceCents: number;
}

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

export interface Customer {
  userId: string;
  note: string;
  firstContactAt: string;
  lastContactAt: string;
  labels: string[];
  orders: number;
  profile?: PublicProfile;
}

export interface Label {
  id: string;
  name: string;
  color: string;
}

export const ORDER_STATUS: Record<OrderStatus, string> = {
  pending: 'Neu',
  accepted: 'Angenommen',
  preparing: 'In Vorbereitung',
  shipped: 'Versandt / abholbereit',
  completed: 'Abgeschlossen',
  cancelled: 'Storniert',
};

export const PAYMENT_STATUS: Record<Order['paymentStatus'], string> = { unpaid: 'Nicht bezahlt', pending: 'Zahlung läuft', paid: 'Bezahlt', refunded: 'Erstattet' };

/** the usual next step for an order */
export const NEXT_STATUS: Partial<Record<OrderStatus, OrderStatus>> = { pending: 'accepted', accepted: 'preparing', preparing: 'shipped', shipped: 'completed' };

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
  'Gesundheit',
  'Handwerk',
  'Dienstleistungen',
  'Bildung',
  'Reisen & Unterkunft',
  'Auto & Mobilität',
  'Finanzen & Versicherung',
  'Immobilien',
  'Unterhaltung & Freizeit',
  'Gemeinnützig',
  'Behörde',
  'Sonstiges',
];

/** same rules as the server (business.ts isOpen): no hours configured → always open */
export function isOpenNow(hours: Hours | null | undefined, now = new Date()): boolean {
  if (!hours || !Object.keys(hours).some((k) => k !== 'timezone')) return true;
  const tz = hours.timezone || 'Europe/Berlin';
  let wd: string;
  let hm: string;
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(now);
    wd = parts.find((p) => p.type === 'weekday')!.value.slice(0, 3).toLowerCase();
    hm = `${parts.find((p) => p.type === 'hour')!.value.replace('24', '00')}:${parts.find((p) => p.type === 'minute')!.value}`;
  } catch {
    return true;
  }
  return (hours[wd as DayKey] ?? []).some(([a, b]) => hm >= a && hm < b);
}

export function slotsText(slots: Slot[] | undefined): string {
  if (!slots?.length) return 'Geschlossen';
  return slots.map(([a, b]) => `${a}–${b}`).join(', ');
}

export function hasHours(hours: Hours | null | undefined): boolean {
  return !!hours && DAYS.some(([k]) => (hours[k]?.length ?? 0) > 0);
}

/** "12,50" / "12.50" / "12" → cents */
export function parsePrice(input: string): number | null {
  const s = input.trim().replace(/\s/g, '').replace(/€|EUR/gi, '');
  if (!s) return null;
  const norm = /,\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const n = Number(norm);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 100);
}

export function priceInput(cents: number): string {
  return (cents / 100).toFixed(2).replace('.', ',');
}

/** the whole profile as PUT /business/me expects it (the server replaces what is sent) */
export function profileBody(p: BusinessProfile) {
  return {
    name: p.name.trim(),
    category: p.category,
    description: p.description,
    address: p.address,
    latitude: p.latitude ?? null,
    longitude: p.longitude ?? null,
    hours: p.hours ?? {},
    website: p.website?.trim() || null,
    email: p.email?.trim() || null,
    greeting: p.greeting,
    away: p.away,
    quickReplies: p.quickReplies,
    ...(p.billing ? { billing: p.billing } : {}),
  };
}
