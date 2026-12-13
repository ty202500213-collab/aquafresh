import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { api, type Overview, type OverviewBranch } from "../lib/api";
import { useResource } from "../lib/hooks";
import { fmtDate, fmtDay, peso, plural } from "../lib/format";
import { Icon } from "../ui/Icon";
import { Badge, LoadError, Segmented, Spinner } from "../ui/kit";
import { useAdmin } from "./AdminApp";
import { Kpi } from "./Dashboard";

type Days = "7" | "30" | "90";
const PERIODS: { value: Days; label: string }[] = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
];

/**
 * Series colours, in fixed order by branch (never by rank), so a branch keeps its colour when the
 * numbers change. Checked with the colour-blind validator: brand blue, orange, violet. A 4th branch
 * and beyond fold into "Other branches" (gray) instead of getting a hue that clashes.
 */
const SERIES = ["#0786ad", "#f47230", "#6a4ce2"];
const OTHER = "#8a9ba3";

const shortName = (name: string) => name.replace(/^AquaFresh\s*-\s*/i, "");

/** Owner-only overview: how each branch is doing over the last 7, 30 or 90 days. */
export function OwnerOverview() {
  const [days, setDays] = useState<Days>(() => (localStorage.getItem("af-overview-days") as Days) || "30");
  const o = useResource(() => api.overview(Number(days)), [days], 60000);

  const pick = (d: Days) => {
    setDays(d);
    localStorage.setItem("af-overview-days", d);
  };

  return (
    <section className="overview">
      <div className="overview-head">
        <div>
          <h2 className="card-title">Business overview</h2>
          <p className="muted small">
            {o.data ? `${fmtDate(o.data.from)} – ${fmtDate(o.data.to)}, all branches, compared with the ${o.data.days} days before` : "All branches"}
          </p>
        </div>
        <Segmented value={days} onChange={pick} options={PERIODS} />
      </div>

      {o.loading && !o.data ? <Spinner /> : o.error || !o.data ? <LoadError error={o.error} onRetry={o.reload} /> : <Body data={o.data} />}
    </section>
  );
}

function Body({ data }: { data: Overview }) {
  const b = data.branches;
  const sales = sum(b.map((x) => x.sales));
  const prevSales = sum(b.map((x) => x.prev_sales));
  const orders = sum(b.map((x) => x.orders));
  const prevOrders = sum(b.map((x) => x.prev_orders));
  const series = toSeries(b);
  const period = `previous ${data.days} days`;

  return (
    <>
      <div className="kpi-grid">
        <Kpi icon="cash" tone={0} label="Sales" value={peso(sales)} note={change(sales, prevSales, period)} />
        <Kpi icon="orders" tone={1} label="Orders" value={String(orders)} note={change(orders, prevOrders, period)} />
        <Kpi icon="receipt" tone={2} label="Average order" value={orders ? peso(sales / orders) : "—"} note={prevOrders ? `${peso(prevSales / prevOrders)} before` : "No orders before"} />
        <Kpi icon="users" tone={3} label="Customers" value={String(data.customers.active)} note={`${data.customers.new} ordering for the first time`} />
      </div>

      <section className="card">
        <div className="card-head">
          <div>
            <h3 className="card-title">Daily sales by branch</h3>
            <p className="muted small">Hover or tap the chart to see each day.</p>
          </div>
        </div>
        <Legend series={series} />
        {sales === 0 ? (
          <p className="muted chart-empty">No sales in this period yet.</p>
        ) : (
          <LineChart dates={data.dates} series={series} />
        )}
      </section>

      <Scoreboard branches={b} />
    </>
  );
}

// ---------------------------------------------------------------- chart

interface Series { key: string; name: string; color: string; values: number[]; total: number }

function toSeries(branches: OverviewBranch[]): Series[] {
  const named = branches.slice(0, SERIES.length).map((x, i) => ({
    key: String(x.id), name: shortName(x.name), color: SERIES[i], values: x.daily, total: x.sales,
  }));
  const rest = branches.slice(SERIES.length);
  if (!rest.length) return named;
  const values = rest[0].daily.map((_, d) => sum(rest.map((x) => x.daily[d])));
  return [...named, { key: "other", name: `Other branches (${rest.length})`, color: OTHER, values, total: sum(rest.map((x) => x.sales)) }];
}

function Legend({ series }: { series: Series[] }) {
  return (
    <ul className="chart-legend">
      {series.map((s) => (
        <li key={s.key}>
          <i style={{ background: s.color }} aria-hidden />
          <span>{s.name}</span>
          <strong>{peso(s.total)}</strong>
        </li>
      ))}
    </ul>
  );
}

const H = 250;
const PAD = { t: 14, r: 14, b: 28, l: 54 };

function LineChart({ dates, series }: { dates: string[]; series: Series[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(640);
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = dates.length;
  const step = niceStep(Math.max(1, ...series.flatMap((s) => s.values)) / 4);
  const max = step * Math.max(1, Math.ceil(Math.max(1, ...series.flatMap((s) => s.values)) / step));
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const plotW = w - PAD.l - PAD.r;
  const plotH = H - PAD.t - PAD.b;
  const x = (i: number) => PAD.l + (n === 1 ? plotW / 2 : (i * plotW) / (n - 1));
  const y = (v: number) => PAD.t + plotH - (v / max) * plotH;
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(plotW / 70))));

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * (n - 1));
    setHover(Math.min(n - 1, Math.max(0, i)));
  };
  const onKey = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const step = e.key === "ArrowRight" ? 1 : -1;
      setHover((h) => Math.min(n - 1, Math.max(0, (h ?? (step > 0 ? -1 : n)) + step)));
    } else if (e.key === "Escape") setHover(null);
  };

  const best = series.reduce((a, s) => (s.total > a.total ? s : a), series[0]);
  const tipLeft = hover === null ? 0 : x(hover);

  return (
    <div className="line-chart" ref={box}>
      <svg
        width={w}
        height={H}
        viewBox={`0 0 ${w} ${H}`}
        role="img"
        tabIndex={0}
        aria-label={`Daily sales for ${plural(series.length, "branch", "branches")}. ${best.name} sold the most, ${peso(best.total)}. Use the left and right arrow keys to read each day.`}
        onKeyDown={onKey}
        onBlur={() => setHover(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line className="grid" x1={PAD.l} x2={w - PAD.r} y1={y(t)} y2={y(t)} />
            <text className="axis" x={PAD.l - 8} y={y(t)} dy="0.32em" textAnchor="end">{shortPeso(t)}</text>
          </g>
        ))}
        {dates.map((d, i) => i === n - 1 || (i % labelEvery === 0 && n - 1 - i >= labelEvery * 0.6) ? (
          <text key={d} className="axis" x={x(i)} y={H - 8} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"}>{dayLabel(d)}</text>
        ) : null)}

        {hover !== null && <line className="crosshair" x1={x(hover)} x2={x(hover)} y1={PAD.t} y2={PAD.t + plotH} />}

        {series.map((s) => (
          <path key={s.key} className="series" stroke={s.color}
            d={s.values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("")} />
        ))}
        {hover !== null && series.map((s) => (
          <circle key={s.key} className="marker" cx={x(hover)} cy={y(s.values[hover])} r={4.5} fill={s.color} />
        ))}

        <rect className="hit" x={PAD.l - 10} y={0} width={plotW + 20} height={H}
          onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={(e) => e.pointerType === "mouse" && setHover(null)} />
      </svg>

      {hover !== null && (
        <div className={`chart-tip ${tipLeft > w * 0.6 ? "left" : ""}`} style={{ left: tipLeft }} role="status">
          <strong>{fmtDay(dates[hover])}{hover === n - 1 ? " · today so far" : ""}</strong>
          {series.map((s) => (
            <div key={s.key} className="chart-tip-row">
              <i style={{ background: s.color }} aria-hidden />
              <span>{s.name}</span>
              <b>{peso(s.values[hover])}</b>
            </div>
          ))}
          {series.length > 1 && (
            <div className="chart-tip-row total"><span>All branches</span><b>{peso(sum(series.map((s) => s.values[hover])))}</b></div>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- scoreboard

function Scoreboard({ branches }: { branches: OverviewBranch[] }) {
  const { setBranchId } = useAdmin();
  return (
    <section className="card">
      <div className="card-head">
        <div>
          <h3 className="card-title">Branch scoreboard</h3>
          <p className="muted small">Click a branch to see its own dashboard. "Needs attention" and gallons are as of now.</p>
        </div>
      </div>
      <div className="table overview-table">
        <div className="tr th">
          <span>Branch</span><span className="num">Sales</span><span className="num">Orders</span>
          <span>Deliveries</span><span>Rating</span><span>Gallons on hand</span><span>Needs attention</span>
        </div>
        {branches.map((b, i) => (
          <button key={b.id} type="button" className="tr" onClick={() => setBranchId(b.id)}>
            <span data-label="Branch">
              <strong className="branch-name">
                <i style={{ background: i < SERIES.length ? SERIES[i] : OTHER }} aria-hidden />
                {shortName(b.name)}
              </strong>
              {!b.is_active && <small>Closed</small>}
            </span>
            <span data-label="Sales" className="num"><strong>{peso(b.sales)}</strong><small>{change(b.sales, b.prev_sales, "previous period")}</small></span>
            <span data-label="Orders" className="num">{b.orders}<small>{b.prev_orders} before</small></span>
            <span data-label="Deliveries">
              {b.success_rate === null ? <span className="muted">No deliveries</span> : <>{b.success_rate}% delivered</>}
              {b.success_rate !== null && <small>{b.stops_done} done · {b.stops_failed} failed</small>}
            </span>
            <span data-label="Rating">
              {b.rating_avg === null ? <span className="muted">No ratings</span> : (
                <><span className="rating-inline"><Icon name="star" size={14} /> {b.rating_avg.toFixed(1)}</span><small>{plural(b.rating_count, "rating")}</small></>
              )}
            </span>
            <span data-label="Gallons on hand">
              {b.gallons.filled} filled
              <small>{b.gallons.empty} empty{b.gallons.damaged ? ` · ${b.gallons.damaged} damaged` : ""}</small>
            </span>
            <span data-label="Needs attention" className="attention">
              <Attention b={b} />
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function Attention({ b }: { b: OverviewBranch }) {
  const items: [string, string][] = [];
  if (b.to_verify) items.push(["warn", `${b.to_verify} GCash to verify`]);
  if (b.remittances_to_verify) items.push(["warn", plural(b.remittances_to_verify, "remittance") + " to verify"]);
  if (b.pending) items.push(["info", `${b.pending} pending`]);
  if (b.is_active && b.gallons.filled === 0) items.push(["bad", "No filled gallons"]);
  if (!items.length) return <Badge tone="ok"><Icon name="check" size={13} /> All clear</Badge>;
  return <>{items.map(([tone, text]) => <Badge key={text} tone={tone}>{text}</Badge>)}</>;
}

// ---------------------------------------------------------------- helpers

const sum = (xs: number[]) => xs.reduce((a, v) => a + v, 0);

function change(now: number, before: number, vs: string) {
  if (!before) return now ? `Up from none in the ${vs}` : "No change";
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return `Same as ${vs}`;
  return `${pct > 0 ? "▲" : "▼"} ${Math.abs(pct)}% vs. ${vs}`;
}

/** Round a gridline step up to 1, 2, 2.5 or 5 × a power of ten (so the axis reads ₱500, ₱1k, ₱1.5k…). */
function niceStep(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  const f = v / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

function shortPeso(v: number) {
  if (v >= 1000) return `₱${(v / 1000).toFixed(v % 1000 ? 1 : 0).replace(/\.0$/, "")}k`;
  return `₱${Math.round(v)}`;
}

const dayLabel = (d: string) => fmtDay(d).replace(/^\w+, /, "");
