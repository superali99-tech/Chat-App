import { useNavigate } from 'react-router-dom';
import { AlertTriangle, Check, RefreshCw, ShieldCheck, X } from 'lucide-react';
import { api } from '../../lib/api';
import { fileSize, fmtCompact, fmtNum } from '../../lib/format';
import { BarList, ColumnChart, dailyPoints, Meter, StatTile } from '../../components/charts';
import { Card, KV, LoadError, Loading, PLATFORM_LABEL, uptime, useCan, useLoad } from './common';
import type { Totals } from './AdminApp';

interface Stats {
  totals: Totals;
  daily: { day: string; messages: number; mediaBytes: number; calls: number; signups: number }[];
  storage: { kind: string; files: number; bytes: number }[];
  platforms: { platform: string; n: number }[];
  ai: { requests: number; input: number; output: number };
}

interface SystemInfo {
  version: string;
  node: string;
  uptimeSec: number;
  loadAvg: number[];
  cpus: number;
  memory: { rss: number; heapUsed: number; systemFree: number; systemTotal: number };
  db: { sizeBytes: number; connections: number; poolTotal: number; poolIdle: number; poolWaiting: number };
  redis: { usedMemory: number };
  sockets: number;
  integrations: Record<string, string | boolean>;
}

const STORAGE_KIND: Record<string, string> = { public: 'Öffentlich (Profilbilder, Kanäle, Status)', e2ee: 'Verschlüsselte Chat-Medien', backup: 'Verschlüsselte Backups', transfer: 'Geräteübertragung' };
const INTEGRATIONS: [string, string][] = [
  ['sms', 'SMS-Versand'],
  ['mail', 'E-Mail'],
  ['turn', 'TURN-Server (Anrufe)'],
  ['storage', 'Medienspeicher'],
  ['fcm', 'Push Android (FCM)'],
  ['apns', 'Push iOS (APNs)'],
  ['ai', 'KI-Assistent'],
  ['gifs', 'GIF-Suche'],
  ['payments', 'Kartenzahlung (Stripe)'],
];

export default function Dashboard() {
  const nav = useNavigate();
  const can = useCan();
  const stats = useLoad(() => api<Stats>('/admin/stats'), []);
  const sys = useLoad(() => api<SystemInfo>('/admin/system'), []);
  const s = stats.data;
  const reload = () => {
    stats.reload();
    sys.reload();
  };

  if (!s) return stats.error ? <LoadError error={stats.error} retry={stats.reload} /> : <Loading />;
  const t = s.totals;
  const sum = (k: 'messages' | 'mediaBytes' | 'calls' | 'signups') => s.daily.reduce((a, d) => a + Number(d[k] ?? 0), 0);

  return (
    <div className={`admin-page${stats.loading ? ' refreshing' : ''}`}>
      <div className="row admin-toolbar">
        <p className="small muted grow" style={{ margin: 0 }}>
          <ShieldCheck size={14} style={{ verticalAlign: -2 }} /> Alle Zahlen sind aggregiert. Nachrichteninhalte sind Ende-zu-Ende-verschlüsselt und für das Team nicht einsehbar.
        </p>
        <button className="btn secondary small" onClick={reload} disabled={stats.loading}>
          <RefreshCw size={15} /> Aktualisieren
        </button>
      </div>

      <div className="stat-cards">
        {can('reports') && <StatTile label="Offene Meldungen" value={fmtNum(t.open_reports)} alert={t.open_reports > 0} onClick={() => nav('/admin/reports')} />}
        {can('tickets') && <StatTile label="Offene Support-Anfragen" value={fmtNum(t.open_tickets)} alert={t.open_tickets > 0} onClick={() => nav('/admin/tickets')} />}
        {can('verification') && <StatTile label="Verifizierungsanträge" value={fmtNum(t.pending_verifications)} alert={t.pending_verifications > 0} onClick={() => nav('/admin/verifications')} />}
        <StatTile label="Wartende Zustellungen" value={fmtCompact(t.queued_deliveries)} sub="verschlüsselt, für Offline-Geräte" />
      </div>

      <div className="stat-cards">
        <StatTile label="Konten" value={fmtCompact(t.users)} onClick={can('users.view') ? () => nav('/admin/users') : undefined} />
        <StatTile label="Online jetzt" value={fmtCompact(t.online)} />
        <StatTile label="Aktiv heute" value={fmtCompact(t.dau)} />
        <StatTile label="Aktiv in 30 Tagen" value={fmtCompact(t.mau)} />
        <StatTile label="Geräte" value={fmtCompact(t.devices)} />
        <StatTile label="Gruppen" value={fmtCompact(t.groups)} />
        <StatTile label="Communitys" value={fmtCompact(t.communities)} />
        <StatTile label="Kanäle" value={fmtCompact(t.channels)} onClick={can('channels.moderate') ? () => nav('/admin/channels') : undefined} />
        <StatTile label="Unternehmen" value={fmtCompact(t.businesses)} />
        <StatTile label="Status (24 h)" value={fmtCompact(t.live_statuses)} />
        <StatTile label="Laufende Anrufe" value={fmtCompact(t.active_calls)} />
        <StatTile label="Gesperrte Konten" value={fmtCompact(t.banned)} />
      </div>

      <div className="chart-grid-2">
        <ColumnChart title="Nachrichten pro Tag" points={dailyPoints(s.daily, (d) => d.messages)} summary={`${fmtNum(sum('messages'))} in 30 Tagen`} />
        <ColumnChart title="Neue Konten pro Tag" points={dailyPoints(s.daily, (d) => d.signups)} summary={`${fmtNum(sum('signups'))} in 30 Tagen`} />
        <ColumnChart title="Anrufe pro Tag" points={dailyPoints(s.daily, (d) => d.calls)} summary={`${fmtNum(sum('calls'))} in 30 Tagen`} />
        <ColumnChart title="Hochgeladene Medien pro Tag" points={dailyPoints(s.daily, (d) => d.mediaBytes)} format={fileSize} axisFormat={fileSize} summary={`${fileSize(sum('mediaBytes'))} in 30 Tagen`} />
      </div>

      <div className="chart-grid-2">
        <Card title="Aktive Geräte nach Plattform">
          <BarList label="Aktive Geräte nach Plattform" items={s.platforms.map((p) => ({ key: p.platform, label: PLATFORM_LABEL[p.platform] ?? p.platform, value: p.n }))} />
        </Card>
        <Card title="Speicher nach Art">
          <BarList
            label="Speicher nach Art"
            items={[...s.storage]
              .sort((a, b) => b.bytes - a.bytes)
              .map((m) => ({ key: m.kind, label: STORAGE_KIND[m.kind] ?? m.kind, value: Number(m.bytes), display: `${fileSize(Number(m.bytes))} · ${fmtNum(m.files)} Dateien` }))}
          />
        </Card>
      </div>

      <Card title="KI-Assistent heute">
        <KV
          rows={[
            ['Anfragen', fmtNum(s.ai.requests)],
            ['Eingabe-Tokens', fmtNum(s.ai.input)],
            ['Ausgabe-Tokens', fmtNum(s.ai.output)],
          ]}
        />
      </Card>

      <Card title="Server">
        {sys.error && <LoadError error={sys.error} retry={sys.reload} />}
        {!sys.data && !sys.error && <Loading />}
        {sys.data && <SystemCard s={sys.data} />}
      </Card>
    </div>
  );
}

function SystemCard({ s }: { s: SystemInfo }) {
  const usedMem = s.memory.systemTotal - s.memory.systemFree;
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="meters">
        <Meter label="CPU-Last (1 Min.)" value={s.loadAvg[0] ?? 0} max={s.cpus} text={`${(s.loadAvg[0] ?? 0).toFixed(2)} / ${s.cpus} Kerne`} />
        <Meter label="Arbeitsspeicher (System)" value={usedMem} max={s.memory.systemTotal} text={`${fileSize(usedMem)} / ${fileSize(s.memory.systemTotal)}`} />
        <Meter label="Datenbank-Pool" value={s.db.poolTotal - s.db.poolIdle + s.db.poolWaiting} max={Math.max(s.db.poolTotal, 1)} text={`${s.db.poolTotal - s.db.poolIdle} aktiv · ${s.db.poolWaiting} wartend`} />
      </div>
      <KV
        rows={[
          ['Version', s.version],
          ['Node.js', s.node],
          ['Laufzeit', uptime(s.uptimeSec)],
          ['Prozess-Speicher', `${fileSize(s.memory.rss)} (Heap ${fileSize(s.memory.heapUsed)})`],
          ['Datenbank', `${fileSize(s.db.sizeBytes)} · ${fmtNum(s.db.connections)} Verbindungen`],
          ['Redis', fileSize(s.redis.usedMemory)],
          ['WebSocket-Verbindungen', fmtNum(s.sockets)],
          ['Last (1/5/15 Min.)', s.loadAvg.map((l) => l.toFixed(2)).join(' / ')],
        ]}
      />
      <div>
        <div className="small muted" style={{ marginBottom: 6 }}>
          Integrationen
        </div>
        <div className="integrations">
          {INTEGRATIONS.map(([key, label]) => {
            const v = s.integrations[key];
            // SMS via "console" only prints codes to the server log – fine for development, not for production
            const devOnly = key === 'sms' && v === 'console';
            const ok = !devOnly && (typeof v === 'string' ? v !== '' && v !== 'none' : !!v);
            return (
              <span key={key} className={`tag${ok ? ' brand' : devOnly ? ' warn' : ''}`} title={ok ? 'eingerichtet' : devOnly ? 'nur für Entwicklung' : 'nicht eingerichtet'}>
                {ok ? <Check size={13} /> : devOnly ? <AlertTriangle size={13} /> : <X size={13} />} {label}
                {devOnly ? ': Konsole (nur Entwicklung)' : typeof v === 'string' && v ? `: ${v}` : ''}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}
