/**
 * Minimal, dependency-free chart pieces for the admin dashboard.
 * Single-series charts in the brand hue (validated for contrast on light and dark surfaces),
 * thin columns with a rounded data-end, hairline grid, per-mark hover/focus tooltip and a table view.
 */
import { useId, useState } from 'react';

const compact = new Intl.NumberFormat('de-DE', { notation: 'compact', maximumFractionDigits: 1 });
const full = new Intl.NumberFormat('de-DE');

export function fmtNumber(n: number) {
  return Math.abs(n) >= 10_000 ? compact.format(n) : full.format(n);
}

export function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toLocaleString('de-DE', { maximumFractionDigits: v < 10 ? 1 : 0 })} ${units[i]}`;
}

function niceMax(max: number) {
  if (max <= 0) return 1;
  const exp = Math.pow(10, Math.floor(Math.log10(max)));
  const f = max / exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * exp;
}

export function StatTile({ label, value, sub, format = fmtNumber }: { label: string; value: number | null | undefined; sub?: string; format?: (n: number) => string }) {
  return (
    <div className="stat-tile">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value == null ? '–' : format(value)}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

/** Vertical columns over time for ONE measure (several measures → several charts, never two axes). */
export function ColumnChart({ title, data, format = fmtNumber, unit = '' }: { title: string; data: { label: string; value: number }[]; format?: (n: number) => string; unit?: string }) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const id = useId();
  const max = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const ticks = [max, max / 2, 0];
  const total = data.reduce((a, b) => a + b.value, 0);
  return (
    <figure className="chart-card" aria-labelledby={`${id}-t`}>
      <figcaption className="chart-head">
        <span id={`${id}-t`} className="chart-title">
          {title}
        </span>
        <span className="chart-sum">
          {format(total)}
          {unit} gesamt
        </span>
        <button className="link-btn tiny" onClick={() => setTable((t) => !t)} aria-pressed={table}>
          {table ? 'Diagramm' : 'Tabelle'}
        </button>
      </figcaption>
      {table ? (
        <div className="chart-table scroll">
          <table>
            <thead>
              <tr>
                <th>Tag</th>
                <th className="num">{title}</th>
              </tr>
            </thead>
            <tbody>
              {data.map((d) => (
                <tr key={d.label}>
                  <td>{d.label}</td>
                  <td className="num">
                    {format(d.value)}
                    {unit}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : !data.length ? (
        <p className="muted small" style={{ padding: '24px 0', textAlign: 'center' }}>
          Noch keine Daten
        </p>
      ) : (
        <div className="col-chart">
          <div className="col-axis" aria-hidden>
            {ticks.map((t) => (
              <span key={t}>{format(t)}</span>
            ))}
          </div>
          <div className="col-plot" onPointerLeave={() => setActive(null)}>
            {ticks.map((t, i) => (
              <div key={t} className="col-grid" style={{ top: `${(i / (ticks.length - 1)) * 100}%` }} />
            ))}
            {data.map((d, i) => (
              <button
                key={d.label}
                className={`col-slot${active === i ? ' on' : ''}`}
                onPointerEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                aria-label={`${d.label}: ${format(d.value)}${unit}`}
              >
                <span className="col-bar" style={{ height: `${(d.value / max) * 100}%` }} />
                {active === i && (
                  <span className={`chart-tip${i > data.length * 0.66 ? ' left' : ''}`} role="tooltip">
                    <b>
                      {format(d.value)}
                      {unit}
                    </b>
                    <span>{d.label}</span>
                  </span>
                )}
              </button>
            ))}
          </div>
          <div className="col-x" aria-hidden>
            <span>{data[0]?.label}</span>
            <span>{data[data.length - 1]?.label}</span>
          </div>
        </div>
      )}
    </figure>
  );
}

/** Ranked horizontal bars (one measure) with the value at the bar tip. */
export function BarList({ title, rows, format = fmtNumber }: { title: string; rows: { label: string; value: number }[]; format?: (n: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <figure className="chart-card">
      <figcaption className="chart-head">
        <span className="chart-title">{title}</span>
      </figcaption>
      {!rows.length && <p className="muted small">Keine Daten</p>}
      <div className="bar-list" role="list">
        {rows.map((r) => (
          <div key={r.label} className="bar-row" role="listitem" title={`${r.label}: ${format(r.value)}`}>
            <span className="bar-label">{r.label}</span>
            <span className="bar-track">
              <span className="bar-fill" style={{ width: `${(r.value / max) * 100}%` }} />
              <span className="bar-value">{format(r.value)}</span>
            </span>
          </div>
        ))}
      </div>
    </figure>
  );
}

/** Usage meter (memory, pool …): fill carries the level, warns from 80 %. */
export function Meter({ label, value, max, format = fmtNumber }: { label: string; value: number; max: number; format?: (n: number) => string }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  const level = pct >= 90 ? 'critical' : pct >= 80 ? 'warning' : 'ok';
  return (
    <div className="meter-row">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <span className="small">{label}</span>
        <span className="small muted">
          {format(value)} / {format(max)} ({Math.round(pct)} %){level !== 'ok' && (level === 'critical' ? ' · kritisch' : ' · hoch')}
        </span>
      </div>
      <div className={`meter ${level}`} role="meter" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-label={label}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
