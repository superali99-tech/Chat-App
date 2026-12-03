import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Banknote, MessageSquare, PackageCheck, Search, ShoppingBag, XCircle } from 'lucide-react';
import { api, errorText } from '../../lib/api';
import { on } from '../../lib/bus';
import { openDirectChat } from '../../lib/chatActions';
import { fmtDateTime, fmtMoney, profileName } from '../../lib/format';
import { toast } from '../../lib/store';
import { Avatar, EmptyState, confirmDialog } from '../../components/ui';
import { Chips, LoadError, Loading, useLoad } from '../admin/common';
import { NEXT_STATUS, ORDER_STATUS, PAYMENT_STATUS, type Order, type OrderStatus } from './types';

type Filter = 'open' | 'pending' | 'done' | 'cancelled' | 'all';

const NEXT_LABEL: Partial<Record<OrderStatus, string>> = { pending: 'Annehmen', accepted: 'In Vorbereitung', preparing: 'Versandt / abholbereit', shipped: 'Abschließen' };

export default function Orders() {
  const list = useLoad(() => api<Order[]>('/business/orders'), []);
  const [filter, setFilter] = useState<Filter>('open');
  const [q, setQ] = useState('');
  const reload = list.reload;
  useEffect(() => on('ws:order:update', reload), [reload]);

  const rows = useMemo(() => {
    const term = q.trim().toLowerCase().replace(/^#/, '');
    return (list.data ?? []).filter((o) => {
      const f =
        filter === 'all' ||
        (filter === 'open' && ['pending', 'accepted', 'preparing', 'shipped'].includes(o.status)) ||
        (filter === 'pending' && o.status === 'pending') ||
        (filter === 'done' && o.status === 'completed') ||
        (filter === 'cancelled' && o.status === 'cancelled');
      const t = !term || String(o.number) === term || profileName(o.customer ?? null, '').toLowerCase().includes(term) || o.items.some((i) => i.name.toLowerCase().includes(term));
      return f && t;
    });
  }, [list.data, filter, q]);

  const counts = useMemo(() => {
    const l = list.data ?? [];
    return { open: l.filter((o) => ['pending', 'accepted', 'preparing', 'shipped'].includes(o.status)).length, pending: l.filter((o) => o.status === 'pending').length };
  }, [list.data]);

  return (
    <div className="admin-page">
      <div className="admin-filters">
        <Chips
          label="Bestellungen filtern"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'open', label: `Offen${counts.open ? ` (${counts.open})` : ''}` },
            { value: 'pending', label: `Neu${counts.pending ? ` (${counts.pending})` : ''}` },
            { value: 'done', label: 'Abgeschlossen' },
            { value: 'cancelled', label: 'Storniert' },
            { value: 'all', label: 'Alle' },
          ]}
        />
        <div className="search grow" style={{ margin: 0, minWidth: 200 }}>
          <Search size={17} />
          <input placeholder="Nummer, Kunde oder Produkt" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Bestellungen durchsuchen" />
        </div>
      </div>
      {list.error && <LoadError error={list.error} retry={list.reload} />}
      {!list.data && !list.error && <Loading />}
      {list.data && !rows.length && (
        <EmptyState icon={<ShoppingBag size={36} />} title="Keine Bestellungen" text={list.data.length ? 'Keine Bestellung passt zum Filter.' : 'Sobald Kundschaft über deinen Katalog bestellt, erscheinen die Bestellungen hier und im Chat.'} />
      )}
      <div className={`col${list.loading ? ' refreshing' : ''}`} style={{ gap: 12 }}>
        {rows.map((o) => (
          <OrderCard key={o.id} order={o} onChanged={list.reload} />
        ))}
      </div>
    </div>
  );
}

function OrderCard({ order: o, onChanged }: { order: Order; onChanged: () => void }) {
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const patch = async (body: { status?: OrderStatus; paymentStatus?: Order['paymentStatus'] }, ok: string) => {
    setBusy(true);
    try {
      await api(`/business/orders/${o.id}`, { method: 'PATCH', body });
      toast(ok, 'success');
      onChanged();
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const next = NEXT_STATUS[o.status];
  const chat = async () => {
    if (!o.customerId) return;
    const id = await openDirectChat(o.customerId);
    if (id) nav(`/chats/${id}`);
  };
  const cancel = async () => {
    if (await confirmDialog(`Bestellung #${o.number} stornieren?`, 'Die Kundin oder der Kunde wird im Chat benachrichtigt.', { danger: true, confirmLabel: 'Stornieren' }))
      await patch({ status: 'cancelled' }, 'Bestellung storniert');
  };
  const name = o.customer ? profileName(o.customer) : 'Gelöschtes Konto';
  const closed = o.status === 'completed' || o.status === 'cancelled';

  return (
    <article className={`admin-card order${o.status === 'pending' ? ' new' : ''}`}>
      <header>
        <h3>
          Bestellung #{o.number} <span className={`tag${o.status === 'pending' ? ' warn' : o.status === 'cancelled' ? ' danger' : ' brand'}`}>{ORDER_STATUS[o.status]}</span>{' '}
          <span className={`tag${o.paymentStatus === 'paid' ? ' brand' : ''}`}>{PAYMENT_STATUS[o.paymentStatus]}</span>
        </h3>
        <span className="tiny muted">{fmtDateTime(o.createdAt)}</span>
      </header>
      <div className="row" style={{ gap: 10 }}>
        <Avatar name={name} url={o.customer?.avatarThumbUrl ?? o.customer?.avatarUrl} id={o.customerId ?? o.id} size={36} />
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="ellipsis">{name}</div>
          {o.customer?.phone && <div className="tiny muted">{o.customer.phone}</div>}
        </div>
        {o.customerId && (
          <button className="btn secondary small" onClick={() => void chat()}>
            <MessageSquare size={15} /> Chat
          </button>
        )}
      </div>
      <table className="table compact order-items">
        <tbody>
          {o.items.map((i, idx) => (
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
              <td className="num nowrap">{fmtMoney(i.unitPriceCents * i.qty, o.currency)}</td>
            </tr>
          ))}
          <tr className="total">
            <td />
            <td>Summe</td>
            <td className="num nowrap">{fmtMoney(o.totalCents, o.currency)}</td>
          </tr>
        </tbody>
      </table>
      {o.note && <p className="order-note">„{o.note}“</p>}
      <div className="admin-actions">
        {next && (
          <button className="btn small" disabled={busy} onClick={() => void patch({ status: next }, `Status: ${ORDER_STATUS[next]}`)}>
            <PackageCheck size={15} /> {NEXT_LABEL[o.status]}
          </button>
        )}
        <select className="select small-select" value={o.status} disabled={busy} onChange={(e) => void patch({ status: e.target.value as OrderStatus }, 'Status geändert')} aria-label={`Status von Bestellung ${o.number}`}>
          {Object.entries(ORDER_STATUS).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </select>
        {o.status !== 'cancelled' && (
          <button className="btn secondary small" disabled={busy} onClick={() => void patch({ paymentStatus: o.paymentStatus === 'paid' ? 'unpaid' : 'paid' }, o.paymentStatus === 'paid' ? 'Als nicht bezahlt markiert' : 'Als bezahlt markiert')}>
            <Banknote size={15} /> {o.paymentStatus === 'paid' ? 'Zahlung zurücksetzen' : 'Als bezahlt markieren'}
          </button>
        )}
        {!closed && (
          <button className="btn ghost small danger-text" disabled={busy} onClick={() => void cancel()}>
            <XCircle size={15} /> Stornieren
          </button>
        )}
      </div>
    </article>
  );
}
