/**
 * Small, dependency-free chart components (admin + business statistics).
 * One series per chart in the brand colour (validated for light + dark surfaces), thin columns
 * with a 2 px gap, hover/keyboard tooltip and a table view twin, so no value is colour- or hover-only.
 */
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { dayKey, fmtCompact, fmtNum, locale } from '../lib/format';

export interface Point {
  key: string;
  label: string;
  value: number;
}

/** One point per calendar day for the last `days` days; days without a row count as 0. */
export function dailyPoints<T extends { day: string }>(rows: T[], pick: (r: T) => number, days = 30): Point[] {
  const byDay = new Map(rows.map((r) => [String(r.day).slice(0, 10), r]));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const out: Point[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = dayKey(d);
    const row = byDay.get(key);
    out.push({ key, label: d.toLocaleDateString(locale(), { weekday: 'short', day: '2-digit', month: '2-digit' }), value: row ? Number(pick(row)) || 0 : 0 });
  }
  return out;
}

/** round the axis maximum up to 1 / 2 / 2.5 / 5 × 10^n */
function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const mag = 10 ** Math.floor(Math.log10(v));
  const n = v / mag;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * mag;
}

export function ColumnChart({
  title,
  points,
  format = fmtNum,
  axisFormat = fmtCompact,
  height = 150,
  summary,
}: {
  title: string;
  points: Point[];
  /** value format for tooltip and table */
  format?: (n: number) => string;
  /** tick format for the y axis */
  axisFormat?: (n: number) => string;
  height?: number;
  /** e.g. the period total, shown next to the title */
  summary?: ReactNode;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const [focusIdx, setFocusIdx] = useState(Math.max(0, points.length - 1));
  const cols = useRef<(HTMLButtonElement | null)[]>([]);
  const top = niceMax(Math.max(0, ...points.map((p) => p.value)));
  const integer = points.every((p) => Number.isInteger(p.value));
  const mid = top / 2;
  const ticks = integer && !Number.isInteger(mid) ? [top, null, 0] : [top, mid, 0];
  const active = hover !== null ? points[hover] : undefined;

  const onKey = (e: KeyboardEvent) => {
    const last = points.length - 1;
    const next = e.key === 'ArrowLeft' ? focusIdx - 1 : e.key === 'ArrowRight' ? focusIdx + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
    if (next === null) return;
    e.preventDefault();
    const i = Math.max(0, Math.min(last, next));
    setFocusIdx(i);
    cols.current[i]?.focus();
  };

  return (
    <figure className="chart">
      <figcaption className="chart-head">
        <span className="chart-title">{title}</span>
        {summary !== undefined && <span className="chart-sum">{summary}</span>}
        <button type="button" className="link-btn" onClick={() => setTable((v) => !v)} aria-pressed={table}>
          {table ? 'Diagramm' : 'Tabelle'}
        </button>
      </figcaption>
      {table ? (
        <div className="chart-table scroll" style={{ maxHeight: height + 40 }}>
          <table className="table compact">
            <thead>
              <tr>
                <th>Tag</th>
                <th className="num">{title}</th>
              </tr>
            </thead>
            <tbody>
              {[...points].reverse().map((p) => (
                <tr key={p.key}>
                  <td>{p.label}</td>
                  <td className="num">{format(p.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <div className="chart-plot" style={{ height }}>
            <div className="chart-y" aria-hidden>
              {ticks.map((t, i) => (
                <span key={i}>{t === null ? '' : axisFormat(t)}</span>
              ))}
            </div>
            <div className="chart-area" onPointerLeave={() => setHover(null)}>
              <div className="chart-grid" aria-hidden>
                <i />
                <i />
                <i />
              </div>
              <div className="chart-cols" role="group" aria-label={title} onKeyDown={onKey}>
                {points.map((p, i) => (
                  <button
                    key={p.key}
                    ref={(el) => {
                      cols.current[i] = el;
                    }}
                    type="button"
                    tabIndex={i === focusIdx ? 0 : -1}
                    className={`chart-col${hover === i ? ' on' : ''}`}
                    aria-label={`${p.label}: ${format(p.value)}`}
                    onPointerEnter={() => setHover(i)}
                    onFocus={() => {
                      setHover(i);
                      setFocusIdx(i);
                    }}
                    onBlur={() => setHover((h) => (h === i ? null : h))}
                  >
                    <i style={{ height: p.value > 0 ? `max(2px, ${(p.value / top) * 100}%)` : 0 }} />
                  </button>
                ))}
              </div>
              {active && hover !== null && (
                <div
                  className={`chart-tip${hover < 3 ? ' edge-l' : hover > points.length - 4 ? ' edge-r' : ''}`}
                  style={{ left: `${((hover + 0.5) / points.length) * 100}%` }}
                  aria-hidden
                >
                  <b>{format(active.value)}</b>
                  <span>{active.label}</span>
                </div>
              )}
            </div>
          </div>
          <div className="chart-x" aria-hidden>
            <span>{points[0]?.label}</span>
            <span>{points[points.length - 1]?.label}</span>
          </div>
        </>
      )}
    </figure>
  );
}

/** Ranked horizontal bars (one hue): shares like platforms or storage per kind. */
export function BarList({ items, label, format = fmtNum }: { items: { key: string; label: ReactNode; value: number; display?: string }[]; label: string; format?: (n: number) => string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <p className="small muted">Keine Daten</p>;
  return (
    <ul className="bar-list" aria-label={label}>
      {items.map((it) => (
        <li key={it.key}>
          <span className="bl-name">{it.label}</span>
          <span className="bl-track" aria-hidden>
            <i style={{ width: `${Math.max(1, (it.value / max) * 100)}%` }} />
          </span>
          <span className="bl-val">{it.display ?? format(it.value)}</span>
        </li>
      ))}
    </ul>
  );
}

/** Usage against a limit; severity is shown as colour AND as a word. */
export function Meter({ label, value, max, text }: { label: string; value: number; max: number; text: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const level = pct >= 0.9 ? 'danger' : pct >= 0.75 ? 'warn' : 'ok';
  return (
    <div className={`meter ${level}`} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value} aria-valuetext={text}>
      <div className="meter-head">
        <span>{label}</span>
        <b>{text}</b>
      </div>
      <div className="meter-track">
        <i style={{ width: `${pct * 100}%` }} />
      </div>
      {level !== 'ok' && (
        <div className="meter-state">
          <AlertTriangle size={13} /> {level === 'danger' ? 'Kritisch' : 'Erhöht'}
        </div>
      )}
    </div>
  );
}

export function StatTile({ label, value, sub, onClick, alert }: { label: string; value: ReactNode; sub?: ReactNode; onClick?: () => void; alert?: boolean }) {
  const body = (
    <>
      <div className="v">{value}</div>
      <div className="l">
        {alert && <AlertTriangle size={13} className="warn-ic" aria-label="Handlungsbedarf" />} {label}
      </div>
      {sub && <div className="s">{sub}</div>}
    </>
  );
  return onClick ? (
    <button type="button" className={`stat clickable${alert ? ' alert' : ''}`} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={`stat${alert ? ' alert' : ''}`}>{body}</div>
  );
}
