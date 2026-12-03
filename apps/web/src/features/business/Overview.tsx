import { useNavigate } from 'react-router-dom';
import { CheckCircle2, ChevronRight, Circle } from 'lucide-react';
import { api } from '../../lib/api';
import { fmtCompact, fmtMoney, fmtNum, listTime } from '../../lib/format';
import { ColumnChart, dailyPoints, StatTile } from '../../components/charts';
import { Card, LoadError, Loading, useLoad } from '../admin/common';
import { useBiz } from './BusinessApp';
import { hasHours, ORDER_STATUS, type Order, type Product } from './types';

interface Stats {
  days: { day: string; messagesIn: number; messagesOut: number; catalogViews: number; orders: number; revenueCents: number }[];
  customers: number;
}

export default function Overview() {
  const nav = useNavigate();
  const { role, profile, businessId } = useBiz();
  const stats = useLoad(() => api<Stats>('/business/stats'), []);
  const orders = useLoad(() => api<Order[]>('/business/orders'), []);
  const products = useLoad(() => api<Product[]>(`/business/${businessId}/catalog`), [businessId]);
  const verification = useLoad(() => (role === 'owner' ? api<{ status: string } | null>('/business/verification') : Promise.resolve(null)), [role]);

  if (!stats.data) return stats.error ? <LoadError error={stats.error} retry={stats.reload} /> : <Loading />;
  const s = stats.data;
  const total = (k: keyof Stats['days'][number]) => s.days.reduce((a, d) => a + Number(d[k] ?? 0), 0);
  const currency = orders.data?.[0]?.currency ?? products.data?.[0]?.currency ?? 'EUR';
  const open = (orders.data ?? []).filter((o) => o.status === 'pending' || o.status === 'accepted' || o.status === 'preparing');

  const steps: [boolean, string, string, string][] = profile
    ? [
        [!!(profile.description && profile.address), 'Profil vervollständigen', 'Beschreibung und Adresse', '/business/profile'],
        [hasHours(profile.hours), 'Öffnungszeiten eintragen', 'Für Kundschaft und die Abwesenheitsnotiz', '/business/profile'],
        [profile.greeting.enabled || profile.away.enabled, 'Automatische Nachrichten', 'Begrüßung oder Abwesenheitsnotiz einrichten', '/business/messages'],
        [!!products.data?.length, 'Katalog anlegen', 'Produkte oder Leistungen mit Preisen', '/business/catalog'],
        [profile.verified || verification.data?.status === 'pending', 'Verifizierung beantragen', profile.verified ? 'Verifiziert' : 'Abzeichen für bestätigte Unternehmen', '/business/verification'],
      ]
    : [];
  const todo = steps.filter(([done]) => !done).length;

  return (
    <div className="admin-page">
      {role === 'owner' && todo > 0 && (
        <Card title={`Einrichtung: ${steps.length - todo} von ${steps.length} erledigt`}>
          <ul className="checklist">
            {steps.map(([done, title, sub, path]) => (
              <li key={title}>
                <button className="setting" onClick={() => nav(path)}>
                  <span className="ic">{done ? <CheckCircle2 size={20} className="brand-text" aria-label="erledigt" /> : <Circle size={20} aria-label="offen" />}</span>
                  <span className="txt">
                    <div style={{ textDecoration: done ? 'line-through' : undefined }}>{title}</div>
                    <div className="sub">{sub}</div>
                  </span>
                  <ChevronRight size={18} className="muted" />
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="stat-cards">
        <StatTile label="Offene Bestellungen" value={fmtNum(open.length)} alert={open.some((o) => o.status === 'pending')} onClick={() => nav('/business/orders')} />
        <StatTile label="Kunden" value={fmtCompact(s.customers)} onClick={() => nav('/business/customers')} />
        <StatTile label="Eingehende Nachrichten" value={fmtCompact(total('messagesIn'))} sub="letzte 30 Tage" />
        <StatTile label="Gesendete Antworten" value={fmtCompact(total('messagesOut'))} sub="letzte 30 Tage" />
        <StatTile label="Katalogaufrufe" value={fmtCompact(total('catalogViews'))} sub="letzte 30 Tage" />
        <StatTile label="Bestellungen" value={fmtCompact(total('orders'))} sub="letzte 30 Tage" />
        <StatTile label="Umsatz" value={fmtMoney(total('revenueCents'), currency)} sub="letzte 30 Tage, ohne Stornierungen" />
      </div>

      <div className="chart-grid-2">
        <ColumnChart title="Eingehende Nachrichten pro Tag" points={dailyPoints(s.days, (d) => d.messagesIn)} summary={`${fmtNum(total('messagesIn'))} in 30 Tagen`} />
        <ColumnChart title="Bestellungen pro Tag" points={dailyPoints(s.days, (d) => d.orders)} summary={`${fmtNum(total('orders'))} in 30 Tagen`} />
        <ColumnChart
          title="Umsatz pro Tag"
          points={dailyPoints(s.days, (d) => d.revenueCents)}
          format={(n) => fmtMoney(n, currency)}
          axisFormat={(n) => fmtCompact(Math.round(n / 100))}
          summary={fmtMoney(total('revenueCents'), currency)}
        />
        <ColumnChart title="Katalogaufrufe pro Tag" points={dailyPoints(s.days, (d) => d.catalogViews)} summary={`${fmtNum(total('catalogViews'))} in 30 Tagen`} />
      </div>

      <Card title="Offene Bestellungen" actions={<button className="link-btn" onClick={() => nav('/business/orders')}>Alle anzeigen</button>}>
        {!orders.data ? (
          <Loading />
        ) : !open.length ? (
          <p className="small muted" style={{ margin: 0 }}>
            Keine offenen Bestellungen.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="table hover compact">
              <tbody>
                {open.slice(0, 6).map((o) => (
                  <tr key={o.id} onClick={() => nav('/business/orders')}>
                    <td className="nowrap">#{o.number}</td>
                    <td>{o.customer?.contactName || o.customer?.displayName || 'Kunde'}</td>
                    <td>{ORDER_STATUS[o.status]}</td>
                    <td className="num">{fmtMoney(o.totalCents, o.currency)}</td>
                    <td className="nowrap muted">{listTime(o.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="tiny muted">Statistiken sind aggregiert. Nachrichteninhalte bleiben Ende-zu-Ende-verschlüsselt und werden nicht ausgewertet.</p>
    </div>
  );
}
