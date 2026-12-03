/**
 * Customer side of Verda Business: business info in the chat profile, product catalog with cart
 * and checkout, and the order card shown in the chat.
 * Orders are processed by the Verda server (they are business transactions, not end-to-end encrypted chat content).
 */
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Clock, CreditCard, ExternalLink, Globe, Mail, MapPin, Minus, Package, Plus, ShieldCheck, ShoppingBag, ShoppingCart, Store, Trash2 } from 'lucide-react';
import { absMedia, api, errorText } from '../../lib/api';
import { toast, useApp } from '../../lib/store';
import { openLink } from '../chats/MessageBubble';
import {
  ORDER_STATUS,
  PAYMENT_STATUS,
  hoursSummary,
  money,
  orderItemsCount,
  variantText,
  type Order,
  type OrderItem,
  type OrderStatus,
  type Payments,
  type Product,
  type PublicBusiness,
} from '../../lib/business';
import { EmptyState, Modal, Spinner } from '../../components/ui';

/* ───────────── business info (chat profile) ───────────── */

export function useBusinessProfile(businessId: string | null | undefined) {
  const [biz, setBiz] = useState<PublicBusiness | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!businessId) return;
    let alive = true;
    setError(false);
    api<PublicBusiness>(`/business/${businessId}/profile`)
      .then((b) => alive && setBiz(b))
      .catch(() => alive && setError(true));
    return () => {
      alive = false;
    };
  }, [businessId]);
  return { biz, error };
}

export function BusinessInfo({ businessId }: { businessId: string }) {
  const { biz, error } = useBusinessProfile(businessId);
  const [catalog, setCatalog] = useState(false);
  if (error) return null;
  if (!biz)
    return (
      <div className="settings-group pad">
        <Spinner size={18} />
      </div>
    );
  return (
    <div className="settings-group biz-info">
      <div className="section-title">
        <Store size={14} style={{ verticalAlign: -2 }} /> Unternehmen{biz.verified && <span className="tag brand" style={{ marginLeft: 8 }}><ShieldCheck size={12} /> Verifiziert</span>}
      </div>
      {biz.category && <div className="setting"><span className="ic"><Store size={20} /></span><span className="txt">{biz.category}</span></div>}
      {biz.description && <p className="biz-desc">{biz.description}</p>}
      <div className="setting">
        <span className="ic"><Clock size={20} /></span>
        <span className="txt">
          <div className={biz.openNow ? 'brand-text' : 'danger-text'}>{biz.openNow ? 'Jetzt geöffnet' : 'Jetzt geschlossen'}</div>
          <div className="sub">{hoursSummary(biz.hours)}</div>
        </span>
      </div>
      {biz.address && (
        <button className="setting" onClick={() => void openLink(`https://www.openstreetmap.org/search?query=${encodeURIComponent(biz.address)}`)}>
          <span className="ic"><MapPin size={20} /></span>
          <span className="txt">{biz.address}</span>
          <ExternalLink size={15} className="muted" />
        </button>
      )}
      {biz.website && (
        <button className="setting" onClick={() => void openLink(biz.website!)}>
          <span className="ic"><Globe size={20} /></span>
          <span className="txt ellipsis">{biz.website.replace(/^https?:\/\//, '')}</span>
          <ExternalLink size={15} className="muted" />
        </button>
      )}
      {biz.email && (
        <a className="setting" href={`mailto:${biz.email}`} style={{ textDecoration: 'none' }}>
          <span className="ic"><Mail size={20} /></span>
          <span className="txt">{biz.email}</span>
        </a>
      )}
      <div className="pad" style={{ paddingTop: 4 }}>
        <button className="btn block" onClick={() => setCatalog(true)}>
          <ShoppingBag size={18} /> Katalog ansehen
        </button>
      </div>
      {catalog && <CatalogModal businessId={businessId} onClose={() => setCatalog(false)} />}
    </div>
  );
}

/* ───────────── catalog + cart ───────────── */

interface CartLine {
  key: string;
  productId: string;
  qty: number;
  variant: Record<string, string>;
}

const cartKey = (businessId: string) => `verda.cart.${businessId}`;
const lineKey = (productId: string, variant: Record<string, string>) => `${productId}|${JSON.stringify(Object.entries(variant).sort())}`;

function unitPrice(p: Product, variant: Record<string, string>) {
  let cents = p.priceCents;
  for (const [name, label] of Object.entries(variant)) {
    const opt = p.variants.find((v) => v.name === name)?.options.find((o) => o.label === label);
    cents += opt?.priceDeltaCents ?? 0;
  }
  return cents;
}

export function CatalogModal({ businessId, onClose }: { businessId: string; onClose: () => void }) {
  const nav = useNavigate();
  const myId = useApp((s) => s.userId);
  const own = myId === businessId;
  const { biz } = useBusinessProfile(businessId);
  const [products, setProducts] = useState<Product[] | null>(null);
  const [view, setView] = useState<{ kind: 'list' } | { kind: 'product'; id: string } | { kind: 'cart' } | { kind: 'done'; order: Order; chatId: string; payment: Payments }>({ kind: 'list' });
  const [cart, setCart] = useState<CartLine[]>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(cartKey(businessId)) || '[]');
    } catch {
      return [];
    }
  });
  const [q, setQ] = useState('');
  useEffect(() => {
    api<Product[]>(`/business/${businessId}/catalog`)
      .then(setProducts)
      .catch((e) => {
        toast(errorText(e), 'error');
        setProducts([]);
      });
  }, [businessId]);
  useEffect(() => {
    sessionStorage.setItem(cartKey(businessId), JSON.stringify(cart));
  }, [cart, businessId]);

  const byId = useMemo(() => new Map((products ?? []).map((p) => [p.id, p])), [products]);
  const lines = cart.filter((l) => byId.has(l.productId));
  const count = lines.reduce((a, l) => a + l.qty, 0);
  const currency = lines.length ? byId.get(lines[0].productId)!.currency : 'EUR';
  const total = lines.reduce((a, l) => a + unitPrice(byId.get(l.productId)!, l.variant) * l.qty, 0);
  const shown = (products ?? []).filter((p) => !q.trim() || `${p.name} ${p.description}`.toLowerCase().includes(q.trim().toLowerCase()));

  const add = (p: Product, variant: Record<string, string>, qty: number) => {
    if (lines.length && byId.get(lines[0].productId)!.currency !== p.currency) return toast('Produkte mit unterschiedlichen Währungen bitte getrennt bestellen.', 'error');
    const key = lineKey(p.id, variant);
    setCart((c) => {
      const ex = c.find((l) => l.key === key);
      return ex ? c.map((l) => (l.key === key ? { ...l, qty: Math.min(999, l.qty + qty) } : l)) : [...c, { key, productId: p.id, qty, variant }];
    });
    toast(`${p.name} im Warenkorb`, 'success');
  };
  const setQty = (key: string, qty: number) => setCart((c) => (qty <= 0 ? c.filter((l) => l.key !== key) : c.map((l) => (l.key === key ? { ...l, qty: Math.min(999, qty) } : l))));

  const title =
    view.kind === 'cart' ? 'Warenkorb' : view.kind === 'done' ? 'Bestellung gesendet' : view.kind === 'product' ? (byId.get(view.id)?.name ?? 'Produkt') : biz ? `Katalog · ${biz.name}` : 'Katalog';
  const back = view.kind === 'product' || view.kind === 'cart';

  return (
    <Modal
      wide
      title={
        <span className="row" style={{ gap: 6 }}>
          {back && (
            <button className="icon-btn" onClick={() => setView({ kind: 'list' })} aria-label="Zurück">
              <ArrowLeft size={18} />
            </button>
          )}
          <span className="ellipsis">{title}</span>
        </span>
      }
      onClose={onClose}
      headerExtra={
        !own && view.kind !== 'cart' && view.kind !== 'done' ? (
          <button className="btn secondary small" onClick={() => setView({ kind: 'cart' })} aria-label={`Warenkorb (${count})`}>
            <ShoppingCart size={16} /> {count}
          </button>
        ) : undefined
      }
    >
      {own && view.kind === 'list' && <div className="notice" style={{ marginBottom: 12 }}>Vorschau: So sehen Kundinnen und Kunden deinen Katalog (ausgeblendete Produkte siehst nur du).</div>}
      {view.kind === 'list' &&
        (!products ? (
          <div className="center pad">
            <Spinner />
          </div>
        ) : !products.length ? (
          <EmptyState icon={<Package size={36} />} title="Noch keine Produkte" text="Dieses Unternehmen hat noch keinen Katalog veröffentlicht." />
        ) : (
          <>
            {products.length > 6 && (
              <div className="search" style={{ margin: '0 0 12px' }}>
                <input placeholder="Katalog durchsuchen" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Katalog durchsuchen" />
              </div>
            )}
            <div className="product-grid">
              {shown.map((p) => (
                <button key={p.id} className={`product-card${!p.available || p.hidden ? ' unavailable' : ''}`} onClick={() => setView({ kind: 'product', id: p.id })}>
                  <div className="product-img">{p.images[0] ? <img src={absMedia(p.images[0])} alt="" loading="lazy" /> : <Package size={34} />}</div>
                  <div className="product-name">{p.name}</div>
                  <div className="product-price">{money(p.priceCents, p.currency)}</div>
                  {!p.available && <span className="tag warn">Nicht verfügbar</span>}
                  {p.hidden && <span className="tag">Ausgeblendet</span>}
                </button>
              ))}
            </div>
          </>
        ))}
      {view.kind === 'product' && byId.get(view.id) && <ProductDetail p={byId.get(view.id)!} own={own} onAdd={(v, n) => (add(byId.get(view.id)!, v, n), setView({ kind: 'list' }))} />}
      {view.kind === 'cart' && (
        <CartView
          businessId={businessId}
          lines={lines}
          byId={byId}
          total={total}
          currency={currency}
          payments={biz?.payments}
          setQty={setQty}
          onOrdered={(order, chatId, payment) => {
            setCart([]);
            setView({ kind: 'done', order, chatId, payment });
          }}
        />
      )}
      {view.kind === 'done' && (
        <div className="col" style={{ alignItems: 'center', textAlign: 'center', gap: 12 }}>
          <ShoppingBag size={42} color="var(--brand)" />
          <h3 style={{ margin: 0 }}>Bestellung #{view.order.number} gesendet</h3>
          <p className="muted" style={{ margin: 0 }}>
            {biz?.name ?? 'Das Unternehmen'} wurde benachrichtigt. Status-Updates erhältst du im Chat.
          </p>
          <PaymentHint payment={view.payment} />
          <button
            className="btn"
            onClick={() => {
              onClose();
              nav(`/chats/${view.chatId}`);
            }}
          >
            Zum Chat
          </button>
        </div>
      )}
    </Modal>
  );
}

function ProductDetail({ p, own, onAdd }: { p: Product; own: boolean; onAdd: (variant: Record<string, string>, qty: number) => void }) {
  const [img, setImg] = useState(0);
  const [qty, setQty] = useState(1);
  const [variant, setVariant] = useState<Record<string, string>>(() => Object.fromEntries(p.variants.filter((v) => v.options.length).map((v) => [v.name, v.options[0].label])));
  const price = unitPrice(p, variant);
  return (
    <div className="product-detail">
      {p.images.length > 0 && (
        <div className="col" style={{ gap: 6 }}>
          <img className="product-hero" src={absMedia(p.images[img])} alt={p.name} />
          {p.images.length > 1 && (
            <div className="row wrap" style={{ gap: 6 }}>
              {p.images.map((u, i) => (
                <button key={u} className={`thumb-btn${i === img ? ' on' : ''}`} onClick={() => setImg(i)} aria-label={`Bild ${i + 1}`}>
                  <img src={absMedia(u)} alt="" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="col" style={{ gap: 10 }}>
        <div className="product-price big">{money(price * qty, p.currency)}</div>
        {qty > 1 && <div className="tiny muted">{money(price, p.currency)} pro Stück</div>}
        {p.description && <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>{p.description}</p>}
        {p.sku && <div className="tiny muted">Art.-Nr. {p.sku}</div>}
        {p.variants
          .filter((v) => v.options.length)
          .map((v) => (
            <label key={v.name} className="field" style={{ margin: 0 }}>
              <span className="field-label">{v.name}</span>
              <select className="select" value={variant[v.name]} onChange={(e) => setVariant({ ...variant, [v.name]: e.target.value })}>
                {v.options.map((o) => (
                  <option key={o.label} value={o.label}>
                    {o.label}
                    {o.priceDeltaCents ? ` (${o.priceDeltaCents > 0 ? '+' : '−'}${money(Math.abs(o.priceDeltaCents), p.currency)})` : ''}
                  </option>
                ))}
              </select>
            </label>
          ))}
        {p.url && (
          <button className="link-btn" onClick={() => void openLink(p.url!)}>
            <ExternalLink size={14} /> Mehr auf der Website
          </button>
        )}
        {!own &&
          (p.available ? (
            <div className="row">
              <div className="qty">
                <button className="icon-btn" onClick={() => setQty(Math.max(1, qty - 1))} aria-label="Weniger">
                  <Minus size={16} />
                </button>
                <span aria-live="polite">{qty}</span>
                <button className="icon-btn" onClick={() => setQty(Math.min(999, qty + 1))} aria-label="Mehr">
                  <Plus size={16} />
                </button>
              </div>
              <button className="btn grow" onClick={() => onAdd(variant, qty)}>
                <ShoppingCart size={17} /> In den Warenkorb
              </button>
            </div>
          ) : (
            <div className="notice warn">Dieses Produkt ist derzeit nicht verfügbar.</div>
          ))}
      </div>
    </div>
  );
}

function CartView({
  businessId,
  lines,
  byId,
  total,
  currency,
  payments,
  setQty,
  onOrdered,
}: {
  businessId: string;
  lines: CartLine[];
  byId: Map<string, Product>;
  total: number;
  currency: string;
  payments?: Payments;
  setQty: (key: string, qty: number) => void;
  onOrdered: (o: Order, chatId: string, payment: Payments) => void;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  if (!lines.length) return <EmptyState icon={<ShoppingCart size={36} />} title="Dein Warenkorb ist leer" text="Wähle Produkte aus dem Katalog aus." />;
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api<{ order: Order; chatId: string; payment: Payments }>(`/business/${businessId}/orders`, {
        body: { items: lines.map((l) => ({ productId: l.productId, qty: l.qty, variant: Object.keys(l.variant).length ? l.variant : undefined })), note: note.trim() },
      });
      onOrdered(r.order, r.chatId, r.payment);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="col" style={{ gap: 12 }}>
      {lines.map((l) => {
        const p = byId.get(l.productId)!;
        const vt = variantText(l.variant);
        return (
          <div key={l.key} className="cart-line">
            <div className="product-img small">{p.images[0] ? <img src={absMedia(p.images[0])} alt="" /> : <Package size={20} />}</div>
            <div className="grow">
              <div style={{ fontWeight: 600 }}>{p.name}</div>
              {vt && <div className="tiny muted">{vt}</div>}
              <div className="tiny muted">{money(unitPrice(p, l.variant), p.currency)} pro Stück</div>
            </div>
            <div className="qty">
              <button className="icon-btn" onClick={() => setQty(l.key, l.qty - 1)} aria-label="Weniger">
                {l.qty === 1 ? <Trash2 size={15} /> : <Minus size={15} />}
              </button>
              <span>{l.qty}</span>
              <button className="icon-btn" onClick={() => setQty(l.key, l.qty + 1)} aria-label="Mehr">
                <Plus size={15} />
              </button>
            </div>
            <div className="cart-sum">{money(unitPrice(p, l.variant) * l.qty, p.currency)}</div>
          </div>
        );
      })}
      <div className="row" style={{ justifyContent: 'space-between', fontWeight: 700, fontSize: 17 }}>
        <span>Gesamt</span>
        <span>{money(total, currency)}</span>
      </div>
      <label className="field" style={{ margin: 0 }}>
        <span className="field-label">Hinweis an das Unternehmen (optional)</span>
        <textarea className="textarea" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="z. B. Abholung morgen 17 Uhr, Lieferadresse …" />
      </label>
      {payments && <PaymentHint payment={payments} before />}
      <p className="tiny muted" style={{ margin: 0 }}>
        Bestellungen werden vom Verda-Server an das Unternehmen übermittelt und sind – anders als deine Chatnachrichten – nicht Ende-zu-Ende-verschlüsselt.
      </p>
      <button className="btn block" disabled={busy} onClick={() => void submit()}>
        {busy ? <Spinner size={18} /> : <ShoppingBag size={18} />} Verbindlich bestellen · {money(total, currency)}
      </button>
    </div>
  );
}

function PaymentHint({ payment, before }: { payment: Payments; before?: boolean }) {
  if (!payment.enabled)
    return <div className="notice">{before ? 'Die Bezahlung klärst du direkt mit dem Unternehmen (z. B. bei Abholung oder Lieferung).' : 'Die Bezahlung klärst du direkt mit dem Unternehmen im Chat.'}</div>;
  return (
    <div className="notice col" style={{ gap: 6, alignItems: 'stretch' }}>
      <div className="row" style={{ gap: 6, fontWeight: 600 }}>
        <CreditCard size={16} /> Bezahlung
      </div>
      {payment.instructions && <div style={{ whiteSpace: 'pre-wrap' }}>{payment.instructions}</div>}
      {payment.link && !before && (
        <button className="btn small" onClick={() => void openLink(payment.link!)}>
          <ExternalLink size={15} /> Jetzt bezahlen
        </button>
      )}
      {payment.link && before && <div className="tiny muted">Nach der Bestellung erhältst du den Zahlungslink des Unternehmens.</div>}
    </div>
  );
}

/* ───────────── order card in the chat ───────────── */

export function OrderCard({ sys, mine }: { sys: any; mine: boolean }) {
  const [order, setOrder] = useState<Order | null>(null);
  const [payment, setPayment] = useState<Payments | null>(null);
  const [open, setOpen] = useState(false);
  const items: OrderItem[] = Array.isArray(sys?.items) ? sys.items : [];
  const n = orderItemsCount(items);
  const nav = useNavigate();
  const load = async () => {
    setOpen(true);
    const list = await api<Order[]>(mine ? '/orders' : '/business/orders').catch(() => [] as Order[]);
    const o = list.find((x) => x.id === sys.orderId) ?? null;
    setOrder(o);
    if (o && mine) api<PublicBusiness>(`/business/${o.businessId}/profile`).then((b) => setPayment(b.payments)).catch(() => {});
  };
  const status = (order?.status ?? sys?.status ?? 'pending') as OrderStatus;
  return (
    <div className="order-card">
      <div className="row" style={{ gap: 8 }}>
        <span className="order-ic">
          <ShoppingBag size={18} />
        </span>
        <div className="grow">
          <div style={{ fontWeight: 600 }}>Bestellung #{sys?.number}</div>
          <div className="tiny muted">
            {n} Artikel · {money(sys?.totalCents ?? 0, sys?.currency || 'EUR')}
          </div>
        </div>
      </div>
      <ul className="order-items">
        {items.slice(0, open ? items.length : 3).map((i, k) => (
          <li key={k}>
            <span>
              {i.qty}× {i.name}
              {i.variant ? <span className="muted"> ({variantText(i.variant)})</span> : null}
            </span>
            <span className="muted">{money(i.unitPriceCents * i.qty, sys?.currency || 'EUR')}</span>
          </li>
        ))}
        {!open && items.length > 3 && <li className="muted">+ {items.length - 3} weitere</li>}
      </ul>
      {open && order && (
        <div className="tiny" style={{ marginTop: 4 }}>
          Status: <b>{ORDER_STATUS[status]?.label}</b> · {PAYMENT_STATUS[order.paymentStatus]}
          {order.note && <div className="muted">Hinweis: {order.note}</div>}
        </div>
      )}
      {open && mine && payment?.enabled && order?.paymentStatus !== 'paid' && status !== 'cancelled' && (
        <div style={{ marginTop: 6 }}>
          <PaymentHint payment={payment} />
        </div>
      )}
      {open && !mine && order && (
        <button className="link-btn tiny" onClick={(e) => (e.stopPropagation(), nav('/business/orders'))}>
          In Bestellungen verwalten
        </button>
      )}
      {!open && (
        <button className="link-btn tiny" onClick={(e) => (e.stopPropagation(), void load())}>
          Details anzeigen
        </button>
      )}
    </div>
  );
}
