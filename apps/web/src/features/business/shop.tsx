/**
 * Customer side of Verda Business: business info in the chat info panel, catalog with cart and
 * checkout, order cards in chats, order details and the "Meine Bestellungen" settings page.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  ChevronRight,
  Clock,
  ExternalLink,
  Globe,
  Mail,
  MapPin,
  Minus,
  Package,
  Plus,
  ShoppingBag,
  ShoppingCart,
  Trash2,
  XCircle,
} from 'lucide-react';
import { absMedia, api, errorText } from '../../lib/api';
import { on } from '../../lib/bus';
import { openDirectChat } from '../../lib/chatActions';
import { fmtDateTime, fmtMoney, profileName } from '../../lib/format';
import { toast, useApp } from '../../lib/store';
import type { LocalMessage } from '../../lib/types';
import { EmptyState, Modal, SettingRow, Spinner, confirmDialog } from '../../components/ui';
import { DAYS, ORDER_STATUS, PAYMENT_STATUS, hasHours, isOpenNow, slotsText, type DayKey, type Order, type OrderStatus, type Product, type PublicBusiness } from './types';

/** small loader: data, error and a reload function */
function useFetch<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data: T | null; error: string | null }>({ data: null, error: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    fn().then(
      (data) => alive && setState({ data, error: null }),
      (e) => alive && setState((s) => ({ data: s.data, error: errorText(e) })),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1) };
}

const todayKey = (): DayKey => (['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const)[new Date().getDay()];

function OpenBadge({ b }: { b: PublicBusiness }) {
  if (!hasHours(b.hours)) return null;
  const open = isOpenNow(b.hours);
  return <span className={`tag${open ? ' brand' : ''}`}>{open ? 'Jetzt geöffnet' : 'Jetzt geschlossen'}</span>;
}

/* ───────────────────────── business info (chat info panel) ───────────────────────── */

export function BusinessInfo({ businessId, onCatalog }: { businessId: string; onCatalog: () => void }) {
  const b = useFetch(() => api<PublicBusiness>(`/business/${businessId}/profile`), [businessId]);
  const [week, setWeek] = useState(false);
  if (!b.data) return b.error ? null : <div className="center" style={{ padding: 16 }}><Spinner late /></div>;
  const p = b.data;
  const tk = todayKey();
  const tz = p.hours.timezone && p.hours.timezone !== Intl.DateTimeFormat().resolvedOptions().timeZone ? p.hours.timezone : null;
  return (
    <div className="settings-group biz-info">
      <div className="section-title">
        Unternehmen
        {p.verified && (
          <span className="brand-text" style={{ marginLeft: 6 }}>
            <BadgeCheck size={14} style={{ verticalAlign: -2 }} /> verifiziert
          </span>
        )}
      </div>
      {(p.category || p.description) && (
        <div style={{ padding: '4px 18px 10px' }}>
          {p.category && <div className="small muted">{p.category}</div>}
          {p.description && <p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>{p.description}</p>}
        </div>
      )}
      {hasHours(p.hours) && (
        <>
          <SettingRow
            icon={<Clock size={20} />}
            title={
              <>
                <OpenBadge b={p} /> <span className="small">Heute: {slotsText(p.hours[tk])}</span>
              </>
            }
            sub={week ? undefined : 'Alle Öffnungszeiten anzeigen'}
            onClick={() => setWeek(!week)}
          />
          {week && (
            <table className="hours-table">
              <tbody>
                {DAYS.map(([k, long]) => (
                  <tr key={k} className={k === tk ? 'today' : undefined}>
                    <th scope="row">{long}</th>
                    <td>{slotsText(p.hours[k])}</td>
                  </tr>
                ))}
              </tbody>
              {tz && (
                <tfoot>
                  <tr>
                    <td colSpan={2} className="tiny muted">
                      Zeitzone: {tz.replace(/_/g, ' ')}
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          )}
        </>
      )}
      {p.address && (
        <SettingRow
          icon={<MapPin size={20} />}
          title={<span style={{ whiteSpace: 'pre-wrap' }}>{p.address}</span>}
          sub={p.latitude != null ? 'Auf der Karte ansehen' : undefined}
          onClick={
            p.latitude != null && p.longitude != null
              ? () => window.open(`https://www.openstreetmap.org/?mlat=${p.latitude}&mlon=${p.longitude}#map=17/${p.latitude}/${p.longitude}`, '_blank', 'noopener,noreferrer')
              : undefined
          }
        />
      )}
      {p.website && (
        <SettingRow
          icon={<Globe size={20} />}
          title={p.website.replace(/^https?:\/\//, '').replace(/\/$/, '')}
          onClick={() => window.open(p.website!, '_blank', 'noopener,noreferrer')}
          right={<ExternalLink size={16} className="muted" />}
        />
      )}
      {p.email && <SettingRow icon={<Mail size={20} />} title={p.email} onClick={() => (window.location.href = `mailto:${p.email}`)} />}
      <SettingRow icon={<ShoppingBag size={20} />} title="Katalog ansehen" sub="Produkte ansehen und bestellen" onClick={onCatalog} right={<ChevronRight size={18} />} />
    </div>
  );
}

/* ───────────────────────── catalog, cart and checkout ───────────────────────── */

interface CartLine {
  productId: string;
  variant: Record<string, string> | null;
  qty: number;
}

const sameVariant = (a: CartLine['variant'], b: CartLine['variant']) => JSON.stringify(a ?? {}) === JSON.stringify(b ?? {});

function unitPrice(p: Product, variant: Record<string, string> | null): number {
  let c = p.priceCents;
  for (const v of p.variants) {
    const opt = v.options.find((o) => o.label === variant?.[v.name]);
    if (opt) c += opt.priceDeltaCents;
  }
  return Math.max(0, c);
}

/** the cart is kept per account and business on this device */
function useCart(businessId: string) {
  const userId = useApp((s) => s.userId);
  const key = `verda:cart:${userId}:${businessId}`;
  const [lines, setLines] = useState<CartLine[]>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(key) ?? '[]');
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    if (lines.length) localStorage.setItem(key, JSON.stringify(lines));
    else localStorage.removeItem(key);
  }, [key, lines]);
  return {
    lines,
    add: (l: CartLine) =>
      setLines((ls) => {
        const i = ls.findIndex((x) => x.productId === l.productId && sameVariant(x.variant, l.variant));
        if (i < 0) return [...ls, l];
        return ls.map((x, j) => (j === i ? { ...x, qty: Math.min(999, x.qty + l.qty) } : x));
      }),
    setQty: (i: number, qty: number) => setLines((ls) => (qty <= 0 ? ls.filter((_, j) => j !== i) : ls.map((x, j) => (j === i ? { ...x, qty: Math.min(999, qty) } : x)))),
    clear: () => setLines([]),
  };
}

function Qty({ value, onChange, label, min = 1 }: { value: number; onChange: (n: number) => void; label: string; min?: number }) {
  return (
    <div className="qty" role="group" aria-label={label}>
      <button className="icon-btn" onClick={() => onChange(value - 1)} disabled={value <= min} aria-label="Weniger">
        <Minus size={16} />
      </button>
      <output aria-live="polite">{value}</output>
      <button className="icon-btn" onClick={() => onChange(value + 1)} disabled={value >= 999} aria-label="Mehr">
        <Plus size={16} />
      </button>
    </div>
  );
}

export function CatalogModal({ businessId, onClose }: { businessId: string; onClose: () => void }) {
  const nav = useNavigate();
  const myId = useApp((s) => s.userId);
  const biz = useFetch(() => api<PublicBusiness>(`/business/${businessId}/profile`), [businessId]);
  const catalog = useFetch(() => api<Product[]>(`/business/${businessId}/catalog`), [businessId]);
  const cart = useCart(businessId);
  const [view, setView] = useState<{ kind: 'list' } | { kind: 'product'; id: string } | { kind: 'cart' }>({ kind: 'list' });
  const [q, setQ] = useState('');
  const own = businessId === myId;
  const products = useMemo(() => catalog.data ?? [], [catalog.data]);
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const lines = cart.lines.map((l) => {
    const p = byId.get(l.productId);
    return { ...l, product: p, unit: p ? unitPrice(p, l.variant) : 0, ok: !!p && p.available };
  });
  const count = cart.lines.reduce((a, l) => a + l.qty, 0);
  const total = lines.reduce((a, l) => a + (l.ok ? l.unit * l.qty : 0), 0);
  const currency = lines.find((l) => l.product)?.product?.currency ?? products[0]?.currency ?? 'EUR';
  const name = biz.data?.name ?? 'Katalog';
  const shown = q.trim() ? products.filter((p) => `${p.name} ${p.description}`.toLowerCase().includes(q.trim().toLowerCase())) : products;

  const back = view.kind !== 'list' && (
    <button className="icon-btn" onClick={() => setView({ kind: 'list' })} aria-label="Zurück zum Katalog">
      <ArrowLeft size={20} />
    </button>
  );

  let body: ReactNode;
  if (catalog.error) body = <EmptyState icon={<Package size={36} />} title="Katalog nicht verfügbar" text={catalog.error} />;
  else if (!catalog.data) body = <div className="center" style={{ padding: 40 }}><Spinner late /></div>;
  else if (view.kind === 'product' && byId.get(view.id))
    body = (
      <ProductView
        p={byId.get(view.id)!}
        canOrder={!own}
        onAdd={(l) => {
          cart.add(l);
          toast('In den Warenkorb gelegt', 'success');
          setView({ kind: 'list' });
        }}
      />
    );
  else if (view.kind === 'cart')
    body = (
      <Checkout
        businessId={businessId}
        lines={lines}
        total={total}
        currency={currency}
        onQty={cart.setQty}
        onOrdered={(chatId, number) => {
          cart.clear();
          toast(`Bestellung #${number} gesendet`, 'success');
          onClose();
          nav(`/chats/${chatId}`);
        }}
      />
    );
  else
    body = (
      <>
        {biz.data && (
          <div className="shop-head">
            <div className="grow">
              {biz.data.category && <div className="small muted">{biz.data.category}</div>}
              <OpenBadge b={biz.data} />
            </div>
          </div>
        )}
        {own && <div className="notice warn">Das ist dein eigener Katalog. So sieht ihn deine Kundschaft (ohne ausgeblendete Produkte).</div>}
        {products.length > 8 && (
          <div className="search" style={{ margin: '0 0 12px' }}>
            <input placeholder="Im Katalog suchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Im Katalog suchen" />
          </div>
        )}
        {!products.length ? (
          <EmptyState icon={<Package size={36} />} title="Noch keine Produkte" text="Dieses Unternehmen hat noch keinen Katalog angelegt." />
        ) : (
          <ul className="shop-grid">
            {shown.filter((p) => !p.hidden).map((p) => (
              <li key={p.id}>
                <button className={`product-card${p.available ? '' : ' unavailable'}`} onClick={() => setView({ kind: 'product', id: p.id })}>
                  <span className="product-img">{p.images[0] ? <img src={absMedia(p.images[0])} alt="" loading="lazy" /> : <Package size={28} />}</span>
                  <span className="product-name">{p.name}</span>
                  <span className="product-price">
                    {p.variants.some((v) => v.options.some((o) => o.priceDeltaCents > 0)) && 'ab '}
                    {fmtMoney(p.priceCents, p.currency)}
                  </span>
                  {!p.available && <span className="tag warn">nicht verfügbar</span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </>
    );

  return (
    <Modal
      title={
        <span className="row" style={{ gap: 6 }}>
          {back}
          <span className="ellipsis">{view.kind === 'cart' ? 'Warenkorb' : name}</span>
          {biz.data?.verified && <BadgeCheck size={16} className="brand-text" aria-label="verifiziert" />}
        </span>
      }
      onClose={onClose}
      wide
      footer={
        view.kind !== 'cart' && count > 0 && !own ? (
          <button className="btn block shop-bar" onClick={() => setView({ kind: 'cart' })}>
            <ShoppingCart size={18} /> Warenkorb ({count}) · {fmtMoney(total, currency)}
          </button>
        ) : undefined
      }
    >
      <div className="shop">{body}</div>
    </Modal>
  );
}

function ProductView({ p, canOrder, onAdd }: { p: Product; canOrder: boolean; onAdd: (l: CartLine) => void }) {
  const [img, setImg] = useState(0);
  const [qty, setQty] = useState(1);
  const groups = p.variants.filter((v) => v.options.length);
  const [variant, setVariant] = useState<Record<string, string>>(() => Object.fromEntries(groups.map((v) => [v.name, v.options[0].label])));
  const unit = unitPrice(p, variant);
  return (
    <div className="product-detail">
      {p.images.length > 0 && (
        <div className="gallery">
          <img src={absMedia(p.images[img])} alt={`${p.name}, Bild ${img + 1} von ${p.images.length}`} />
          {p.images.length > 1 && (
            <div className="gallery-thumbs">
              {p.images.map((src, i) => (
                <button key={src} className={i === img ? 'active' : ''} onClick={() => setImg(i)} aria-label={`Bild ${i + 1}`} aria-pressed={i === img}>
                  <img src={absMedia(src)} alt="" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <h3 style={{ margin: '12px 0 4px' }}>{p.name}</h3>
      <div className="product-price big">{fmtMoney(unit, p.currency)}</div>
      {!p.available && <p className="notice warn">Derzeit nicht verfügbar.</p>}
      {p.description && <p style={{ whiteSpace: 'pre-wrap' }}>{p.description}</p>}
      {p.url && (
        <a className="link-btn" href={p.url} target="_blank" rel="noopener noreferrer">
          Mehr Informationen <ExternalLink size={13} style={{ verticalAlign: -2 }} />
        </a>
      )}
      {canOrder && p.available && (
        <>
          {groups.map((v) => (
            <div className="field" key={v.name}>
              <label htmlFor={`v-${v.name}`}>{v.name}</label>
              <select id={`v-${v.name}`} className="select" value={variant[v.name]} onChange={(e) => setVariant({ ...variant, [v.name]: e.target.value })}>
                {v.options.map((o) => (
                  <option key={o.label} value={o.label}>
                    {o.label}
                    {o.priceDeltaCents ? ` (${o.priceDeltaCents > 0 ? '+' : '−'}${fmtMoney(Math.abs(o.priceDeltaCents), p.currency)})` : ''}
                  </option>
                ))}
              </select>
            </div>
          ))}
          <div className="row" style={{ gap: 12, marginTop: 8 }}>
            <Qty value={qty} onChange={setQty} label="Menge" />
            <button className="btn grow" onClick={() => onAdd({ productId: p.id, variant: groups.length ? variant : null, qty })}>
              <ShoppingCart size={17} /> In den Warenkorb · {fmtMoney(unit * qty, p.currency)}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function Checkout({
  businessId,
  lines,
  total,
  currency,
  onQty,
  onOrdered,
}: {
  businessId: string;
  lines: (CartLine & { product?: Product; unit: number; ok: boolean })[];
  total: number;
  currency: string;
  onQty: (i: number, qty: number) => void;
  onOrdered: (chatId: string, number: number) => void;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const blocked = lines.some((l) => !l.ok);
  const send = async () => {
    setBusy(true);
    try {
      const r = await api<{ order: Order; chatId: string }>(`/business/${businessId}/orders`, {
        body: { items: lines.map((l) => ({ productId: l.productId, qty: l.qty, ...(l.variant ? { variant: l.variant } : {}) })), note: note.trim() },
      });
      onOrdered(r.chatId, r.order.number);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  if (!lines.length) return <EmptyState icon={<ShoppingCart size={36} />} title="Dein Warenkorb ist leer" />;
  return (
    <div className="col" style={{ gap: 12 }}>
      <ul className="plain-list cart-lines">
        {lines.map((l, i) => (
          <li key={`${l.productId}-${i}`} className={l.ok ? '' : 'unavailable'}>
            <span className="product-thumb">{l.product?.images[0] ? <img src={absMedia(l.product.images[0])} alt="" /> : <Package size={20} />}</span>
            <span className="grow" style={{ minWidth: 0 }}>
              <span className="ellipsis" style={{ display: 'block' }}>
                {l.product?.name ?? 'Produkt'}
              </span>
              {l.variant && (
                <span className="tiny muted">
                  {Object.entries(l.variant)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(', ')}
                </span>
              )}
              {!l.ok && <span className="tiny danger-text" style={{ display: 'block' }}>Nicht mehr verfügbar – bitte entfernen</span>}
            </span>
            {l.ok && <Qty value={l.qty} onChange={(n) => onQty(i, n)} label={`Menge ${l.product?.name ?? ''}`} min={0} />}
            <span className="num nowrap">{l.ok ? fmtMoney(l.unit * l.qty, currency) : ''}</span>
            <button className="icon-btn" onClick={() => onQty(i, 0)} aria-label="Entfernen">
              <Trash2 size={16} />
            </button>
          </li>
        ))}
      </ul>
      <div className="row cart-total">
        <span className="grow">Summe</span>
        <b>{fmtMoney(total, currency)}</b>
      </div>
      <div className="field" style={{ margin: 0 }}>
        <label htmlFor="co-note">Nachricht an das Unternehmen (optional)</label>
        <textarea id="co-note" className="textarea" rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. Abholzeit oder Lieferhinweis" />
      </div>
      <p className="tiny muted" style={{ margin: 0 }}>
        Die Bestellung erscheint im Chat mit dem Unternehmen. Bezahlung und Abholung oder Lieferung klärst du direkt dort. Bestellnummer, Artikel und Preise sieht der Verda-Server, damit das Unternehmen sie verwalten kann.
      </p>
      <button className="btn block" disabled={busy || blocked} onClick={() => void send()}>
        {busy ? <Spinner size={16} /> : <Check size={17} />} Bestellung senden · {fmtMoney(total, currency)}
      </button>
    </div>
  );
}

/* ───────────────────────── orders in chats ───────────────────────── */

export function OrderBlock({ m }: { m: LocalMessage }) {
  const s = m.system ?? {};
  const [open, setOpen] = useState(false);
  const items: { name: string; qty: number; variant?: Record<string, string> | null }[] = Array.isArray(s.items) ? s.items : [];
  return (
    <div className="order-block">
      <div className="row" style={{ gap: 8 }}>
        <span className={`order-ic${s.status === 'cancelled' ? ' cancelled' : ''}`} aria-hidden>
          {s.status === 'cancelled' ? <XCircle size={20} /> : s.type === 'order' ? <ShoppingBag size={20} /> : <Package size={20} />}
        </span>
        <div className="grow" style={{ minWidth: 0 }}>
          <div>
            <b>{s.type === 'order' ? `Bestellung #${s.number}` : s.text}</b>
          </div>
          <div className="tiny muted">{s.type === 'order' ? `${items.reduce((a, i) => a + (i.qty ?? 0), 0)} Artikel · ${fmtMoney(s.totalCents ?? 0, s.currency ?? 'EUR')}` : `Bestellung #${s.number}`}</div>
        </div>
      </div>
      {s.type === 'order' && items.length > 0 && (
        <ul className="order-block-items">
          {items.slice(0, 3).map((i, idx) => (
            <li key={idx}>
              {i.qty} × {i.name}
              {i.variant && Object.keys(i.variant).length > 0 && <span className="muted"> ({Object.values(i.variant).join(', ')})</span>}
            </li>
          ))}
          {items.length > 3 && <li className="muted">und {items.length - 3} weitere</li>}
        </ul>
      )}
      {s.orderId && (
        <button className="btn secondary small block" onClick={(e) => (e.stopPropagation(), setOpen(true))}>
          Details ansehen
        </button>
      )}
      {open && <OrderDetailModal orderId={s.orderId} onClose={() => setOpen(false)} />}
    </div>
  );
}

const STEPS: OrderStatus[] = ['pending', 'accepted', 'preparing', 'shipped', 'completed'];

type OrderView = Order & { viewer: 'customer' | 'business' };

export function OrderDetailModal({ orderId, onClose, showChat }: { orderId: string; onClose: () => void; showChat?: boolean }) {
  const nav = useNavigate();
  const o = useFetch(() => api<OrderView>(`/orders/${orderId}`), [orderId]);
  const [busy, setBusy] = useState(false);
  const reload = o.reload;
  useEffect(() => on('ws:order:update', (d: { orderId?: string }) => d?.orderId === orderId && reload()), [orderId, reload]);

  const cancel = async () => {
    if (!(await confirmDialog('Bestellung stornieren?', 'Das Unternehmen wird im Chat benachrichtigt.', { danger: true, confirmLabel: 'Stornieren' }))) return;
    setBusy(true);
    try {
      await api(`/orders/${orderId}/cancel`, { method: 'POST' });
      toast('Bestellung storniert', 'success');
      reload();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const chat = async (userId: string) => {
    const id = await openDirectChat(userId);
    if (id) {
      onClose();
      nav(`/chats/${id}`);
    }
  };

  const d = o.data;
  const step = d ? STEPS.indexOf(d.status) : -1;
  return (
    <Modal title={d ? `Bestellung #${d.number}` : 'Bestellung'} onClose={onClose}>
      {o.error && !d && <p className="notice error">{o.error}</p>}
      {!d && !o.error && (
        <div className="center" style={{ padding: 30 }}>
          <Spinner late />
        </div>
      )}
      {d && (
        <div className="col" style={{ gap: 14 }}>
          <div className="small muted">
            {d.viewer === 'customer' ? d.businessName : profileName(d.customer ?? null, 'Gelöschtes Konto')} · {fmtDateTime(d.createdAt)}
          </div>
          {d.status === 'cancelled' ? (
            <div className="notice error">
              <XCircle size={18} /> Storniert
            </div>
          ) : (
            <ol className="order-steps" aria-label="Status der Bestellung">
              {STEPS.map((s, i) => (
                <li key={s} className={i < step ? 'done' : i === step ? 'current' : ''} aria-current={i === step ? 'step' : undefined}>
                  <span className="dot" aria-hidden>
                    {i < step && <Check size={12} />}
                  </span>
                  <span>{ORDER_STATUS[s]}</span>
                </li>
              ))}
            </ol>
          )}
          <table className="table compact order-items">
            <tbody>
              {d.items.map((i, idx) => (
                <tr key={idx}>
                  <td className="num nowrap">{i.qty} ×</td>
                  <td>
                    {i.name}
                    {i.variant && Object.keys(i.variant).length > 0 && (
                      <div className="tiny muted">
                        {Object.entries(i.variant)
                          .map(([k, v]) => `${k}: ${v}`)
                          .join(', ')}
                      </div>
                    )}
                  </td>
                  <td className="num nowrap">{fmtMoney(i.unitPriceCents * i.qty, d.currency)}</td>
                </tr>
              ))}
              <tr className="total">
                <td />
                <td>Summe</td>
                <td className="num nowrap">{fmtMoney(d.totalCents, d.currency)}</td>
              </tr>
            </tbody>
          </table>
          <div className="row" style={{ gap: 8 }}>
            <span className={`tag${d.paymentStatus === 'paid' ? ' brand' : ''}`}>{PAYMENT_STATUS[d.paymentStatus]}</span>
            <span className="tiny muted">Bezahlung wird direkt mit dem Unternehmen geklärt.</span>
          </div>
          {d.note && <p className="order-note">„{d.note}“</p>}
          <div className="admin-actions">
            {d.viewer === 'customer' && d.status === 'pending' && (
              <button className="btn secondary small danger-text" disabled={busy} onClick={() => void cancel()}>
                <XCircle size={15} /> Stornieren
              </button>
            )}
            {d.viewer === 'customer' && showChat && (
              <button className="btn secondary small" onClick={() => void chat(d.businessId)}>
                Chat mit {d.businessName}
              </button>
            )}
            {d.viewer === 'business' && (
              <button className="btn secondary small" onClick={() => (onClose(), nav('/business/orders'))}>
                In Verda Business bearbeiten
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

/* ───────────────────────── settings: my orders ───────────────────────── */

export function MyOrders() {
  const list = useFetch(() => api<Order[]>('/orders'), []);
  const [open, setOpen] = useState<string | null>(null);
  const reload = list.reload;
  useEffect(() => on('ws:order:update', reload), [reload]);
  if (list.error && !list.data) return <p className="notice error" style={{ margin: 16 }}>{list.error}</p>;
  if (!list.data)
    return (
      <div className="center" style={{ padding: 40 }}>
        <Spinner late />
      </div>
    );
  if (!list.data.length) return <EmptyState icon={<ShoppingBag size={36} />} title="Noch keine Bestellungen" text="Bestellungen, die du über den Katalog eines Unternehmens aufgibst, findest du hier." />;
  return (
    <div className="settings-group">
      {list.data.map((o) => (
        <button key={o.id} className="setting" onClick={() => setOpen(o.id)}>
          <span className="ic">{o.status === 'cancelled' ? <XCircle size={21} /> : <ShoppingBag size={21} />}</span>
          <span className="txt">
            <div className="ellipsis">
              {o.businessName} · #{o.number}
            </div>
            <div className="sub">
              {fmtDateTime(o.createdAt)} · {fmtMoney(o.totalCents, o.currency)}
            </div>
          </span>
          <span className={`tag${o.status === 'cancelled' ? ' danger' : o.status === 'completed' ? '' : ' brand'}`}>{ORDER_STATUS[o.status]}</span>
        </button>
      ))}
      {open && <OrderDetailModal orderId={open} onClose={() => setOpen(null)} showChat />}
    </div>
  );
}
