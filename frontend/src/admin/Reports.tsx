import { useState } from "react";
import { api, type FailReason, type RemitStatus } from "../lib/api";
import { useDebounced, useResource } from "../lib/hooks";
import {
  FAIL_LABELS, FULFILLMENT_LABELS, PAYMENT_LABELS, PAYMENT_SHORT, REMIT_LABELS, REMIT_TONE, SOURCE_LABELS, STATUS_LABELS, addDays, fmtDate,
  fmtDateTime, fmtDay, fmtPhone, peso, timeAgo, today, plural } from "../lib/format";
import { Icon } from "../ui/Icon";
import { Badge, EmptyState, LoadError, Pager, PaymentBadge, Spinner, Stars, StatusBadge } from "../ui/kit";
import { BarChart } from "./Dashboard";
import { useAdmin } from "./AdminApp";

const monthStart = () => `${today().slice(0, 8)}01`;
const PRESETS = [
  { label: "Today", from: () => today(), to: () => today() },
  { label: "7 days", from: () => addDays(today(), -6), to: () => today() },
  { label: "This month", from: monthStart, to: () => today() },
  { label: "30 days", from: () => addDays(today(), -29), to: () => today() },
];

export function RangePicker({ from, to, onChange }: { from: string; to: string; onChange: (f: string, t: string) => void }) {
  return (
    <div className="filter-bar">
      {PRESETS.map((p) => (
        <button key={p.label} type="button" className={`chip ${from === p.from() && to === p.to() ? "active" : ""}`} onClick={() => onChange(p.from(), p.to())}>
          {p.label}
        </button>
      ))}
      <span className="date-range">
        <input type="date" value={from} max={to} onChange={(e) => onChange(e.target.value, to)} aria-label="From" />
        <span className="muted">to</span>
        <input type="date" value={to} min={from} onChange={(e) => onChange(from, e.target.value)} aria-label="To" />
      </span>
    </div>
  );
}

export function Reports() {
  const { branchId, branches } = useAdmin();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(today());
  const r = useResource(() => api.reports({ branch_id: branchId, from, to }), [branchId, from, to]);
  const exportUrl = api.reportsExportUrl({ branch_id: branchId, from, to });
  const branchName = branches.find((b) => b.id === branchId)?.name ?? "All branches";

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">INSIGHTS · {branchName.toUpperCase()}</span>
          <h1>Reports</h1>
        </div>
        <div className="head-actions">
          <a className="btn btn-secondary" href={exportUrl} download><Icon name="download" size={18} /><span>Export orders (CSV)</span></a>
          <button type="button" className="btn btn-ghost" onClick={() => window.print()}><Icon name="receipt" size={18} /><span>Print</span></button>
        </div>
      </div>
      <RangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); }} />

      {r.loading && !r.data ? <Spinner /> : r.error || !r.data ? <LoadError error={r.error} onRetry={r.reload} /> : (
        <>
          <p className="muted small print-only">{branchName} · {fmtDate(r.data.from)} – {fmtDate(r.data.to)}</p>
          <div className="kpi-grid">
            <Stat label="Gross sales" value={peso(r.data.totals.sales)} note={`${r.data.totals.orders} orders · avg ${peso(r.data.totals.avg_order)}`} />
            <Stat label="Collected" value={peso(r.data.totals.collected)} note={`${peso(r.data.totals.sales - r.data.totals.collected)} still unpaid`} />
            <Stat label="Delivery fees" value={peso(r.data.totals.delivery_fees)} note={plural(r.data.totals.customers, "customer")} />
            <Stat label="Delivery success" value={r.data.delivery.success_rate === null ? "—" : `${r.data.delivery.success_rate}%`} note={`${r.data.delivery.stops_done} done · ${r.data.delivery.stops_failed} failed`} />
          </div>

          <section className="card">
            <h2 className="card-title">Daily sales</h2>
            {!r.data.daily.length ? <p className="muted">No sales in this period.</p> : (
              <BarChart data={fillDays(r.data.from, r.data.to, r.data.daily).map((d) => ({ label: fmtDay(d.date).replace(/^\w+, /, ""), value: d.sales, sub: plural(d.orders, "order") }))} />
            )}
          </section>

          <div className="report-grid">
            <Breakdown title="By product" rows={r.data.by_product.map((x) => ({ label: x.key, value: x.sales, sub: plural(x.qty, "unit") }))} />
            <Breakdown title="By source" rows={r.data.by_source.map((x) => ({ label: SOURCE_LABELS[x.key as keyof typeof SOURCE_LABELS] ?? x.key, value: x.sales, sub: plural(x.orders, "order") }))} />
            <Breakdown title="By payment" rows={r.data.by_payment.map((x) => ({ label: PAYMENT_LABELS[x.key as keyof typeof PAYMENT_LABELS] ?? x.key, value: x.sales, sub: plural(x.orders, "order") }))} />
            {branchId === null && <Breakdown title="By branch" rows={r.data.by_branch.map((x) => ({ label: x.key, value: x.sales, sub: plural(x.orders, "order") }))} />}
          </div>

          <div className="report-grid">
            <section className="card">
              <h2 className="card-title">Delivery</h2>
              <dl className="kv">
                <div><dt>Gallons delivered</dt><dd>{r.data.delivery.gallons_delivered}</dd></div>
                <div><dt>Empties collected</dt><dd>{r.data.delivery.empties_collected}</dd></div>
                <div><dt>Express orders</dt><dd>{r.data.express.orders} · {peso(r.data.express.fees)}</dd></div>
                <div><dt>Cancelled orders</dt><dd>{r.data.totals.cancelled}</dd></div>
                {r.data.delivery.fail_reasons.map((f) => (
                  <div key={f.key}><dt>Failed: {FAIL_LABELS[f.key as FailReason] ?? f.key}</dt><dd>{f.count}</dd></div>
                ))}
              </dl>
            </section>
            <section className="card">
              <h2 className="card-title">Charges at the door</h2>
              {!r.data.charges.length ? <p className="muted">No unreturned or damaged gallons charged.</p> : (
                <dl className="kv">
                  {r.data.charges.map((c) => <div key={c.key}><dt>{c.label} × {c.qty}</dt><dd>{peso(c.amount)}</dd></div>)}
                  <div><dt><strong>Total</strong></dt><dd><strong>{peso(r.data.charges.reduce((s, c) => s + c.amount, 0))}</strong></dd></div>
                </dl>
              )}
            </section>
            <section className="card">
              <h2 className="card-title">Remittances</h2>
              <dl className="kv">
                <div><dt>Trips counted</dt><dd>{r.data.remittance.trips}</dd></div>
                <div><dt>Expected</dt><dd>{peso(r.data.remittance.expected)}</dd></div>
                <div><dt>Received</dt><dd>{peso(r.data.remittance.received)}</dd></div>
                <div><dt>Difference</dt><dd className={r.data.remittance.difference < 0 ? "text-bad" : ""}>{peso(r.data.remittance.difference)}</dd></div>
                <div><dt>Short trips</dt><dd>{r.data.remittance.short_trips}</dd></div>
                <div><dt>Open discrepancies</dt><dd className={r.data.remittance.open_discrepancies ? "text-bad" : ""}>{r.data.remittance.open_discrepancies}</dd></div>
              </dl>
            </section>
            <section className="card">
              <h2 className="card-title">Customer rating</h2>
              {r.data.rating.count ? (
                <>
                  <div className="rating-big"><strong>{r.data.rating.average.toFixed(1)}</strong><Stars value={Math.round(r.data.rating.average)} /></div>
                  <p className="muted small">{r.data.rating.count} rating{r.data.rating.count > 1 ? "s" : ""}</p>
                </>
              ) : <p className="muted">No ratings in this period.</p>}
            </section>
            <section className="card">
              <h2 className="card-title">Top customers</h2>
              {!r.data.top_customers.length ? <p className="muted">No data.</p> : (
                <div className="mini-list">
                  {r.data.top_customers.map((c, i) => (
                    <div key={i} className="mini-row">
                      <div><strong>{c.full_name}</strong><small>{fmtPhone(c.phone)} · {plural(c.orders, "order")}</small></div>
                      <strong>{peso(c.sales)}</strong>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <ReportOrders branchId={branchId} from={from} to={to} />
        </>
      )}
    </div>
  );
}

/** Every order in the report's date range: searched, filtered and paged on the server. */
function ReportOrders({ branchId, from, to }: { branchId: number | null; from: string; to: string }) {
  const [search, setSearch] = useState("");
  const q = useDebounced(search, 350);
  const [status, setStatus] = useState("all");
  const [fulfillment, setFulfillment] = useState("");
  const [paymentStatus, setPaymentStatus] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const key = [branchId, from, to, q, status, fulfillment, paymentStatus];
  const [lastKey, setLastKey] = useState(JSON.stringify(key));
  // Any filter change goes back to page 1.
  if (JSON.stringify(key) !== lastKey) {
    setLastKey(JSON.stringify(key));
    setPage(1);
  }
  const list = useResource(
    () => api.adminOrders({ branch_id: branchId, from, to, q, status, fulfillment, payment_status: paymentStatus, page, page_size: pageSize }),
    [branchId, from, to, q, status, fulfillment, paymentStatus, page, pageSize],
  );
  return (
    <section className="card">
      <div className="card-title-row">
        <h2 className="card-title">Orders in this period</h2>
        {list.data && <span className="muted small">Total {peso(list.data.sum_total)}</span>}
      </div>
      <div className="filter-bar">
        <label className="search-box">
          <Icon name="search" size={17} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Order no., name or phone" />
        </label>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="all">All statuses</option>
          {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={fulfillment} onChange={(e) => setFulfillment(e.target.value)} aria-label="Fulfillment">
          <option value="">Delivery, pick-up & walk-in</option>
          {Object.entries(FULFILLMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={paymentStatus} onChange={(e) => setPaymentStatus(e.target.value)} aria-label="Payment status">
          <option value="">Paid & unpaid</option>
          <option value="paid">Paid</option>
          <option value="unpaid">Unpaid</option>
          <option value="for_verification">GCash to verify</option>
        </select>
      </div>
      {list.loading && !list.data ? <Spinner /> : list.error || !list.data ? <LoadError error={list.error} onRetry={list.reload} /> : !list.data.orders.length ? (
        <p className="muted">No orders match.</p>
      ) : (
        <div className="table orders-table">
          <div className="tr th"><span>Order</span><span>Customer</span><span>Items</span><span>For</span><span>Payment</span><span>Status</span><span className="num">Total</span></div>
          {list.data.orders.map((o) => (
            <a key={o.id} className="tr" href={`#/orders/${o.id}`}>
              <span data-label="Order"><strong>{o.order_no}</strong><small>{fmtDateTime(o.created_at)}</small></span>
              <span data-label="Customer">{o.customer_name ?? "Walk-in"}<small>{fmtPhone(o.customer_phone)}</small></span>
              <span data-label="Items">{o.items_text}</span>
              <span data-label="For">{FULFILLMENT_LABELS[o.fulfillment]}{o.is_express && <small>Express</small>}</span>
              <span data-label="Payment">{PAYMENT_SHORT[o.payment_method]} <PaymentBadge status={o.payment_status} /></span>
              <span data-label="Status"><StatusBadge status={o.status} /></span>
              <span data-label="Total" className="num"><strong>{peso(o.total)}</strong></span>
            </a>
          ))}
        </div>
      )}
      {list.data && (
        <Pager page={list.data.page} pages={list.data.pages} total={list.data.total} pageSize={pageSize}
          onPageSize={(n) => { setPageSize(n); setPage(1); }} onPage={setPage} noun="orders" />
      )}
    </section>
  );
}

/** Adds zero-sale days so the chart shows every day in the range (up to 62 days). */
function fillDays(from: string, to: string, daily: { date: string; orders: number; sales: number }[]) {
  const byDate = new Map(daily.map((d) => [d.date, d]));
  const out: { date: string; orders: number; sales: number }[] = [];
  for (let d = from, n = 0; d <= to && n < 62; d = addDays(d, 1), n++) out.push(byDate.get(d) ?? { date: d, orders: 0, sales: 0 });
  return out.length >= 62 ? daily : out;
}

function Stat({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <article className="kpi">
      <div>
        <span>{label}</span>
        <strong>{value}</strong>
        <small>{note}</small>
      </div>
    </article>
  );
}

function Breakdown({ title, rows }: { title: string; rows: { label: string; value: number; sub: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <section className="card">
      <h2 className="card-title">{title}</h2>
      {!rows.length ? <p className="muted">No data.</p> : (
        <div className="hbars">
          {rows.map((r) => (
            <div key={r.label} className="hbar">
              <div className="hbar-top"><span>{r.label}</span><strong>{peso(r.value)}</strong></div>
              <div className="hbar-track"><i style={{ width: `${(r.value / max) * 100}%` }} /></div>
              <small>{r.sub}</small>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

const REMIT_TABS: { value: "" | RemitStatus; label: string }[] = [
  { value: "", label: "All counted" },
  { value: "discrepancy", label: "Discrepancies" },
  { value: "received", label: "To verify" },
  { value: "verified", label: "Verified" },
];

export function Remittances() {
  const { branchId } = useAdmin();
  const [from, setFrom] = useState(addDays(today(), -29));
  const [to, setTo] = useState(today());
  const [status, setStatus] = useState<"" | RemitStatus>("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const list = useResource(
    () => api.remittances({ branch_id: branchId, from, to, status, page, page_size: pageSize }),
    [branchId, from, to, status, page, pageSize],
  );
  const pending = useResource(() => api.trips({ branch_id: branchId, status: "unremitted", from: addDays(today(), -60), to: today() }).then((r) => r.trips), [branchId], 30000);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">CASH</span>
          <h1>Remittances</h1>
          <p className="muted">The trip's driver hands over the cash → you count it → a manager verifies it.</p>
        </div>
      </div>

      {!!pending.data?.length && (
        <section className="card">
          <h2 className="card-title">Waiting for you to count</h2>
          <div className="mini-list">
            {pending.data.map((t) => (
              <a key={t.id} className="mini-row" href={`#/trips/${t.id}`}>
                <div className="mini-icon warn"><Icon name="wallet" size={18} /></div>
                <div>
                  <strong>{t.label} · {t.truck_name}</strong>
                  <small>
                    {t.driver?.full_name} · finished {t.ended_at ? fmtDateTime(t.ended_at) : ""}
                    {t.remittance?.status === "pending" ? ` · handed over ${peso(t.remittance.submitted_amount ?? 0)} ${t.remittance.submitted_at ? timeAgo(t.remittance.submitted_at).toLowerCase() : ""}` : " · not handed over yet"}
                  </small>
                </div>
                <strong>{peso(t.cash_collected)}</strong>
              </a>
            ))}
          </div>
        </section>
      )}

      <div className="chip-tabs">
        {REMIT_TABS.map((t) => (
          <button key={t.value} type="button" className={status === t.value ? "active" : ""} onClick={() => { setStatus(t.value); setPage(1); }}>{t.label}</button>
        ))}
      </div>
      <RangePicker from={from} to={to} onChange={(f, t) => { setFrom(f); setTo(t); setPage(1); }} />
      {list.loading && !list.data ? <Spinner /> : list.error || !list.data ? <LoadError error={list.error} onRetry={list.reload} /> : !list.data.remittances.length ? (
        <EmptyState icon="wallet" title="No remittances in this period" />
      ) : (
        <div className="table">
          <div className="tr th"><span>Trip</span><span>Driver</span><span>Counted</span><span className="num">Expected</span><span className="num">Counted</span><span>Status</span></div>
          {list.data.remittances.map((r) => (
            <a key={r.trip_id} className="tr" href={`#/trips/${r.trip_id}`}>
              <span data-label="Trip"><strong>{r.trip_label}</strong><small>{r.branch_name}</small></span>
              <span data-label="Driver">{r.driver_name ?? "—"}{r.submitted_amount !== null && <small>handed over {peso(r.submitted_amount)}</small>}</span>
              <span data-label="Counted">{r.received_at ? fmtDateTime(r.received_at) : "—"}<small>{r.received_by ? `by ${r.received_by}` : ""}</small></span>
              <span data-label="Expected" className="num">{peso(r.expected_amount)}</span>
              <span data-label="Counted" className="num">{r.received_amount === null ? "—" : peso(r.received_amount)}</span>
              <span data-label="Status">
                <Badge tone={REMIT_TONE[r.status]}>
                  {REMIT_LABELS[r.status]}
                  {r.difference ? ` · ${r.difference < 0 ? "short" : "over"} ${peso(Math.abs(r.difference))}` : ""}
                </Badge>
                {(r.verify_notes ?? r.notes) && <small>{r.verify_notes ?? r.notes}</small>}
              </span>
            </a>
          ))}
        </div>
      )}
      {list.data && (
        <Pager page={list.data.page} pages={list.data.pages} total={list.data.total} pageSize={pageSize}
          onPageSize={(n) => { setPageSize(n); setPage(1); }} onPage={setPage} noun="remittances" />
      )}
    </div>
  );
}

export function Feedback() {
  const { branchId } = useAdmin();
  const [rating, setRating] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const list = useResource(
    () => api.feedbackList({ branch_id: branchId, rating: rating || undefined, page, page_size: pageSize }),
    [branchId, rating, page, pageSize],
  );
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="kicker">CUSTOMER VOICE</span>
          <h1>Feedback</h1>
        </div>
        {!!list.data?.total && !rating && <div className="rating-big"><strong>{list.data.average.toFixed(1)}</strong><Stars value={Math.round(list.data.average)} /></div>}
      </div>
      <div className="chip-tabs">
        {[0, 5, 4, 3, 2, 1].map((n) => (
          <button key={n} type="button" className={rating === n ? "active" : ""} onClick={() => { setRating(n); setPage(1); }}>{n ? `${n} ★` : "All ratings"}</button>
        ))}
      </div>
      {list.loading && !list.data ? <Spinner /> : list.error || !list.data ? <LoadError error={list.error} onRetry={list.reload} /> : !list.data.feedback.length ? (
        <EmptyState icon="star" title={rating ? `No ${rating}-star ratings` : "No ratings yet"}>Customers can rate their order once it's delivered.</EmptyState>
      ) : (
        <div className="feedback-list">
          {list.data.feedback.map((f) => (
            <article key={f.order_id} className="card feedback-card">
              <div className="feedback-head">
                <Stars value={f.rating} size={18} />
                <small className="muted">{fmtDate(f.created_at)}</small>
              </div>
              {f.comment ? <p className="quote">“{f.comment}”</p> : <p className="muted small">No comment.</p>}
              <small className="muted">{f.customer_name} · <a className="link" href={`#/orders/${f.order_id}`}>{f.order_no}</a> · {f.branch_name}</small>
            </article>
          ))}
        </div>
      )}
      {list.data && (
        <Pager page={list.data.page} pages={list.data.pages} total={list.data.total} pageSize={pageSize}
          onPageSize={(n) => { setPageSize(n); setPage(1); }} onPage={setPage} noun="ratings" />
      )}
    </div>
  );
}
