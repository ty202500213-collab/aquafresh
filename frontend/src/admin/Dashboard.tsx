import { api } from "../lib/api";
import { useResource } from "../lib/hooks";
import { ROLE_LABELS, SOURCE_LABELS, TRIP_STATUS_LABELS, TRIP_STATUS_TONE, firstName, fmtDay, fmtTime, peso, timeAgo, plural } from "../lib/format";
import { navigate } from "../lib/router";
import { Icon, type IconName } from "../ui/Icon";
import { Alert, Badge, Button, EmptyState, LoadError, Spinner, StatusBadge } from "../ui/kit";
import { useAdmin } from "./AdminApp";
import { OwnerOverview } from "./OwnerOverview";

export function Dashboard() {
  const { user, branchId, isOwner } = useAdmin();
  const d = useResource(() => api.dashboard(branchId), [branchId], 30000);
  const hour = new Date().getHours();

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">{ROLE_LABELS[user.role].toUpperCase()} WORKSPACE</span>
          <h1>{hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"}, {firstName(user.full_name)}</h1>
          <p className="muted">Here is what's happening at your stations today.</p>
        </div>
        <div className="head-actions">
          <Button variant="secondary" icon="cash" onClick={() => navigate("/pos")}>Walk-in sale</Button>
          <Button icon="phone" onClick={() => navigate("/new-order")}>Phone order</Button>
        </div>
      </div>

      {d.loading && !d.data ? <Spinner /> : d.error || !d.data ? <LoadError error={d.error} onRetry={d.reload} /> : (
        <>
          <div className="alerts-stack">
            {d.data.kpi.to_verify > 0 && (
              <a href="#/orders?status=to_verify" className="alert-link">
                <Alert tone="warn" icon="wallet">{d.data.kpi.to_verify} GCash payment{d.data.kpi.to_verify > 1 ? "s" : ""} waiting for verification</Alert>
              </a>
            )}
            {d.data.kpi.dispatch_ready > 0 && (
              <a href="#/dispatch" className="alert-link">
                <Alert tone="info" icon="truck">{d.data.kpi.dispatch_ready} delivery batch{d.data.kpi.dispatch_ready > 1 ? "es are" : " is"} ready to dispatch</Alert>
              </a>
            )}
            {d.data.kpi.unremitted_trips > 0 && (
              <a href="#/remittances" className="alert-link">
                <Alert tone="warn" icon="cash">{d.data.kpi.unremitted_trips} finished trip{d.data.kpi.unremitted_trips > 1 ? "s" : ""} still need their cash counted</Alert>
              </a>
            )}
            {d.data.kpi.remittances_to_verify > 0 && (
              <a href="#/remittances" className="alert-link">
                <Alert tone="warn" icon="shield">{d.data.kpi.remittances_to_verify} remittance{d.data.kpi.remittances_to_verify > 1 ? "s" : ""} waiting to be verified</Alert>
              </a>
            )}
            {d.data.kpi.applications_pending > 0 && (
              <a href="#/applications" className="alert-link">
                <Alert tone="info" icon="users">{d.data.kpi.applications_pending} job application{d.data.kpi.applications_pending > 1 ? "s" : ""} to review</Alert>
              </a>
            )}
            {d.data.low_stock.map((s) => (
              <a key={s.branch_name + s.product_name} href="#/inventory" className="alert-link">
                <Alert tone="bad" icon="box">Low stock: {s.product_name} at {s.branch_name} — {s.stock_qty} left</Alert>
              </a>
            ))}
          </div>

          <div className="kpi-grid">
            <Kpi icon="cash" tone={0} label="Sales today" value={peso(d.data.kpi.sales_today)} note={trend(d.data.kpi.sales_today, d.data.kpi.sales_yesterday)} />
            <Kpi icon="orders" tone={1} label="Orders today" value={String(d.data.kpi.orders_today)} note={`${d.data.kpi.in_progress} in progress`} />
            <Kpi icon="clock" tone={2} label="Pending" value={String(d.data.kpi.pending)} note={`${d.data.kpi.pending_delivery} need a trip`} href="#/orders?status=pending" />
            <Kpi icon="truck" tone={3} label="Gallons delivered" value={String(d.data.kpi.gallons_delivered_today)} note="Today" />
          </div>

          {isOwner && branchId === null && <OwnerOverview />}

          <div className="dash-grid">
            <section className="card">
              <div className="card-head">
                <div>
                  <h2 className="card-title">Sales · last 7 days</h2>
                  <p className="muted small">{peso(d.data.sales_7d.reduce((s, x) => s + x.sales, 0))} total</p>
                </div>
              </div>
              <BarChart data={d.data.sales_7d.map((x) => ({ label: fmtDay(x.date).split(",")[0], value: x.sales, sub: plural(x.orders, "order") }))} />
            </section>

            <section className="card">
              <div className="card-head">
                <h2 className="card-title">Today's trips</h2>
                <a className="link small" href="#/trips">All trips <Icon name="arrow" size={14} /></a>
              </div>
              {!d.data.today_trips.length ? (
                <EmptyState icon="truck" title="No trips today" action={<Button size="sm" onClick={() => navigate("/trips?new=1")}>Plan a trip</Button>} />
              ) : (
                <div className="mini-list">
                  {d.data.today_trips.map((t) => (
                    <a key={t.id} className="mini-row" href={`#/trips/${t.id}`}>
                      <div className="mini-icon"><Icon name={t.vehicle_type} size={18} /></div>
                      <div>
                        <strong>Trip {t.trip_no} · {t.truck_name}</strong>
                        <small>{t.departure_time ? fmtTime(t.departure_time) : ""} · {t.driver?.full_name ?? "No driver"} · {t.stops_done + t.stops_failed}/{plural(t.stops_count, "stop")}</small>
                      </div>
                      <Badge tone={TRIP_STATUS_TONE[t.status]}>{TRIP_STATUS_LABELS[t.status]}</Badge>
                    </a>
                  ))}
                </div>
              )}
            </section>
          </div>

          <section className="card">
            <div className="card-head">
              <h2 className="card-title">Recent orders</h2>
              <a className="link small" href="#/orders">View all <Icon name="arrow" size={14} /></a>
            </div>
            {!d.data.recent_orders.length ? <EmptyState icon="orders" title="No orders yet" /> : (
              <div className="table">
                <div className="tr th">
                  <span>Order</span><span>Customer</span><span>Items</span><span>Status</span><span className="num">Total</span>
                </div>
                {d.data.recent_orders.map((o) => (
                  <a key={o.id} className="tr" href={`#/orders/${o.id}`}>
                    <span data-label="Order"><strong>{o.order_no}</strong><small>{SOURCE_LABELS[o.source]} · {timeAgo(o.created_at)}</small></span>
                    <span data-label="Customer">{o.customer_name ?? "Walk-in"}</span>
                    <span data-label="Items">{o.items_text}</span>
                    <span data-label="Status"><StatusBadge status={o.status} /></span>
                    <span data-label="Total" className="num"><strong>{peso(o.total)}</strong></span>
                  </a>
                ))}
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}

const trend = (now: number, before: number) => {
  if (!before) return now ? "First sales vs. yesterday" : "No sales yet";
  const pct = ((now - before) / before) * 100;
  return `${pct >= 0 ? "▲" : "▼"} ${Math.abs(pct).toFixed(0)}% vs. yesterday`;
};

export function Kpi({ icon, label, value, note, tone, href }: { icon: IconName; label: string; value: string; note: string; tone: number; href?: string }) {
  const body = (
    <>
      <div className={`kpi-icon tone-${tone}`}><Icon name={icon} /></div>
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
        <small>{note}</small>
      </div>
    </>
  );
  return href ? <a href={href} className="kpi">{body}</a> : <article className="kpi">{body}</article>;
}

/** Simple responsive bar chart (no chart library needed). */
export function BarChart({ data, format = (v: number) => peso(v, true) }: {
  data: { label: string; value: number; sub?: string }[]; format?: (v: number) => string;
}) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div className="bar-chart" role="img" aria-label="Bar chart">
      {data.map((d, i) => (
        <div key={i} className="bar-col" title={`${d.label}: ${format(d.value)}${d.sub ? ` · ${d.sub}` : ""}`}>
          <span className="bar-value">{d.value ? format(d.value) : ""}</span>
          <div className="bar-track"><i style={{ height: `${(d.value / max) * 100}%` }} /></div>
          <span className="bar-label">{d.label}</span>
        </div>
      ))}
    </div>
  );
}
